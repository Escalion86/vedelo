import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import { isMessenger } from '@helpers/messengerChannels'
import {
  messageKey,
  mergePages,
  useMessageSend,
  useMessengerStream,
} from '@helpers/useMessengerStream'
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

const MessageBubble = ({ message, label }) => {
  const audioAttachments = getAudioAttachments(message)
  const photoAttachments = getPhotoAttachments(message)
  const videoAttachments = getVideoAttachments(message)
  const fileAttachments = getFileAttachments(message)
  const isOutgoing = message.direction === 'outgoing'

  return (
    <div
      data-message={messageKey(message)}
      className={`flex shrink-0 ${isOutgoing ? 'justify-end' : 'justify-start'}`}
    >
      <div className={details.bubble} data-outgoing={isOutgoing}>
        <strong>
          {label ||
            message.providerLabel ||
            PROVIDER_LABELS[message.provider] ||
            'Чат'}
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
          {message.provider === 'radist' &&
            message.direction === 'outgoing' &&
            ({
              read: ' · прочитано',
              delivered: ' · доставлено',
              sent: ' · принято Радистом',
            }[message.status] ||
              '')}
        </small>
      </div>
    </div>
  )
}

const conversationKey = (c) => `${c.provider}:${c._id}`
const channelLabel = (c) =>
  c.provider === 'avito'
    ? 'Авито'
    : c.providerLabel || PROVIDER_LABELS[c.provider] || c.provider

const clientMessengerFunc = (
  clientId,
  { avitoEventId, radistThreadId } = {}
) => {
  const endpoint = `/api/clients/${clientId}/messenger`
  const url = avitoEventId
    ? `${endpoint}?provider=avito&eventId=${encodeURIComponent(avitoEventId)}`
    : endpoint
  const matchesEvent = (c) =>
    !avitoEventId ||
    (c.provider === 'avito' && String(c.eventId) === String(avitoEventId))
  const ClientMessengerModal = () => {
    const snackbar = useSnackbar()
    const modalsFunc = useAtomValue(modalsFuncAtom)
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
    const [older, setOlder] = useState({})
    const [selectedKey, setSelectedKey] = useState('')
    const [loading, setLoading] = useState(true)
    const [failure, setFailure] = useState(false)
    const [paging, setPaging] = useState(false)
    const [text, setText] = useState('')
    const request = useRef(null)
    const { sending, send } = useMessageSend()
    const busy = loading || paging || sending
    const { stream, rememberPosition } = useMessengerStream({
      clientId,
      conversations,
      messages,
      enabled: !loading && !failure,
    })
    const replyConversations = useMemo(
      () => conversations.filter((c) => isMessenger(c.provider)),
      [conversations]
    )
    const selectedConversation = replyConversations.find(
      (c) => conversationKey(c) === selectedKey
    )
    const canReply =
      selectedConversation && selectedConversation.canReply !== false
    const threadLabels = useMemo(() => {
      const labels = new Map()
      for (const c of replyConversations) {
        const same = replyConversations.filter(
          (other) => other.provider === c.provider
        )
        const index = same.length > 1 ? ` №${same.indexOf(c) + 1}` : ''
        const title = c.itemTitle ? ` · ${c.itemTitle}` : ''
        labels.set(conversationKey(c), channelLabel(c) + index + title)
      }
      return labels
    }, [replyConversations])

    const applyPayload = useCallback((data) => {
      const threads = data.conversations.filter(matchesEvent)
      const reply = threads.filter((c) => isMessenger(c.provider))
      const scoped = (rows) =>
        !avitoEventId
          ? rows
          : rows.filter((m) =>
              threads.some(
                (c) => c.provider === m.provider && c._id === m.conversationId
              )
            )
      setConversations(threads)
      setMessages(scoped(data.messages))
      setOlder(data.older || {})
      setSelectedKey((current) => {
        // Не перенаправляем набранный текст в другой диалог, если исчезла привязка.
        if (current)
          return reply.some((c) => conversationKey(c) === current)
            ? current
            : 'unavailable'
        if (radistThreadId) {
          const target = reply.find(
            (c) => c.provider === 'radist' && c._id === radistThreadId
          )
          return target ? conversationKey(target) : 'unavailable'
        }
        const initial =
          reply.find(
            (c) =>
              c.provider === data.defaultProvider &&
              c._id === data.defaultConversationId
          ) || reply[0]
        return initial ? conversationKey(initial) : ''
      })
      setFailure(false)
    }, [])

    const load = useCallback(
      async ({ showSuccess = false } = {}) => {
        request.current?.abort()
        const controller = new AbortController()
        request.current = controller
        setLoading(true)
        try {
          const response = await fetch(url, {
            signal: controller.signal,
            cache: 'no-store',
          })
          const result = await response.json()
          if (controller.signal.aborted) return
          if (
            !response.ok ||
            !result?.success ||
            !Array.isArray(result.data?.messages) ||
            !Array.isArray(result.data?.conversations)
          )
            throw new Error()
          applyPayload(result.data)
          if (showSuccess) snackbar.success('Сообщения обновлены')
        } catch {
          if (!controller.signal.aborted) setFailure(true)
        } finally {
          if (!controller.signal.aborted) setLoading(false)
        }
      },
      [applyPayload, snackbar]
    )
    useEffect(() => {
      const controller = new AbortController()
      // Отдельная задача позволяет отменить первое чтение при повторном монтаже.
      void Promise.resolve().then(() => {
        if (!controller.signal.aborted) return load()
      })
      return () => {
        controller.abort()
        request.current?.abort()
      }
    }, [load])

    const loadOlder = async () => {
      if (busy) return
      setPaging(true)
      const controller = new AbortController()
      request.current = controller
      try {
        const pages = await Promise.all(
          Object.entries(older)
            .filter(
              ([provider]) =>
                isMessenger(provider) && (!avitoEventId || provider === 'avito')
            )
            .map(async ([provider, before]) => {
              const params = new URLSearchParams({
                provider,
                before,
                ...(avitoEventId ? { eventId: avitoEventId } : {}),
              })
              const response = await fetch(`${endpoint}?${params}`, {
                signal: controller.signal,
                cache: 'no-store',
              })
              const result = await response.json()
              if (
                !response.ok ||
                !result?.success ||
                !Array.isArray(result.data?.messages)
              )
                throw new Error()
              return result.data
            })
        )
        if (controller.signal.aborted) return
        const rows = pages
          .flatMap((page) => page.messages)
          .filter((m) =>
            conversations.some(
              (c) => c.provider === m.provider && c._id === m.conversationId
            )
          )
        rememberPosition()
        setMessages((current) => mergePages(rows, current))
        setOlder(Object.assign({}, ...pages.map((page) => page.older)))
      } catch {
        if (!controller.signal.aborted)
          snackbar.error(
            'Не удалось загрузить ранние сообщения. Попробуйте ещё раз.'
          )
      } finally {
        if (!controller.signal.aborted) setPaging(false)
      }
    }

    const sendMessage = async () => {
      const nextText = text.trim()
      if (busy || !canReply || !nextText || failure) return
      const result = await send(url, {
        provider: selectedConversation.provider,
        conversationId: selectedConversation._id,
        text: nextText,
      })
      if (!result) return
      setText((current) => (current === text ? '' : current))
      if (Array.isArray(result.conversations) && Array.isArray(result.messages))
        applyPayload(result)
      else await load()
    }

    const clientName = getPersonFullName(client, { fallback: 'Клиент' })

    if (loading && messages.length === 0) {
      return (
        <p role="status" className={styles.muted}>
          Загружаем переписку…
        </p>
      )
    }

    const problem = failure && (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2"
      >
        Не удалось загрузить переписку.
        <AppButton variant="secondary" onClick={() => load()} disabled={busy}>
          Повторить загрузку
        </AppButton>
      </div>
    )
    if (!conversations.length)
      return (
        problem || (
          <div className={styles.muted}>
            {avitoEventId
              ? 'Чат Авито для этой заявки недоступен. Проверьте подключение и привязку клиента.'
              : 'Переписок с клиентом пока нет.'}
          </div>
        )
      )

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
                {avitoEventId
                  ? 'Чат Авито по заявке'
                  : `Диалогов · ${conversations.length}`}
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
              disabled={busy}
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

        {problem}
        <div
          ref={stream}
          className={details.stream}
          role="log"
          aria-label="Переписка"
          tabIndex={0}
        >
          {Object.keys(older).length > 0 && (
            <AppButton
              variant="secondary"
              className="min-h-11 shrink-0"
              disabled={busy}
              onClick={loadOlder}
            >
              {paging ? 'Загружаем…' : 'Показать более ранние сообщения'}
            </AppButton>
          )}
          {messages.length === 0 ? (
            <div className={styles.muted}>Сообщений пока нет.</div>
          ) : (
            messages.map((message) => (
              <MessageBubble
                key={`${message.provider}-${message._id}`}
                message={message}
                label={threadLabels.get(
                  `${message.provider}:${message.conversationId}`
                )}
              />
            ))
          )}
        </div>

        {replyConversations.length > 0 ? (
          <div className="flex flex-col gap-2">
            <label className={details.search}>
              <span className="shrink-0 text-sm">Ответить через</span>
              <select
                className={`${details.field} cursor-pointer`}
                value={selectedKey}
                disabled={sending || loading}
                onChange={(event) => setSelectedKey(event.target.value)}
              >
                {!selectedConversation && (
                  <option value="unavailable" disabled>
                    Выберите чат
                  </option>
                )}
                {replyConversations.map((conversation) => (
                  <option
                    key={`${conversation.provider}:${conversation._id}`}
                    value={`${conversation.provider}:${conversation._id}`}
                  >
                    {threadLabels.get(conversationKey(conversation))}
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
            {selectedConversation?.provider === 'radist' && !canReply ? (
              <Notice tone="warning" className="rounded text-xs">
                Только чтение. Чтобы отвечать, включите ответы для этого чата в
                настройках Радиста.
              </Notice>
            ) : null}
            {selectedConversation?.provider === 'telegram' && !canReply ? (
              <Notice tone="warning" className="rounded text-xs">
                24-часовое окно ответа Telegram истекло. Клиенту нужно сначала
                написать вам снова.
              </Notice>
            ) : null}
            <AppButton
              className="tablet:self-end flex min-h-11 items-center justify-center gap-2"
              onClick={sendMessage}
              disabled={busy || failure || !canReply || !text.trim()}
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
    title: avitoEventId ? 'Чат Авито' : 'Диалог с клиентом',
    confirmButtonName: 'Закрыть',
    contentClassName: 'flex min-h-0 flex-col overflow-hidden',
    showDecline: false,
    onConfirm: true,
    Children: ClientMessengerModal,
  }
}

export default clientMessengerFunc
