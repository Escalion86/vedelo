import fieldHelp from '@helpers/fieldHelp.json'
import FieldHelp from '@components/FieldHelp'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSetAtom } from 'jotai'
import formatDateTime from '@helpers/formatDateTime'
import getPersonFullName from '@helpers/getPersonFullName'
import useSnackbar from '@helpers/useSnackbar'
import { useClientQuery, useClientsQuery } from '@helpers/useClientsQuery'
import clientsAtom from '@state/atoms/clientsAtom'
import AppButton from '@components/AppButton'
import CabinetIcon from '@components/CabinetIcon'
import CardListSearch from '@components/CardListSearch'
import Input from '@components/Input'
import formatRecordPhone from '../../cards/RecordPhone'
import styles from './RecordDetails.module.css'
import details from './ContactDetails.module.css'
import Notice from '@components/Notice'

const loadCandidates = async (clientId) => {
  const response = await fetch(`/api/clients/${clientId}/messenger/candidates`)
  const result = await response.json().catch(() => ({}))
  if (!response.ok || result?.success === false) {
    throw new Error(result?.error?.message || 'Не удалось загрузить переписки')
  }
  return Array.isArray(result?.data?.conversations)
    ? result.data.conversations
    : []
}

const patchCandidate = async ({
  clientId,
  provider,
  conversationId,
  linked,
}) => {
  const response = await fetch(
    `/api/clients/${clientId}/messenger/candidates`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, conversationId, linked }),
    }
  )
  const result = await response.json().catch(() => ({}))
  if (!response.ok || result?.success === false) {
    throw new Error(result?.error?.message || 'Не удалось обновить связь')
  }
  return Array.isArray(result?.data?.conversations)
    ? result.data.conversations
    : []
}

const linkVkById = async ({ clientId, vk }) => {
  const response = await fetch(`/api/clients/${clientId}/messenger/vk-link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vk }),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok || result?.success === false) {
    throw new Error(result?.error?.message || 'Не удалось привязать VK')
  }
  return result?.data?.conversation ?? null
}

const loadMergePreview = async ({ clientId, duplicateClientId }) => {
  const params = new URLSearchParams({ duplicateClientId })
  const response = await fetch(`/api/clients/${clientId}/merge?${params}`)
  const result = await response.json().catch(() => ({}))
  if (!response.ok || result?.success === false) {
    throw new Error(result?.error?.message || 'Не удалось подготовить слияние')
  }
  return result?.data ?? null
}

const mergeDuplicateClient = async ({ clientId, duplicateClientId }) => {
  const response = await fetch(`/api/clients/${clientId}/merge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ duplicateClientId }),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok || result?.success === false) {
    throw new Error(result?.error?.message || 'Не удалось объединить клиентов')
  }
  return result?.data ?? null
}

const FILTER_PROVIDERS = [
  { value: 'all', label: 'Все' },
  { value: 'avito', label: 'Avito' },
  { value: 'vk', label: 'VK' },
  { value: 'telegram', label: 'Telegram' },
]

const FILTER_STATUSES = [
  { value: 'all', label: 'Все' },
  { value: 'linked', label: 'Связанные' },
  { value: 'available', label: 'Непривязанные' },
]

const clientContactMergeFunc = (clientId) => {
  const ClientContactMergeModal = ({ closeModal }) => {
    const snackbar = useSnackbar()
    const queryClient = useQueryClient()
    const setClients = useSetAtom(clientsAtom)
    const { data: clients = [] } = useClientsQuery()
    const initialClient = useMemo(
      () => clients.find((item) => item._id === clientId) ?? null,
      [clients]
    )
    const { data: client = initialClient } = useClientQuery(
      clientId,
      initialClient
    )
    const [section, setSection] = useState('merge')
    const [conversations, setConversations] = useState([])
    const [loading, setLoading] = useState(false)
    const [updatingKey, setUpdatingKey] = useState('')
    const [search, setSearch] = useState('')
    const [vkInput, setVkInput] = useState(client?.vk || '')
    const [vkLinking, setVkLinking] = useState(false)
    const [providerFilter, setProviderFilter] = useState('all')
    const [statusFilter, setStatusFilter] = useState('all')
    const [vkInputInitialized, setVkInputInitialized] = useState(false)
    const [duplicateSearch, setDuplicateSearch] = useState('')
    const [duplicateClientId, setDuplicateClientId] = useState('')
    const [mergeTargetClientId, setMergeTargetClientId] = useState(clientId)
    const [mergePreview, setMergePreview] = useState(null)
    const [mergeLoading, setMergeLoading] = useState(false)
    const [merging, setMerging] = useState(false)

    const load = useCallback(
      async ({ showSuccess = false } = {}) => {
        if (!clientId) return
        setLoading(true)
        try {
          setConversations(await loadCandidates(clientId))
          if (showSuccess) snackbar.success('Переписки обновлены')
        } catch (error) {
          snackbar.error(error?.message || 'Не удалось загрузить переписки')
        } finally {
          setLoading(false)
        }
      },
      [snackbar]
    )

    useEffect(() => {
      load()
    }, [load])

    useEffect(() => {
      if (vkInputInitialized || !client?.vk) return
      setVkInput(client.vk)
      setVkInputInitialized(true)
    }, [client?.vk, vkInputInitialized])

    const filteredConversations = useMemo(() => {
      const query = search.trim().toLowerCase()
      return conversations.filter((item) => {
        if (providerFilter !== 'all' && item.provider !== providerFilter) {
          return false
        }
        if (statusFilter === 'linked' && !item.linkedToCurrentClient) {
          return false
        }
        if (statusFilter === 'available' && item.linkedToCurrentClient) {
          return false
        }
        if (!query) return true

        return [
          item.providerLabel,
          item.title,
          item.subtitle,
          item.externalId,
          item.lastMessageText,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(query)
      })
    }, [conversations, providerFilter, search, statusFilter])

    const linkedConversations = filteredConversations.filter(
      (item) => item.linkedToCurrentClient
    )
    const availableConversations = filteredConversations.filter(
      (item) => !item.linkedToCurrentClient
    )
    const linkedCount = conversations.filter(
      (item) => item.linkedToCurrentClient
    ).length
    const availableCount = conversations.length - linkedCount
    const duplicateClient = useMemo(
      () =>
        clients.find(
          (item) => String(item._id) === String(duplicateClientId)
        ) ?? null,
      [clients, duplicateClientId]
    )
    const duplicateCandidates = useMemo(() => {
      const query = duplicateSearch.trim().toLowerCase()
      return clients
        .filter((item) => String(item?._id) !== String(clientId))
        .filter((item) => {
          if (!query) return true
          return [
            getPersonFullName(item, { fallback: '' }),
            item.phone,
            item.whatsapp,
            item.telegram,
            item.vk,
            item.email,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(query)
        })
        .slice(0, 8)
    }, [clients, duplicateSearch])

    const toggleConversation = async (conversation, linked) => {
      const key = `${conversation.provider}:${conversation._id}`
      setUpdatingKey(key)
      try {
        const next = await patchCandidate({
          clientId,
          provider: conversation.provider,
          conversationId: conversation._id,
          linked,
        })
        setConversations(next)
        snackbar.success(linked ? 'Переписка привязана' : 'Переписка отвязана')
      } catch (error) {
        snackbar.error(error?.message || 'Не удалось обновить связь')
      } finally {
        setUpdatingKey('')
      }
    }

    const handleVkLink = async () => {
      const value = vkInput.trim()
      if (!value) {
        snackbar.error('Укажите VK ID, короткое имя или ссылку')
        return
      }

      setVkLinking(true)
      try {
        const linkedConversation = await linkVkById({ clientId, vk: value })
        const nextConversations = await loadCandidates(clientId)
        setConversations(nextConversations)
        setProviderFilter('vk')
        setStatusFilter('linked')
        if (linkedConversation?.externalId) {
          setSearch(linkedConversation.externalId)
        }
        snackbar.success('VK-диалог привязан')
      } catch (error) {
        snackbar.error(error?.message || 'Не удалось привязать VK')
      } finally {
        setVkLinking(false)
      }
    }

    const handlePreviewMerge = async () => {
      if (!duplicateClientId) {
        snackbar.error('Выберите клиента-дубль')
        return
      }

      setMergeLoading(true)
      try {
        const data = await loadMergePreview({ clientId, duplicateClientId })
        setMergePreview(data)
        setMergeTargetClientId(data?.recommendedTargetClientId || clientId)
        snackbar.success('Проверка слияния готова')
      } catch (error) {
        setMergePreview(null)
        snackbar.error(error?.message || 'Не удалось подготовить слияние')
      } finally {
        setMergeLoading(false)
      }
    }

    const handleMergeClients = async () => {
      if (!duplicateClientId) {
        snackbar.error('Выберите клиента-дубль')
        return
      }

      setMerging(true)
      try {
        const sourceClientId =
          String(mergeTargetClientId) === String(clientId)
            ? duplicateClientId
            : clientId
        const data = await mergeDuplicateClient({
          clientId: mergeTargetClientId,
          duplicateClientId: sourceClientId,
        })
        const updatedClient = data?.client
        const deletedClientId = data?.deletedClientId || sourceClientId
        setClients((prev = []) =>
          prev
            .filter((item) => String(item?._id) !== String(deletedClientId))
            .map((item) =>
              updatedClient && String(item?._id) === String(updatedClient._id)
                ? updatedClient
                : item
            )
        )
        await queryClient.invalidateQueries()
        setDuplicateClientId('')
        setMergeTargetClientId(clientId)
        setDuplicateSearch('')
        setMergePreview(null)
        snackbar.success('Клиенты объединены')
        closeModal?.()
      } catch (error) {
        snackbar.error(error?.message || 'Не удалось объединить клиентов')
      } finally {
        setMerging(false)
      }
    }

    const renderConversation = (conversation, linked) => {
      const key = `${conversation.provider}:${conversation._id}`
      return (
        <div key={key} className={`${details.heading} py-2`}>
          <div className="min-w-0 flex-[1_1_160px]">
            <strong>{conversation.title}</strong>
            {conversation.subtitle && (
              <p className={styles.muted}>{conversation.subtitle}</p>
            )}
            <p className={styles.muted}>
              {[
                conversation.providerLabel,
                conversation.externalId,
                formatDateTime(conversation.lastMessageAt),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <AppButton
            variant={linked ? 'secondary' : 'primary'}
            onClick={() => toggleConversation(conversation, !linked)}
            disabled={updatingKey === key}
          >
            {updatingKey === key
              ? 'Сохранение…'
              : linked
                ? 'Отвязать'
                : 'Привязать'}
          </AppButton>
        </div>
      )
    }

    const clientName = getPersonFullName(client, { fallback: 'Клиент' })
    const selectedClientIsTarget =
      String(mergeTargetClientId) === String(duplicateClientId)
    const mergeTargetClient = selectedClientIsTarget ? duplicateClient : client
    const mergeSourceClient = selectedClientIsTarget ? client : duplicateClient
    const preview = selectedClientIsTarget
      ? mergePreview?.targetPreview
      : mergePreview?.duplicatePreview || mergePreview?.preview
    const targetEvents = selectedClientIsTarget
      ? mergePreview?.duplicatePreview?.events
      : mergePreview?.targetPreview?.events
    const sourceEvents = selectedClientIsTarget
      ? mergePreview?.targetPreview?.events
      : mergePreview?.duplicatePreview?.events
    const currentEventsCount = Number(mergePreview?.targetPreview?.events || 0)
    const selectedEventsCount = Number(
      mergePreview?.duplicatePreview?.events || 0
    )
    const previewItems = preview
      ? [
          ['Мероприятия', preview.events],
          ['Доп. контакты в мероприятиях', preview.eventsOtherContacts],
          ['Коллега в мероприятиях', preview.eventsColleague],
          ['Транзакции', preview.transactions],
          ['Avito-диалоги', preview.avitoConversations],
          ['Avito-сообщения', preview.avitoMessages],
          ['VK-диалоги', preview.vkConversations],
          ['VK-сообщения', preview.vkMessages],
          ['Telegram-диалоги', preview.telegramConversations],
          ['Telegram-сообщения', preview.telegramMessages],
          ['Звонки', preview.calls],
        ].filter((item) => Number(item[1]) > 0)
      : []

    return (
      <div className={styles.view}>
        <h2>{clientName}</h2>
        <div className={styles.tabs} role="group" aria-label="Контакты клиента">
          <button
            type="button"
            aria-pressed={section === 'merge'}
            onClick={() => setSection('merge')}
          >
            Объединение
          </button>
          <button
            type="button"
            aria-pressed={section === 'chats'}
            onClick={() => setSection('chats')}
          >
            Переписки
          </button>
        </div>
        {section === 'merge' ? (
          <>
            <section>
              <h3>
                Объединить с другим контактом
                <FieldHelp
                  text={fieldHelp['client.merge']}
                  label="Объединить с другим контактом"
                />
              </h3>
              <p className={styles.muted}>
                Выберите второй контакт, проверьте связи и укажите направление
                объединения. Карточка-получатель останется, вторая будет
                удалена.
              </p>
            </section>
            <fieldset disabled={merging || mergeLoading} className="min-w-0">
              <CardListSearch
                label="Найти второй контакт"
                placeholder="Имя, телефон, Telegram, VK"
                value={duplicateSearch}
                onChange={(value) => {
                  setDuplicateSearch(value)
                  setMergePreview(null)
                }}
              />
              <div
                className={`${details.links} ${details.picker} mt-2 max-h-52`}
              >
                {duplicateCandidates.map((item) => {
                  const selected =
                    String(item._id) === String(duplicateClientId)
                  return (
                    <button
                      key={item._id}
                      type="button"
                      className={details.link}
                      aria-pressed={selected}
                      onClick={() => {
                        setDuplicateClientId(item._id)
                        setMergeTargetClientId(clientId)
                        setMergePreview(null)
                      }}
                    >
                      <CabinetIcon name="user" size={18} />
                      <span>
                        {getPersonFullName(item, { fallback: 'Без имени' })}
                        <small>
                          {[
                            formatRecordPhone(item.phone),
                            item.telegram,
                            item.vk,
                            item.email,
                          ]
                            .filter(Boolean)
                            .join(' · ') || item._id}
                        </small>
                      </span>
                      {selected && <CabinetIcon name="check" size={17} />}
                    </button>
                  )
                })}
                {!duplicateCandidates.length && (
                  <p className="py-2">Других контактов не найдено</p>
                )}
              </div>
            </fieldset>
            {duplicateClient && !mergePreview && (
              <p className={styles.muted}>
                Второй контакт ·{' '}
                {getPersonFullName(duplicateClient, { fallback: 'Без имени' })}
              </p>
            )}
            {mergePreview && mergeTargetClient && mergeSourceClient && (
              <>
                <h3>Направление объединения</h3>
                <dl className={details.facts}>
                  <div>
                    <dt>Останется</dt>
                    <dd>
                      {getPersonFullName(mergeTargetClient, {
                        fallback: 'Без имени',
                      })}
                      <small className={styles.muted}>
                        Мероприятий · {Number(targetEvents || 0)}
                      </small>
                    </dd>
                  </div>
                  <div>
                    <dt>Данные перенесутся, карточка удалится</dt>
                    <dd>
                      {getPersonFullName(mergeSourceClient, {
                        fallback: 'Без имени',
                      })}
                      <small className={styles.muted}>
                        Мероприятий · {Number(sourceEvents || 0)}
                      </small>
                    </dd>
                  </div>
                </dl>
                <button
                  className={styles.action}
                  type="button"
                  disabled={merging}
                  onClick={() =>
                    setMergeTargetClientId((current) =>
                      String(current) === String(clientId)
                        ? duplicateClientId
                        : clientId
                    )
                  }
                >
                  <CabinetIcon name="sync" size={17} /> Поменять направление
                </button>
                {String(mergeTargetClientId) ===
                  String(mergePreview?.recommendedTargetClientId) && (
                  <Notice tone="info">
                    {currentEventsCount === selectedEventsCount
                      ? 'Количество мероприятий одинаковое. По умолчанию сохраняется текущая карточка.'
                      : 'Рекомендуем сохранить карточку с большим числом связанных мероприятий.'}
                  </Notice>
                )}
              </>
            )}
            {preview && (
              <div>
                <h3>Будет перенесено записей · {preview.total}</h3>
                {previewItems.length > 0 && (
                  <dl className={details.facts}>
                    {previewItems.map(([label, count]) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd>{count}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            )}
            <AppButton
              variant="secondary"
              className="min-h-11"
              onClick={handlePreviewMerge}
              disabled={!duplicateClientId || mergeLoading || merging}
            >
              {mergeLoading ? 'Проверка…' : 'Проверить связи'}
            </AppButton>
            <AppButton
              className="min-h-11 whitespace-normal"
              onClick={handleMergeClients}
              disabled={
                !duplicateClientId || !mergePreview || merging || mergeLoading
              }
            >
              {merging ? 'Объединение…' : 'Объединить в указанном направлении'}
            </AppButton>
          </>
        ) : (
          <>
            <section>
              <div className={details.heading}>
                <h3>
                  Привязка переписки
                  <FieldHelp
                    text={fieldHelp['client.conversationLink']}
                    label="Привязка переписки"
                  />
                </h3>
                <button
                  className={styles.edit}
                  type="button"
                  onClick={() => load({ showSuccess: true })}
                  disabled={loading}
                >
                  <CabinetIcon name="sync" size={17} />
                  {loading ? 'Обновление…' : 'Обновить'}
                </button>
              </div>
              <p className={styles.muted}>
                После привязки сообщения попадут в общий чат клиента.
              </p>
            </section>
            <details className={styles.detailsRow}>
              <summary>
                <CabinetIcon name="link" size={18} />
                <strong>Привязать VK по ID</strong>
                <CabinetIcon name="down" size={16} />
              </summary>
              <Input
                value={vkInput}
                onChange={setVkInput}
                ariaLabel="ID пользователя VK"
                placeholder="id123456, 123456, vk.com/id123456 или screen_name"
                disabled={vkLinking}
                noMargin
              />
              <p className={styles.muted}>
                Для отправки ответа VK должен разрешать сообщения от группы.
              </p>
              <AppButton
                className="mt-2 min-h-11"
                onClick={handleVkLink}
                disabled={vkLinking}
              >
                {vkLinking ? 'Привязка…' : 'Привязать VK'}
              </AppButton>
            </details>
            <div>
              <CardListSearch
                label="Поиск диалога"
                value={search}
                onChange={setSearch}
                placeholder="Имя, текст сообщения, ID чата"
              />
            </div>
            {[
              ['Канал', FILTER_PROVIDERS, providerFilter, setProviderFilter],
              [
                'Связь с клиентом',
                FILTER_STATUSES,
                statusFilter,
                setStatusFilter,
              ],
            ].map(([label, options, value, setValue]) => (
              <div
                key={label}
                role="group"
                aria-label={label}
                className={styles.groups}
              >
                {options.map((item) => (
                  <button
                    type="button"
                    key={item.value}
                    aria-pressed={value === item.value}
                    onClick={() => setValue(item.value)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ))}
            <p role="status" className={styles.muted}>
              Найдено {filteredConversations.length} · Связаны {linkedCount} ·
              Непривязаны {availableCount}
            </p>
            {[
              ['Уже связаны', linkedConversations, true],
              ['Можно привязать', availableConversations, false],
            ].map(([title, items, linked]) => (
              <section key={title}>
                <h3 className="mb-2">{title}</h3>
                {items.length > 0 ? (
                  <div className={details.links}>
                    {items.map((item) => renderConversation(item, linked))}
                  </div>
                ) : (
                  <p className={styles.muted}>
                    {linked
                      ? 'Связанных диалогов пока нет.'
                      : 'Непривязанных диалогов не найдено.'}
                  </p>
                )}
              </section>
            ))}
          </>
        )}
      </div>
    )
  }

  return {
    title: 'Объединение контактов',
    confirmButtonName: 'Закрыть',
    showDecline: false,
    onConfirm: true,
    Children: ClientContactMergeModal,
  }
}

export default clientContactMergeFunc
