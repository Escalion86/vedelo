'use client'

import fieldHelp from '@helpers/fieldHelp.json'
import FieldHelp from '@components/FieldHelp'

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useAtom, useAtomValue } from 'jotai'
import {
  CatalogTabs,
  CatalogWorkspace,
  CatalogHeading,
  CatalogRow,
  CatalogAction,
  useCatalogSelection,
} from './CatalogWorkspace'
import css from './CatalogWorkspace.module.css'
import CatalogOrders from './CatalogOrders'
import DocxPreview from './DocxPreview'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import ComboBox from '@components/ComboBox'
import Notice from '@components/Notice'
import AppButton from '@components/AppButton'
import Input from '@components/Input'
import ReactMarkdown from 'react-markdown'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import { modalsFuncAtom } from '@state/atoms'
import { apiJson } from '@helpers/apiClient'
import useSnackbar from '@helpers/useSnackbar'
import { getActivityProfile } from '@helpers/activityProfile.mjs'
import {
  BUILT_IN_CONTRACT_TEMPLATES,
  getRecommendedBuiltInContractTemplates,
} from '@helpers/builtInContractTemplates.mjs'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import {
  DOCUMENT_TYPE_OPTIONS,
  DOCUMENT_TYPES,
  getDocumentTypeLabel,
} from '@helpers/documentTypes'
import {
  normalizeDocumentTemplatesFromSettings,
  validateDocxTemplateFileMeta,
} from '@helpers/documentTemplates'

const DEFAULT_CONTRACT_TEMPLATE_DOWNLOAD_URL =
  '/templates/default-contract-template.docx'
const DEFAULT_ACT_TEMPLATE_DOWNLOAD_URL = '/api/document-templates/examples/act'
const builtInDownloadUrl = (id) => `/api/document-templates/built-in/${id}`

const DocxDocumentsGuide = () => {
  const [content, setContent] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true

    const load = async () => {
      setLoading(true)
      setError('')
      try {
        const response = await fetch('/api/public/docs/docx-documents')
        if (!response.ok) throw new Error(String(response.status))
        const text = await response.text()
        if (!active) return
        setContent(text)
      } catch (loadError) {
        if (!active) return
        setError('Не удалось загрузить инструкцию DOCX')
      } finally {
        if (active) setLoading(false)
      }
    }

    load()
    return () => {
      active = false
    }
  }, [])

  if (loading) return <div className="text-sm text-gray-600">Загрузка...</div>
  if (error) return <div className="text-sm text-(--cabinet-danger)">{error}</div>

  return (
    <div className="max-h-[65dvh] overflow-auto text-sm leading-6 text-gray-800">
      <ReactMarkdown
        components={{
          h1: ({ ...props }) => (
            <h1
              className="mb-3 text-xl font-semibold text-gray-900"
              {...props}
            />
          ),
          h2: ({ ...props }) => (
            <h2
              className="mt-4 mb-2 text-lg font-semibold text-gray-900"
              {...props}
            />
          ),
          h3: ({ ...props }) => (
            <h3
              className="mt-3 mb-2 text-base font-semibold text-gray-900"
              {...props}
            />
          ),
          p: ({ ...props }) => <p className="mb-2" {...props} />,
          ul: ({ ...props }) => (
            <ul className="mb-2 list-disc pl-5" {...props} />
          ),
          ol: ({ ...props }) => (
            <ol className="mb-2 list-decimal pl-5" {...props} />
          ),
          li: ({ ...props }) => <li className="mb-1" {...props} />,
          code: ({ className, children, ...props }) =>
            className ? (
              <code
                className={`block overflow-auto rounded-xl bg-(--cabinet-paper) p-3 text-xs text-(--cabinet-ink) ${className}`}
                {...props}
              >
                {children}
              </code>
            ) : (
              <code
                className="rounded bg-(--cabinet-paper) px-1 py-0.5 text-xs text-(--cabinet-ink)"
                {...props}
              >
                {children}
              </code>
            ),
          pre: ({ ...props }) => <pre className="mb-3" {...props} />,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}

const DocumentsContent = () => {
  const [siteSettings, setSiteSettings] = useAtom(siteSettingsAtom)
  const [error, setError] = useState('')
  const tariffs = useAtomValue(tariffsAtom)
  const loggedUser = useAtomValue(loggedUserAtom)
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const snackbar = useSnackbar()

  const customSettings = useMemo(
    () => siteSettings?.custom ?? {},
    [siteSettings]
  )
  const tariffAccess = useMemo(
    () => getUserTariffAccess(loggedUser, tariffs),
    [loggedUser, tariffs]
  )
  const canUseDocuments = Boolean(tariffAccess?.allowDocuments)
  const documentTemplates = useMemo(
    () => normalizeDocumentTemplatesFromSettings(customSettings),
    [customSettings]
  )

  const readFileAsBase64 = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        const result = String(reader.result ?? '')
        const [, payload = ''] = result.split(',')
        resolve(payload || '')
      }
      reader.onerror = () => reject(new Error('Ошибка чтения файла'))
      reader.readAsDataURL(file)
    })

  const saveDocumentTemplates = async (templates) => {
    const normalizedTemplates = normalizeDocumentTemplatesFromSettings({
      documentTemplates: templates,
    })

    const response = await apiJson('/api/site', {
      method: 'POST',
      body: JSON.stringify({
        custom: { documentTemplates: normalizedTemplates },
      }),
    })
    setSiteSettings(response.data)
  }

  const openTemplateEditor = (template = null, builtIn = null) => {
    const isEdit = Boolean(template?.id)

    const TemplateEditor = ({ closeModal, setOnConfirmFunc }) => {
      const fileHint = useId()
      const [name, setName] = useState(template?.name ?? builtIn?.name ?? '')
      const [type, setType] = useState(
        template?.type ?? DOCUMENT_TYPES.CONTRACT
      )
      const [customTypeName, setCustomTypeName] = useState(
        template?.customTypeName ?? ''
      )
      const [file, setFile] = useState(null)
      const [error, setError] = useState('')
      const confirmRef = useRef(null)
      const requestId = useRef(null)

      const handleSave = useCallback(async () => {
        const normalizedName = String(name ?? '').trim()
        if (!normalizedName) {
          setError('Введите название шаблона')
          return
        }
        if (!isEdit && !file && !builtIn) {
          setError('Загрузите DOCX-файл')
          return
        }
        if (file) {
          const validation = validateDocxTemplateFileMeta(file)
          if (!validation.valid) {
            setError(validation.error)
            return
          }
        }

        setError('')
        try {
          if (builtIn) {
            requestId.current ||= crypto.randomUUID()
            const { data } = await apiJson(builtInDownloadUrl(builtIn.id), {
              method: 'POST',
              body: JSON.stringify({
                name: normalizedName,
                requestId: requestId.current,
              }),
            })
            setSiteSettings((current) => ({
              ...current,
              custom: {
                ...current.custom,
                documentTemplates: [
                  ...normalizeDocumentTemplatesFromSettings(
                    current.custom
                  ).filter(({ id }) => id !== data.id),
                  data,
                ],
              },
            }))
            snackbar.success('Шаблон добавлен')
            closeModal()
            return
          }
          const now = new Date().toISOString()
          const base64 = file ? await readFileAsBase64(file) : ''
          const nextTemplate = {
            id:
              template?.id ||
              (typeof crypto !== 'undefined' && crypto?.randomUUID
                ? crypto.randomUUID()
                : `template-${Date.now()}`),
            name: normalizedName,
            type,
            customTypeName:
              type === DOCUMENT_TYPES.OTHER
                ? String(customTypeName ?? '').trim()
                : '',
            fileName: file?.name || template?.fileName || 'template.docx',
            templateBase64: base64 || template?.templateBase64 || '',
            baseTemplateId: template?.baseTemplateId,
            createdAt: template?.createdAt || now,
            updatedAt: now,
          }
          const nextTemplates = isEdit
            ? documentTemplates.map((item) =>
                item.id === template.id ? nextTemplate : item
              )
            : [...documentTemplates, nextTemplate]
          await saveDocumentTemplates(nextTemplates)
          closeModal()
        } catch (reason) {
          setError(
            reason.message || 'Не удалось сохранить шаблон. Попробуйте ещё раз.'
          )
        }
      }, [closeModal, customTypeName, file, name, type])

      useEffect(() => {
        confirmRef.current = handleSave
      }, [handleSave])

      useEffect(() => {
        setOnConfirmFunc(() => confirmRef.current?.())
      }, [setOnConfirmFunc])

      return (
        <div className="flex flex-col gap-3">
          {error ? (
            <Notice tone="error" role="alert" className="rounded">
              {error}
            </Notice>
          ) : null}
          <Input
            label="Название шаблона"
            maxLength={160}
            value={name}
            onChange={setName}
            noMargin
            fullWidth
          />
          {!builtIn && (
            <ComboBox
              label="Тип документа"
              help={fieldHelp['documents.templateType']}
              items={DOCUMENT_TYPE_OPTIONS}
              value={type}
              onChange={(value) => setType(value || DOCUMENT_TYPES.OTHER)}
              noMargin
              fullWidth
            />
          )}
          {type === DOCUMENT_TYPES.OTHER ? (
            <Input
              label="Название типа"
              value={customTypeName}
              onChange={setCustomTypeName}
              noMargin
              fullWidth
            />
          ) : null}
          {!builtIn && (
            <div className="flex min-w-0 flex-col gap-2">
              <label className={css.templateUpload}>
                <input
                  type="file"
                  className="sr-only"
                  aria-describedby={fileHint}
                  accept=".docx"
                  onChange={(event) => {
                    setError('')
                    setFile(event.target.files?.[0] ?? null)
                  }}
                />
                {file || isEdit ? 'Заменить файл DOCX' : 'Выбрать файл DOCX'}
              </label>
              <span role="status" className="text-sm [overflow-wrap:anywhere]">
                {file?.name || template?.fileName}
              </span>
              <p id={fileHint} className="text-sm text-[var(--cabinet-muted)]">
                Размер файла до 5 МБ.
                {isEdit && !file && ' Можно оставить текущий файл.'}
              </p>
            </div>
          )}
        </div>
      )
    }

    modalsFunc.add({
      title: builtIn
        ? 'Сделать шаблоном'
        : isEdit
          ? 'Редактирование шаблона'
          : 'Новый шаблон',
      confirmButtonName: 'Сохранить',
      declineButtonName: 'Закрыть',
      showDecline: true,
      Children: TemplateEditor,
    })
  }

  const openBuiltInCatalog = () => {
    const recommended = getRecommendedBuiltInContractTemplates(
      getActivityProfile(siteSettings).preset
    )
    const recommendedIds = new Set(recommended.map(({ id }) => id))
    const catalog = [
      ...recommended,
      ...BUILT_IN_CONTRACT_TEMPLATES.filter(
        ({ id }) => !recommendedIds.has(id)
      ),
    ]

    modalsFunc.add({
      uid: 'built-in-contract-catalog',
      title: 'Стандартные договоры',
      onlyCloseButtonShow: true,
      Children: () => (
        <ul className="built-in-contract-catalog tablet:grid-cols-2 grid grid-cols-1 gap-3 pb-2">
          {catalog.map((template) => (
            <li
              key={template.id}
              className="flex min-w-0 flex-col gap-2 rounded border border-gray-200 p-3"
            >
              <div>
                <h3 className="text-sm font-semibold">{template.name}</h3>
                {recommendedIds.has(template.id) && (
                  <p className="text-xs text-gray-600">
                    Рекомендуем по вашей сфере
                  </p>
                )}
              </div>
              <p className="text-sm text-gray-600">{template.description}</p>
              <div className="mt-auto flex flex-wrap items-center gap-2">
                <a
                  href={builtInDownloadUrl(template.id)}
                  download
                  aria-label={`Скачать Word: ${template.name}`}
                  className="ui-btn ui-btn-secondary min-h-10 px-3 py-2 text-xs"
                >
                  Скачать Word
                </a>
                <AppButton
                  size="sm"
                  variant="secondary"
                  className="min-h-10"
                  aria-label={`Сделать шаблоном: ${template.name}`}
                  onClick={() => openTemplateEditor(null, template)}
                >
                  Сделать шаблоном
                </AppButton>
              </div>
            </li>
          ))}
        </ul>
      ),
    })
  }

  const selection = useCatalogSelection(null)
  const terms = useWorkItemTerminology()
  const [tab, setTab] = useState(0)
  const [deleting, setDeleting] = useState(false)
  const active =
    documentTemplates.find((item) => item.id === selection.key) ||
    documentTemplates[0]
  if (!canUseDocuments)
    return (
      <div className="p-4">
        <Notice tone="warning">
          Работа с документами недоступна на текущем тарифе.
        </Notice>
      </div>
    )
  const tabs = (
    <CatalogTabs
      label="Документы"
      options={['Шаблоны', `По ${terms.pluralDative}`]}
      value={tab}
      onChange={(value) => {
        selection.back()
        setTab(value)
      }}
    />
  )
  if (tab) return <CatalogOrders mode="documents" tabs={tabs} />
  const guide = () =>
    modalsFunc.add({
      title: 'Инструкция DOCX',
      showDecline: true,
      declineButtonName: 'Закрыть',
      Children: DocxDocumentsGuide,
    })
  const remove = async () => {
    if (!active || deleting || !window.confirm('Удалить шаблон документа?'))
      return
    setDeleting(true)
    setError('')
    try {
      await saveDocumentTemplates(
        documentTemplates.filter((item) => item.id !== active.id)
      )
      selection.back()
    } catch (reason) {
      setError(
        reason.message || 'Не удалось удалить шаблон. Попробуйте ещё раз.'
      )
    } finally {
      setDeleting(false)
    }
  }
  const download = () => {
    try {
      const bytes = Uint8Array.from(atob(active.templateBase64), (char) =>
        char.charCodeAt(0)
      )
      const url = URL.createObjectURL(
        new Blob([bytes], {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        })
      )
      const link = document.createElement('a')
      link.href = url
      link.download = active.fileName.replace(/(\.docx)?$/i, '.docx')
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      setError('Не удалось скачать шаблон. Проверьте файл в редакторе.')
    }
  }
  const list = (
    <>
      {tabs}
      <CatalogHeading
        action={
          <CatalogAction
            tone="primary"
            icon="add"
            aria-label="Добавить шаблон"
            disabled={deleting}
            onClick={() => openTemplateEditor()}
          >
            Шаблон
          </CatalogAction>
        }
      >
        Мои шаблоны{' '}
        <FieldHelp
          text={fieldHelp['documents.templates']}
          label="Шаблоны документов"
        />
      </CatalogHeading>
      {!documentTemplates.length ? (
        <p className={css.muted}>Шаблоны ещё не загружены</p>
      ) : (
        <div className={css.group}>
          {documentTemplates.map((template) => (
            <CatalogRow
              key={template.id}
              icon="document"
              name={template.name}
              description={getDocumentTypeLabel(
                template.type,
                template.customTypeName
              )}
              badge="DOCX"
              active={active === template}
              onClick={() => {
                setError('')
                selection.select(template.id)
              }}
            />
          ))}
        </div>
      )}
      <div className={css.group}>
        <CatalogRow
          icon="layers"
          name="Стандартные договоры"
          description="Выбрать готовый шаблон"
          onClick={openBuiltInCatalog}
        />
        {modalsFunc.settings?.artistRequisitesEditor && (
          <CatalogRow
            icon="user"
            name="Редактировать реквизиты"
            onClick={() => modalsFunc.settings.artistRequisitesEditor()}
          />
        )}
        <CatalogRow
          icon="help"
          name="Открыть инструкцию DOCX"
          onClick={guide}
        />
      </div>
      <CatalogHeading>Примеры заполнения</CatalogHeading>
      <div className={css.bar}>
        <CatalogAction
          icon="down"
          href={DEFAULT_CONTRACT_TEMPLATE_DOWNLOAD_URL}
          download
        >
          Скачать прежний пример договора
        </CatalogAction>
        <CatalogAction
          icon="down"
          href={DEFAULT_ACT_TEMPLATE_DOWNLOAD_URL}
          download
        >
          Скачать пример акта
        </CatalogAction>
      </div>
    </>
  )
  return (
    <CatalogWorkspace
      list={list}
      title="Шаблон документа"
      selection={selection}
    >
      {error && (
        <Notice tone="error" role="alert">
          {error}
        </Notice>
      )}
      {active ? (
        <>
          <h2 className={css.title}>{active.name}</h2>
          <div className={css.paper}>
            <h3>{getDocumentTypeLabel(active.type, active.customTypeName)}</h3>
            <CatalogRow
              icon="file"
              name={active.fileName}
              description="Шаблон Word"
              badge="DOCX"
            />
            <DocxPreview
              key={active.id + active.updatedAt}
              template={active}
              user={loggedUser}
              settings={siteSettings}
              terms={terms}
            />
            <CatalogAction icon="down" onClick={download}>
              Скачать шаблон
            </CatalogAction>
          </div>
          <div className={css.bar}>
            <CatalogAction
              icon="edit"
              tone="primary"
              disabled={deleting}
              onClick={() => openTemplateEditor(active)}
            >
              Редактировать
            </CatalogAction>
            <CatalogAction
              icon="trash"
              tone="danger"
              disabled={deleting}
              onClick={remove}
            >
              Удалить
            </CatalogAction>
          </div>
          <div className={css.group}>
            <CatalogRow
              icon="work"
              name={`Выбрать ${terms.accusative}`}
              description="Создать документ в редакторе"
              onClick={() => {
                selection.back()
                setTab(1)
              }}
            />
          </div>
        </>
      ) : (
        <p className={css.muted}>
          Добавьте собственный DOCX или выберите стандартный договор.
        </p>
      )}
    </CatalogWorkspace>
  )
}

export default DocumentsContent
