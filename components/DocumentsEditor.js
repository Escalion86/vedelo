'use client'

import FieldHelp from '@components/FieldHelp'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useAtomValue } from 'jotai'
import { useQueryClient } from '@tanstack/react-query'
import Notice from '@components/Notice'
import AddIconButton from '@components/AddIconButton'
import IconActionButton from '@components/IconActionButton'
import DocumentCreateDialog from '@components/DocumentCreateDialog'
import DocumentEditDialog from '@components/DocumentEditDialog'
import ReceiptPaymentDialog from '@components/ReceiptPaymentDialog'
import { getPaymentsWithoutReceipts, isReceiptPayment } from '@helpers/documentWorkflow'
import {
  getDocumentDefaultTitle,
  getDocumentTypeLabel,
} from '@helpers/documentTypes'
import {
  mergeLegacyEventDocuments,
  normalizeEventDocuments,
} from '@helpers/eventDocuments'
import { apiJson } from '@helpers/apiClient'
import { modalsFuncAtom } from '@state/atoms'
import { faTrashAlt } from '@fortawesome/free-regular-svg-icons'
import { faPencilAlt } from '@fortawesome/free-solid-svg-icons/faPencilAlt'

const createId = () =>
  typeof crypto !== 'undefined' && crypto?.randomUUID
    ? crypto.randomUUID()
    : `document-${Date.now()}-${Math.random().toString(16).slice(2)}`

const formatFileSize = (size) => {
  const bytes = Number(size)
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} КБ`
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`
}

// У legacy-вложений id может создаваться заново при каждом чтении.
const sameDocument = (left, right) =>
  left.id === right.id ||
  ['storageKey', 'path', 'url'].some((key) => {
    const value = key === 'url' ? left.url || left.file?.url : left.file?.[key]
    const other = key === 'url' ? right.url || right.file?.url : right.file?.[key]
    return value && value === other
  })

const compareEntityVersions = (left, right) => {
  if (left.syncVersion != null && right.syncVersion != null) {
    const difference = Number(left.syncVersion) - Number(right.syncVersion)
    if (Number.isFinite(difference) && difference) return difference
  }
  const difference = Date.parse(left.updatedAt) - Date.parse(right.updatedAt)
  if (Number.isFinite(difference) && difference) return difference
  return (Number(left.__v) || 0) - (Number(right.__v) || 0)
}

const reconcileDocuments = (baseline, local, server, replacedId) => {
  const result = server.flatMap((document) => {
    // Вложение могло быть добавлено уже после открытия формы. Для него
    // источником версии и имени файла служит только что подтверждённая замена.
    if (document.id === replacedId) {
      const current = local.find((item) => sameDocument(item, document))
      const next = current ? { ...document, createdAt: current.createdAt } : document
      return [current && JSON.stringify(current) === JSON.stringify(next) ? current : document]
    }
    const before = baseline.find((item) => sameDocument(item, document))
    const draft = local.find((item) => sameDocument(item, before || document))
    if (!before) return [draft ? { ...document, ...draft } : document]
    if (!draft) return [] // Удаление в открытой форме тоже остаётся локальной правкой.
    const changes = Object.fromEntries(
      Object.entries(draft).filter(
        ([key, value]) =>
          !['id', 'createdAt'].includes(key) &&
          JSON.stringify(value) !== JSON.stringify(before[key])
      )
    )
    return [{ ...document, id: draft.id, createdAt: draft.createdAt, ...changes }]
  })
  return [
    ...result,
    ...local.filter(
      (item) =>
        !baseline.some((before) => sameDocument(before, item)) &&
        !server.some((document) => sameDocument(document, item))
    ),
  ]
}

const DocumentsEditor = ({
  documents = [],
  onChange,
  readOnly = false,
  entityType = 'events',
  entityId,
  entityLabel = 'заявку или заказ',
  onEntityChange,
  maxVisible = null,
  noMargin = false,
  showHeading = true,
  help,
  documentTemplates = [],
  payments = [],
  onOpenPayment,
  hasAgreedProposal = false,
  onDocumentSyncChange,
  documentSyncBlocked = false,
}) => {
  const [error, setError] = useState('')
  const [showAll, setShowAll] = useState(false)
  const onDocumentSyncChangeRef = useRef(onDocumentSyncChange)
  onDocumentSyncChangeRef.current = onDocumentSyncChange
  const replacementGuardRef = useRef(false)
  const replacementGuardErrorRef = useRef('')
  const notifyDocumentSync = useCallback((state) => {
    onDocumentSyncChangeRef.current?.(state)
  }, [])
  const isDocumentActionBlocked = () =>
    Boolean(documentSyncBlocked) || replacementGuardRef.current
  const getDocumentActionBlockedMessage = () =>
    replacementGuardErrorRef.current ||
    'Дождитесь обновления документов перед изменением заявки.'
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const queryClient = useQueryClient()
  const entityChanged = (entity) => {
    onEntityChange?.(entity)
    if (entityType === 'events' && entity?._id) {
      queryClient.setQueryData(['event', entity._id], entity)
      queryClient.setQueriesData({ queryKey: ['events'] }, (current) =>
        current?.data
          ? {
              ...current,
              data: current.data.map((item) =>
                item._id === entity._id ? entity : item
              ),
            }
          : current
      )
    }
  }

  const safeDocuments = useMemo(
    () => normalizeEventDocuments(documents, { trustStorageKey: true }),
    [documents]
  )
  const formBaseline = useRef(null)
  if (!formBaseline.current || formBaseline.current.entityId !== entityId) {
    const saved = queryClient.getQueryData?.(['event', entityId])
    formBaseline.current = {
      entityId,
      documents: saved ? mergeLegacyEventDocuments(saved) : safeDocuments,
    }
  }

  const emitChange = useCallback(
    async (nextDocuments) => {
      await onChange?.(
        normalizeEventDocuments(nextDocuments, { trustStorageKey: true })
      )
    },
    [onChange]
  )

  const filesEndpoint = entityId
    ? `/api/${entityType}/${encodeURIComponent(entityId)}/files`
    : ''
  const visibleDocuments =
    !showAll && Number(maxVisible) > 0
      ? safeDocuments.slice(-Number(maxVisible))
      : safeDocuments

  const removeDocument = async (document) => {
    if (isDocumentActionBlocked()) {
      setError(getDocumentActionBlockedMessage())
      return
    }
    if (!window.confirm('Удалить документ?')) return
    try {
      if (document.file?.storageKey && filesEndpoint) {
        const payload = await apiJson(filesEndpoint, {
          method: 'DELETE',
          body: JSON.stringify({
            documentId: document.id,
            deleteId: createId(),
          }),
        })
        entityChanged(payload?.data?.entity)
        await emitChange(payload?.data?.entity?.documents ?? [])
      } else {
        await emitChange(
          safeDocuments.filter((item) => item.id !== document.id)
        )
      }
      setError('')
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Не удалось удалить документ'
      )
    }
  }

  const openDocument = async (document) => {
    try {
      let url = document.url || document.file?.url || ''
      if (document.file?.storageKey && filesEndpoint) {
        const payload = await apiJson(`${filesEndpoint}/access-url`, {
          method: 'POST',
          body: JSON.stringify({
            documentId: document.id,
            disposition:
              document.file?.contentType?.startsWith('image/') ||
              document.file?.contentType?.startsWith('audio/') ||
              document.file?.contentType === 'application/pdf'
                ? 'inline'
                : 'attachment',
          }),
        })
        url = payload?.data?.url || ''
      }
      if (!url) throw new Error('Ссылка на документ недоступна')
      const parsedUrl = new URL(url, window.location.origin)
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        throw new Error('Небезопасный адрес документа')
      }
      const anchor = window.document.createElement('a')
      anchor.href = parsedUrl.toString()
      anchor.target = '_blank'
      anchor.rel = 'noopener noreferrer'
      anchor.click()
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Не удалось открыть документ'
      )
    }
  }

  const missingReceipts = getPaymentsWithoutReceipts(payments, safeDocuments)
  const linkReceipt = (document) =>
    isDocumentActionBlocked()
      ? setError(getDocumentActionBlockedMessage())
      : modalsFunc.add({
      title: 'Связать чек с оплатой',
      confirmButtonName: 'Сохранить',
      declineButtonName: 'Закрыть',
      Children: (props) => (
        <ReceiptPaymentDialog
          {...props}
          onOpenPayment={onOpenPayment}
          document={document}
          eventId={entityId}
          onSaved={async (data) => {
            entityChanged(data.entity)
            await emitChange(
              safeDocuments.map((item) =>
                item.id === document.id ? data.document : item
              )
            )
          }}
        />
      ),
    })
  const openEditDocumentModal = (document) => {
    if (isDocumentActionBlocked()) {
      setError(getDocumentActionBlockedMessage())
      return
    }
    modalsFunc.add({
      title: 'Редактировать документ',
      confirmButtonName: 'Сохранить',
      declineButtonName: 'Закрыть',
      closeButtonName: 'Закрыть',
      Children: (props) => (
        <DocumentEditDialog
          {...props}
          document={document}
          eventId={entityType === 'events' ? entityId : null}
          onOpenPayment={onOpenPayment}
          canReplaceFile={Boolean(filesEndpoint && !readOnly && !isDocumentActionBlocked())}
          onSave={async (changes, replacement) => {
            const eventGuardEnabled =
              entityType === 'events' &&
              Boolean(entityId) &&
              Boolean(onDocumentSyncChangeRef.current)
            if (isDocumentActionBlocked()) {
              throw new Error(getDocumentActionBlockedMessage())
            }
            if (replacement && filesEndpoint && !readOnly) {
              const singleKey = [entityType === 'clients' ? 'client' : 'event', entityId]
              const operationEntityId = entityId
              const baselineDocuments = formBaseline.current.documents
              let latestVersion = null
              let retryInFlight = false
              const friendlyReadError = (reason) => {
                const message = reason instanceof Error ? reason.message : ''
                return message.startsWith('Не удалось получить актуальные документы')
                  ? message
                  : `Не удалось получить актуальные документы${message ? `: ${message}` : ''}. Сохранение заявки заблокировано — нажмите «Обновить документы».`
              }
              const notifySync = (state) => {
                if (!eventGuardEnabled) return
                const next = {
                  pending: Boolean(state?.pending),
                  error: typeof state?.error === 'string' ? state.error : '',
                  retry: typeof state?.retry === 'function' ? state.retry : null,
                }
                replacementGuardRef.current =
                  next.pending || Boolean(next.error) || Boolean(next.retry)
                replacementGuardErrorRef.current = next.error
                notifyDocumentSync({ ...next, entityId: operationEntityId })
              }
              const reconcileForm = (confirmed) => {
                const serverDocuments = mergeLegacyEventDocuments(confirmed)
                onChange?.(current => {
                  const next = reconcileDocuments(
                    baselineDocuments,
                    normalizeEventDocuments(current, { trustStorageKey: true }),
                    serverDocuments,
                    document.id
                  )
                  return JSON.stringify(next) === JSON.stringify(current) ? current : next
                })
                formBaseline.current = { entityId: operationEntityId, documents: serverDocuments }
              }
              const fetchConfirmedDocuments = async () => {
                const fresh = await apiJson(`/api/events/${encodeURIComponent(operationEntityId)}`, {
                  method: 'GET', cache: 'no-store',
                })
                const confirmed = fresh?.data
                if (
                  !fresh?.success ||
                  confirmed?._id !== operationEntityId ||
                  !Array.isArray(confirmed.documents) ||
                  (latestVersion && compareEntityVersions(confirmed, latestVersion) < 0)
                ) {
                  throw new Error('Не удалось получить актуальные документы. Сохранение заявки заблокировано — нажмите «Обновить документы».')
                }
                return confirmed
              }
              const retryDocuments = async () => {
                if (!eventGuardEnabled || retryInFlight) return false
                retryInFlight = true
                notifySync({ pending: true, error: '', retry: retryDocuments })
                try {
                  const confirmed = await fetchConfirmedDocuments()
                  reconcileForm(confirmed)
                  notifySync({ pending: false, error: '', retry: null })
                  return true
                } catch (reason) {
                  notifySync({
                    pending: false,
                    error: friendlyReadError(reason),
                    retry: retryDocuments,
                  })
                  return false
                } finally {
                  retryInFlight = false
                }
              }
              const getCachedEntities = () => [
                queryClient.getQueryData?.(singleKey),
                ...(queryClient.getQueriesData?.({ queryKey: [entityType] }) ?? []).flatMap(([, value]) =>
                  (Array.isArray(value) ? value : Array.isArray(value?.data) ? value.data : [])
                    .filter(item => item?._id === operationEntityId)
                ),
              ].filter(Boolean)
              const getLatestCachedVersion = () => {
                const cached = getCachedEntities()
                return cached.length
                  ? cached.reduce((newest, current) =>
                      compareEntityVersions(current, newest) > 0 ? current : newest)
                  : null
              }
              const tryReconcileAfterUncertainFailure = async () => {
                latestVersion = getLatestCachedVersion()
                try {
                  const confirmed = await fetchConfirmedDocuments()
                  reconcileForm(confirmed)
                  notifySync({ pending: false, error: '', retry: null })
                } catch (readReason) {
                  notifySync({
                    pending: false,
                    error: friendlyReadError(readReason),
                    retry: retryDocuments,
                  })
                }
              }
              if (eventGuardEnabled) {
                notifySync({ pending: true, error: '', retry: retryDocuments })
              }
              const form = new FormData()
              form.set('documentId', document.id)
              form.set('expectedFile', JSON.stringify(document.file))
              form.set('file', replacement)
              for (const [field, value] of Object.entries(changes)) form.set(field, value)
              let response
              try {
                response = await fetch(filesEndpoint, { method: 'PATCH', body: form })
              } catch (reason) {
                if (eventGuardEnabled) await tryReconcileAfterUncertainFailure()
                throw reason
              }
              const result = await response.json().catch(() => null)
              const explicitFailure = result?.success === false
              if (
                !response.ok ||
                !result?.success ||
                result.data?.document?.id !== document.id ||
                result.data.entity?._id !== operationEntityId ||
                !Array.isArray(result.data.entity.documents)
              ) {
                if (explicitFailure) {
                  notifySync({ pending: false, error: '', retry: null })
                  throw new Error(
                    result?.error?.message || result?.error ||
                      'Не удалось подтвердить замену. Откройте документ заново.'
                  )
                }
                if (eventGuardEnabled) await tryReconcileAfterUncertainFailure()
                throw new Error(
                  result?.error?.message || result?.error ||
                    'Не удалось подтвердить замену. Откройте документ заново.'
                )
              }
              const entity = result.data.entity
              const cachedEntities = getCachedEntities()
              // Запоздалый PATCH не публикуем, но отдельная форма события
              // должна получить актуальные привязки до следующего сохранения.
              const latest = cachedEntities.reduce((newest, current) =>
                compareEntityVersions(current, newest) > 0 ? current : newest, entity)
              if (latest !== entity) {
                if (entityType === 'events') {
                  latestVersion = latest
                  let confirmed = cachedEntities.find(current =>
                    Array.isArray(current.documents) && compareEntityVersions(current, latest) === 0)
                  if (!confirmed) {
                    try {
                      confirmed = await fetchConfirmedDocuments()
                    } catch (reason) {
                      notifySync({
                        pending: false,
                        error: friendlyReadError(reason),
                        retry: retryDocuments,
                      })
                      throw reason
                    }
                  }
                  reconcileForm(confirmed)
                  notifySync({ pending: false, error: '', retry: null })
                }
                return
              }
              const update = (current) => ({
                ...entity,
                ...current,
                documents: entity.documents,
                updatedAt: entity.updatedAt,
                ...(entity.syncVersion == null ? {} : { syncVersion: entity.syncVersion }),
                ...(entity.__v == null ? {} : { __v: entity.__v }),
              })
              queryClient.setQueryData(singleKey, update)
              queryClient.setQueriesData({ queryKey: [entityType] }, current => {
                const items = Array.isArray(current) ? current : current?.data
                if (!Array.isArray(items)) return current
                const next = items.map(item => item._id === operationEntityId ? update(item) : item)
                return Array.isArray(current) ? next : { ...current, data: next }
              })
              // У клиента onChange выполняет PUT. PATCH уже сохранил документы.
              // У события onChange — setter локальной формы, не серверная запись.
              if (entityType === 'events') {
                reconcileForm(entity)
              }
              notifySync({ pending: false, error: '', retry: null })
              onEntityChange?.(queryClient.getQueryData(singleKey))
              return
            }
            if (entityType === 'events' && entityId) {
              const payload = await apiJson(
                `/api/events/${encodeURIComponent(entityId)}/documents`,
                {
                  method: 'PATCH',
                  body: JSON.stringify({
                    documentId: document.id,
                    ...changes,
                  }),
                }
              )
              entityChanged(payload?.data?.entity)
              await emitChange(payload?.data?.entity?.documents ?? [])
              return
            }
            await emitChange(
              safeDocuments.map((item) =>
                item.id === document.id ? { ...item, ...changes } : item
              )
            )
          }}
        />
      ),
    })
  }
  const openAddDocumentModal = (
    initialType = 'other',
    initialTransactionId = ''
  ) => {
    modalsFunc.add({
      title: 'Добавить документ',
      confirmButtonName: 'Добавить',
      declineButtonName: 'Закрыть',
      closeButtonName: 'Закрыть',
      Children: (props) => (
        <DocumentCreateDialog
          {...props}
          entityId={entityId}
          entityType={entityType}
          entityLabel={entityLabel}
          templates={documentTemplates}
          onOpenPayment={onOpenPayment}
          initialType={initialType}
          initialTransactionId={initialTransactionId}
          hasAgreedProposal={hasAgreedProposal}
          onAdd={(document) => emitChange([...safeDocuments, document])}
          onUploaded={async (data) => {
            entityChanged(data.entity)
            await emitChange([
              ...safeDocuments,
              ...(data.entity?.documents || []),
              data.document,
            ])
          }}
        />
      ),
    })
  }

  return (
    <div className={`flex flex-col gap-3 ${noMargin ? '' : 'mt-2'}`}>
      {error ? (
        <Notice tone="error" role="alert" className="rounded">
          {error}
        </Notice>
      ) : null}

      {(showHeading || help || !readOnly) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {showHeading ? (
            <div className="text-sm font-semibold text-gray-800">
              Файлы и документы · {safeDocuments.length}
            </div>
          ) : null}
          {help ? <FieldHelp text={help} label="Файлы и документы" /> : null}
          {!readOnly && (
            <AddIconButton
              onClick={() => openAddDocumentModal()}
              title="Добавить документ"
              label="Добавить документ"
              size="sm"
              className="ml-auto px-3"
            />
          )}
        </div>
      )}

      {!readOnly && missingReceipts.length ? (
        <Notice tone="info">
          <div>
            К {missingReceipts.length} оплатам ещё не привязан чек. Если чек уже
            добавлен без связи, он остаётся в списке документов.
          </div>
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            {missingReceipts.map((payment) => (
              <AddIconButton
                key={payment._id}
                title={`Добавить чек к оплате ${Number(payment.amount).toLocaleString('ru-RU')} ₽`}
                label={`Добавить чек · ${Number(payment.amount).toLocaleString('ru-RU')} ₽ · ${new Date(payment.date).toLocaleDateString('ru-RU')}`}
                size="sm"
                className="px-3"
                onClick={() =>
                  openAddDocumentModal('receipt', String(payment._id))
                }
              />
            ))}
          </div>
        </Notice>
      ) : null}
      {safeDocuments.length > 0 ? (
        <div className="flex flex-col gap-2">
          {visibleDocuments.map((document) => (
            <div
              key={document.id}
              data-document-card={document.id}
              className="rounded border border-gray-200 p-3"
            >
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-gray-800">
                    {document.title || getDocumentDefaultTitle(document.type)}
                    {document.transactionId ? (
                      <span className="ml-2 text-xs font-normal">
                        · к оплате
                      </span>
                    ) : null}
                    {document.documentDate ? (
                      <span className="ml-2 text-xs font-normal">
                        от {document.documentDate.split('-').reverse().join('.')}
                      </span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    title={document.file?.name || undefined}
                    onClick={() => openDocument(document)}
                    className="mt-1 block max-w-full cursor-pointer truncate text-left text-xs text-gray-500 hover:text-gray-900"
                  >
                    {document.file?.contentType?.startsWith('audio/')
                      ? 'Аудиозапись'
                      : getDocumentTypeLabel(document.type, document.customTypeName)}{' '}
                    · {document.url || document.file?.name || 'Документ'}
                    {formatFileSize(document.file?.size)
                      ? ` · ${formatFileSize(document.file.size)}`
                      : ''}
                  </button>
                </div>
                {!readOnly && (
                  <div className="flex shrink-0 items-center gap-2">
                    <IconActionButton
                      icon={faPencilAlt}
                      title="Редактировать документ"
                      size="sm"
                      onClick={() => openEditDocumentModal(document)}
                    />
                    <IconActionButton
                      icon={faTrashAlt}
                      title="Удалить документ"
                      variant="danger"
                      size="sm"
                      onClick={() => removeDocument(document)}
                    />
                  </div>
                )}
              </div>
              {!readOnly &&
              entityType === 'events' &&
              entityId &&
              document.type === 'receipt' &&
              (onOpenPayment || document.transactionId || payments.some(isReceiptPayment)) ? (
                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    className="action-icon-button min-h-9 cursor-pointer rounded border px-3 text-xs"
                    onClick={() => linkReceipt(document)}
                  >
                    {document.transactionId
                      ? 'Изменить оплату'
                      : 'Связать с оплатой'}
                  </button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {Number(maxVisible) > 0 && safeDocuments.length > Number(maxVisible) ? (
        <button
          type="button"
          className="client-view-action-btn min-h-9 cursor-pointer self-start rounded border px-3 py-1 text-xs font-semibold transition"
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? 'Показать последние' : 'Показать все'}
        </button>
      ) : null}
    </div>
  )
}

export default DocumentsEditor
