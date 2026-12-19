import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import CabinetIcon from '@components/CabinetIcon'
import AppButton from '@components/AppButton'
import styles from './RecordDetails.module.css'
import details from './ContactDetails.module.css'
import formatDateTime from '@helpers/formatDateTime'
import getPersonFullName from '@helpers/getPersonFullName'
import useSnackbar from '@helpers/useSnackbar'
import { useClientQuery, useClientsQuery } from '@helpers/useClientsQuery'
import NovofonCallButton from '@components/NovofonCallButton'
import ContactsIconsButtons from '@components/ContactsIconsButtons'
import AudioPlayer from '@components/AudioPlayer'
import Notice from '@components/Notice'
import { queryKeys } from '@helpers/queryKeys'
import { clearMessengerUnreadForClient } from '@helpers/messengerUnreadSummary'
import { modalsFuncAtom } from '@state/atoms'

const PROVIDER_LABELS = {
  avito: 'Avito',
  vk: 'VK',
  telegram: 'Telegram',
  novofon: 'Novofon',
}

const getAudioAttachments = (message) => {
  const attachments = Array.isArray(message?.attachments)
    ? message.attachments
    : []
  return attachments.filter((attachment) => attachment?.audioUrl)
}

const getPhotoAttachments = (message) => {
  const attachments = Array.isArray(message?.attachments)
    ? message.attachments
    : []
  return attachments.filter((attachment) => attachment?.photoUrl)
}

const getVideoAttachments = (message) => {
  const attachments = Array.isArray(message?.attachments)
    ? message.attachments
    : []
  return attachments.filter((attachment) => attachment?.videoUrl)
}

const getFileAttachments = (message) => {
  const attachments = Array.isArray(message?.attachments)
    ? message.attachments
    : []
  return attachments.filter((attachment) => attachment?.fileUrl)
}

const formatFileSize = (size) => {
  const bytes = Number(size)
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`
}

const MessageBubble = ({ message }) => {
  const audioAttachments = getAudioAttachments(message)
  const photoAttachments = getPhotoAttachments(message)
  const videoAttachments = getVideoAttachments(message)
  const fileAttachments = getFileAttachments(message)
  const isOutgoing = message.direction === 'outgoing'

  return (
    <div className={`flex ${isOutgoing ? 'justify-end' : 'justify-start'}`}>
      <div className={details.bubble} data-outgoing={isOutgoing}>
        <strong>
          {message.providerLabel || PROVIDER_LABELS[message.provider] || 'Чат'}
          {' · '}
          {isOutgoing ? 'Вы' : 'Клиент'}
        </strong>
        <div className="break-words whitespace-pre-wrap">{message.text}</div>
        {photoAttachments.length > 0 ? (
          <div className="mt-2 grid grid-cols-1 gap-2">
            {photoAttachments.map((attachment, index) => (
              <a
                key={`${message._id}-photo-${index}`}
                href={attachment.photoUrl}
                target="_blank"
                rel="noreferrer"
                className="overflow-hidden"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={attachment.photoUrl}
                  alt={attachment.title || 'Фото'}
                  className="max-h-72 w-full max-w-80 object-contain"
                  loading="lazy"
                />
              </a>
            ))}
          </div>
        ) : null}
        {videoAttachments.length > 0 ? (
          <div className="mt-2 flex flex-col gap-2">
            {videoAttachments.map((attachment, index) =>
              attachment.videoUrl.includes('.mp4') ? (
                <video
                  key={`${message._id}-video-${index}`}
                  className="max-h-72 w-full max-w-80 rounded bg-black"
                  controls
                  preload="metadata"
                  src={attachment.videoUrl}
                >
                  Ваш браузер не поддерживает видео.
                </video>
              ) : (
                <a
                  key={`${message._id}-video-${index}`}
                  href={attachment.videoUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Открыть видео
                </a>
              )
            )}
          </div>
        ) : null}
        {audioAttachments.length > 0 ? (
          <div className="mt-2 flex flex-col gap-2">
            {audioAttachments.map((attachment, index) => (
              <AudioPlayer
                key={`${message._id}-audio-${index}`}
                src={attachment.audioUrl}
                title={attachment.title || 'Голосовая запись'}
                compact
              />
            ))}
          </div>
        ) : null}
        {fileAttachments.length > 0 ? (
          <div className="mt-2 flex flex-col gap-2">
            {fileAttachments.map((attachment, index) => (
              <a
                key={`${message._id}-file-${index}`}
                href={attachment.fileUrl}
                target="_blank"
                rel="noreferrer"
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold">
                    {attachment.fileName || 'Файл'}
                  </span>
                  <span className="block opacity-70">
                    {[attachment.fileExt, formatFileSize(attachment.fileSize)]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span className="shrink-0 font-semibold">Скачать</span>
              </a>
            ))}
          </div>
        ) : null}
        <small data-failed={message.status === 'failed'}>
          {formatDateTime(message.sentAt || message.createdAt)}
          {message.status === 'failed' ? ' · ошибка отправки' : ''}
        </small>
      </div>
    </div>
  )
}

const clientMessengerFunc = (clientId) => {
  const ClientMessengerModal = () => {
    const snackbar = useSnackbar()
    const queryClient = useQueryClient()
    const modalsFunc = useAtomValue(modalsFuncAtom)
    const bottomRef = useRef(null)
    const { data: clients = [] } = useClientsQuery()
    const initialClient = useMemo(
      () => clients.find((item) => item._id === clientId) ?? null,
      [clients]
    )
    const { data: client = initialClient } = useClientQuery(
      clientId,
      initialClient
    )
    const [conversations, setConversations] = useState([])
    const [messages, setMessages] = useState([])
    const [selectedKey, setSelectedKey] = useState('')
    const [loading, setLoading] = useState(false)
    const [sending, setSending] = useState(false)
    const [text, setText] = useState('')

    const selectedConversation = useMemo(
      () =>
        conversations.find(
          (item) => `${item.provider}:${item._id}` === selectedKey
        ) ?? null,
      [conversations, selectedKey]
    )
    const replyConversations = useMemo(
      () =>
        conversations.filter((conversation) =>
          ['avito', 'vk', 'telegram'].includes(conversation.provider)
        ),
      [conversations]
    )
    const canReply = Boolean(
      selectedConversation &&
      ['avito', 'vk', 'telegram'].includes(selectedConversation.provider) &&
      selectedConversation.canReply !== false
    )

    const applyPayload = useCallback((payload) => {
      const nextConversations = Array.isArray(payload?.conversations)
        ? payload.conversations
        : []
      const nextMessages = Array.isArray(payload?.messages)
        ? payload.messages
        : []
      setConversations(nextConversations)
      setMessages(nextMessages)
      setSelectedKey((current) => {
        if (
          current &&
          nextConversations.some(
            (item) => `${item.provider}:${item._id}` === current
          )
        ) {
          return current
        }
        if (payload?.defaultProvider && payload?.defaultConversationId) {
          return `${payload.defaultProvider}:${payload.defaultConversationId}`
        }
        const first = nextConversations[0]
        return first ? `${first.provider}:${first._id}` : ''
      })
    }, [])

    const load = useCallback(
      async ({ showSuccess = false } = {}) => {
        if (!clientId) return
        setLoading(true)
        try {
          const response = await fetch(`/api/clients/${clientId}/messenger`, {
            method: 'PATCH',
          })
          const result = await response.json().catch(() => ({}))
          if (!response.ok || result?.success === false) {
            snackbar.error(
              result?.error?.message || 'Не удалось загрузить переписку'
            )
            return
          }
          applyPayload(result?.data)
          queryClient.setQueryData(queryKeys.messengerSummary, (current) =>
            clearMessengerUnreadForClient(current, clientId)
          )
          if (showSuccess) snackbar.success('Сообщения обновлены')
        } catch (error) {
          snackbar.error('Не удалось загрузить переписку')
        } finally {
          setLoading(false)
        }
      },
      [applyPayload, queryClient, snackbar]
    )

    useEffect(() => {
      // Первичная загрузка переписки выставляет loading до ответа сервера.
      load()
    }, [load])

    useEffect(() => {
      if (!clientId) return undefined
      const postToServiceWorker = (type) => {
        if (typeof navigator === 'undefined') return
        const controller = navigator.serviceWorker?.controller
        if (!controller) return
        controller.postMessage({
          type,
          conversationKey: String(clientId),
        })
      }
      postToServiceWorker('messenger:active')
      const intervalId = setInterval(
        () => postToServiceWorker('messenger:active'),
        15000
      )
      return () => {
        clearInterval(intervalId)
        postToServiceWorker('messenger:inactive')
      }
    }, [])

    useEffect(() => {
      bottomRef.current?.scrollIntoView({ block: 'end' })
    }, [loading, messages.length])

    if (
      !selectedConversation ||
      !['avito', 'vk', 'telegram'].includes(selectedConversation.provider)
    ) {
      const firstReplyConversation = replyConversations[0]
      if (firstReplyConversation)
        setSelectedKey(
          `${firstReplyConversation.provider}:${firstReplyConversation._id}`
        )
    }

    const sendMessage = async () => {
      const nextText = text.trim()
      if (!canReply || !nextText) return
      setSending(true)
      try {
        const response = await fetch(`/api/clients/${clientId}/messenger`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: selectedConversation.provider,
            conversationId: selectedConversation._id,
            text: nextText,
          }),
        })
        const result = await response.json().catch(() => ({}))
        if (!response.ok || result?.success === false) {
          snackbar.error(
            result?.error?.message || 'Не удалось отправить сообщение'
          )
          return
        }
        applyPayload(result?.data)
        setText('')
      } catch (error) {
        snackbar.error('Не удалось отправить сообщение')
      } finally {
        setSending(false)
      }
    }

    const clientName = getPersonFullName(client, { fallback: 'Клиент' })

    if (loading && messages.length === 0) {
      return (
        <p role="status" className={styles.muted}>
          Загружаем переписку…
        </p>
      )
    }

    if (conversations.length === 0) {
      return <div className={styles.muted}>Переписок с клиентом пока нет.</div>
    }

    return (
      <div
        className={`${styles.view} tablet:h-[70dvh] tablet:flex-none min-h-0 flex-1`}
      >
        <div className={details.heading}>
          <button
            type="button"
            className={styles.identityLine}
            onClick={() => modalsFunc.client.view(clientId)}
            title="Открыть карточку клиента"
            aria-label={`Открыть карточку клиента ${clientName}`}
          >
            <span>
              <strong>{clientName}</strong>
              <small className={styles.muted}>
                Каналов · {conversations.length}
              </small>
            </span>
            <CabinetIcon name="next" size={16} />
          </button>
          <div className={details.tools}>
            <ContactsIconsButtons
              user={client}
              compactButtons
              cabinetIcons
              className={styles.contactButtons}
            />
            <NovofonCallButton
              client={client}
              className="contact-quick-button"
              size="sm"
            />
            <button
              type="button"
              aria-label="Обновить сообщения"
              onClick={() => load({ showSuccess: true })}
              disabled={loading}
              title="Обновить сообщения"
            >
              <CabinetIcon
                name="sync"
                size={17}
                className={loading ? 'animate-spin' : ''}
              />
            </button>
          </div>
        </div>

        <div className={details.stream} role="log" aria-label="Переписка">
          {messages.length === 0 ? (
            <div className={styles.muted}>Сообщений пока нет.</div>
          ) : (
            messages.map((message) => (
              <MessageBubble
                key={`${message.provider}-${message._id}`}
                message={message}
              />
            ))
          )}
          <div ref={bottomRef} />
        </div>

        {replyConversations.length > 0 ? (
          <div className="flex flex-col gap-2">
            <label className={details.search}>
              <span className="shrink-0 text-sm">Ответить через</span>
              <select
                className={`${details.field} cursor-pointer`}
                value={selectedKey}
                onChange={(event) => setSelectedKey(event.target.value)}
              >
                {replyConversations.map((conversation) => (
                  <option
                    key={`${conversation.provider}:${conversation._id}`}
                    value={`${conversation.provider}:${conversation._id}`}
                  >
                    {PROVIDER_LABELS[conversation.provider] ||
                      conversation.provider}
                  </option>
                ))}
              </select>
            </label>
            <textarea
              className={`${details.field} min-h-20 resize-y`}
              aria-label="Написать клиенту"
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="Написать клиенту"
              disabled={!canReply}
              maxLength={4000}
            />
            {selectedConversation?.provider === 'telegram' && !canReply ? (
              <Notice tone="warning" className="rounded text-xs">
                24-часовое окно ответа Telegram истекло. Клиенту нужно сначала
                написать вам снова.
              </Notice>
            ) : null}
            <AppButton
              className="tablet:self-end flex min-h-11 items-center justify-center gap-2"
              onClick={sendMessage}
              disabled={sending || !canReply || !text.trim()}
            >
              <CabinetIcon name="send" size={17} />
              {sending ? 'Отправка…' : 'Отправить'}
            </AppButton>
          </div>
        ) : null}
      </div>
    )
  }

  return {
    title: 'Диалог с клиентом',
    confirmButtonName: 'Закрыть',
    contentClassName: 'flex min-h-0 flex-col overflow-hidden',
    showDecline: false,
    onConfirm: true,
    Children: ClientMessengerModal,
  }
}

export default clientMessengerFunc
