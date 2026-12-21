import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAtomValue } from 'jotai'
import { useQueryClient } from '@tanstack/react-query'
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
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import useRadistAccess from '@helpers/useRadistAccess'
import { accountLabel, invalidateRadist, radistKindLabel, radistRequest, supportedRadist } from '@helpers/radistWeb'
import { queryKeys } from '@helpers/queryKeys'
import { RadistAttach, RadistThreadActions } from '@components/RadistChatActions'

const PROVIDER_LABELS = {
  avito: 'Авито',
  vk: 'ВК',
  telegram: 'Телеграм',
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
              sent: ' · принято к отправке',
            }[message.status] ||
              '')}
        </small>
      </div>
    </div>
  )
}

const conversationKey = (c) => `${c.provider}:${c._id}`
const messageThreadKey = (m) => `${m.provider}:${m.conversationId}`
const messagesForThreads = (rows, threads) => {
  const keys = new Set(threads.map(conversationKey))
  return rows.filter((m) => keys.has(messageThreadKey(m)))
}
const canReplyTo = (c) => !c.archived && c.canReply !== false
const channelLabel = (c) =>
  c.provider === 'radist'
    ? c.providerLabel || radistKindLabel(c.kind)
    : PROVIDER_LABELS[c.provider] || c.providerLabel || c.provider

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
    (String(c.eventId) === String(avitoEventId) &&
      (c.provider === 'avito' || (c.provider === 'radist' && c.kind === 'avito')))
  let cancelOnClose
  const ClientMessengerModal = ({ setOnShowOnCloseConfirmDialog } = {}) => {
    const snackbar = useSnackbar()
    const modalsFunc = useAtomValue(modalsFuncAtom)
    const owner = useRadistAccess(useAtomValue(loggedUserAtom))
    const cache = useQueryClient()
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
    const [radistSources, setRadistSources] = useState([])
    const [closedHistory, setClosedHistory] = useState([])
    const [selection, setSelection] = useState(() => radistThreadId ? `radist:${radistThreadId}` : '')
    const [defaultKey, setDefaultKey] = useState('')
    const [attach, setAttach] = useState(false)
    const [starting, setStarting] = useState(false)
    const [startError, setStartError] = useState('')
    const startLock = useRef(false)
    const startAttempts = useRef(new Map())
    const localPages = useRef(null)
    const opening = useRef(null)
    const firstReadSucceeded = useRef(false)
    const [historyPending, setHistoryPending] = useState(false)
    const [loading, setLoading] = useState(true)
    const [failure, setFailure] = useState(false)
    const [paging, setPaging] = useState(false)
    const [text, setText] = useState('')
    useEffect(() => {
      setOnShowOnCloseConfirmDialog?.(!!text.trim())
    }, [setOnShowOnCloseConfirmDialog, text])
    const request = useRef(null)
    const { sending, send } = useMessageSend()
    const busy = loading || paging || sending || starting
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
    const targets = radistSources.flatMap((source) =>
      source.allowReply && source.kind !== 'avito' ? (source.targets || []).map((target) => ({
        source, target, key: `start:${source.id}:${target.key}`,
      })) : []
    )
    const selectedKey = selection || defaultKey || (targets.length ? targets[0].key : '')
    const selectedTarget = targets.find((option) => option.key === selectedKey)
    const selectedConversation = replyConversations.find(
      (c) => conversationKey(c) === selectedKey
    )
    const canReply = selectedTarget || (selectedConversation && canReplyTo(selectedConversation))
    const selectChannel = (key) => {
      setSelection(key)
      setStartError('')
    }
    const threadLabels = useMemo(() => {
      const labels = new Map()
      for (const c of replyConversations) {
        const same = replyConversations.filter(
          (other) => channelLabel(other) === channelLabel(c) && !c.itemTitle && !other.itemTitle
        )
        const index = same.length > 1 ? ` №${same.indexOf(c) + 1}` : ''
        const title = c.itemTitle ? ` · ${c.itemTitle}` : ''
        labels.set(conversationKey(c), channelLabel(c) + index + title)
      }
      return labels
    }, [replyConversations])

    const applyPayload = useCallback((data, preservePosition = false) => {
      const threads = data.conversations.filter(matchesEvent)
      const reply = threads.filter((c) => isMessenger(c.provider))
      setConversations(threads)
      const currentMessages = avitoEventId ? messagesForThreads(data.messages, threads) : data.messages
      const saved = localPages.current
      if (preservePosition) rememberPosition(true)
      setMessages(saved ? mergePages(messagesForThreads(saved.messages, threads), currentMessages) : currentMessages)
      setOlder(Object.fromEntries(Object.entries({ ...data.older, ...saved?.older }).filter(
        ([provider, cursor]) => cursor != null && isMessenger(provider) &&
          (!avitoEventId || threads.some((c) => c.provider === provider))
      )))
      setRadistSources(owner && !avitoEventId ? (data.radistSources || []).filter(supportedRadist) : [])
      const preferred = reply.find((c) => c.provider === data.defaultProvider && c._id === data.defaultConversationId)
      const ranked = preferred ? [preferred, ...reply] : reply
      const initial = (avitoEventId &&
        (ranked.find(canReplyTo) || ranked.find((c) => !c.archived))) || ranked[0]
      setDefaultKey(initial ? conversationKey(initial) : '')
      setFailure(false)
    }, [owner, rememberPosition])

    const discoverHistory = useCallback(async (data, signal) => {
      if (!signal || signal.aborted || !owner || avitoEventId || !data.radistSources?.some((source) =>
        source?.history === true && supportedRadist(source))) return
      try {
        const result = await radistRequest({ action: 'discover', clientId }, signal)
        if (signal.aborted || result.changed !== true) return
        void cache.invalidateQueries({ queryKey: queryKeys.messengerSummary })
        setHistoryPending(true)
      } catch {
        // Найденная ранее локальная переписка остаётся доступной.
      }
    }, [cache, owner])

    const load = useCallback(
      async ({ initial = false, showSuccess = false, background, preservePosition = false } = {}) => {
        const signal = opening.current
        const previous = request.current
        if (signal?.aborted || (background && previous &&
          (background === 'poll' || !previous.background))) return
        previous?.controller.abort()
        const controller = new AbortController()
        request.current = { controller, background }
        if (!background) setLoading(true)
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
          applyPayload(result.data, preservePosition)
          if (!firstReadSucceeded.current) {
            firstReadSucceeded.current = true
            if (initial) void discoverHistory(result.data, signal)
          }
          if (showSuccess) snackbar.success('Сообщения обновлены')
          return result.data
        } catch {
          if (controller.signal.aborted) return
          if (!background) setFailure(true)
          return null
        } finally {
          if (request.current?.controller === controller) request.current = null
          if (!controller.signal.aborted && !background) setLoading(false)
        }
      },
      [applyPayload, discoverHistory, snackbar]
    )
    const refresh = useCallback((options) => load({ ...options, preservePosition: true }), [load])
    useEffect(() => {
      const controller = new AbortController()
      const { signal } = controller
      opening.current = signal
      const cancel = () => {
        controller.abort()
        request.current?.controller.abort()
        request.current = null
      }
      cancelOnClose = cancel
      // Отдельная задача позволяет отменить первое чтение при повторном монтаже.
      void Promise.resolve().then(() => {
        if (!signal.aborted) return load({ initial: true })
      })
      return () => {
        cancel()
        if (cancelOnClose === cancel) cancelOnClose = undefined
      }
    }, [load])

    useEffect(() => {
      if (busy || failure || attach) return
      if (historyPending) {
        const signal = opening.current
        // Ввод и действия пользователя имеют приоритет над фоновым перечитыванием.
        void refresh({ background: 'discover' }).then((result) => {
          if (!signal?.aborted && result !== undefined) setHistoryPending(false)
        })
        return
      }
      const interval = setInterval(() => {
        if (document.visibilityState === 'visible') void refresh({ background: 'poll' })
      }, 30_000)
      return () => clearInterval(interval)
    }, [attach, busy, failure, historyPending, refresh])

    const fetchOlderPage = async (provider, before, signal) => {
      const params = new URLSearchParams({ provider, before, ...(avitoEventId ? { eventId: avitoEventId } : {}) })
      const response = await fetch(`${endpoint}?${params}`, { signal, cache: 'no-store' })
      const result = await response.json()
      if (!response.ok || !result?.success || !Array.isArray(result.data?.messages)) throw new Error()
      return result.data
    }
    const loadOlder = async () => {
      if (busy) return
      setPaging(true)
      const controller = new AbortController()
      request.current?.controller.abort()
      request.current = { controller }
      try {
        const pages = await Promise.all(
          Object.entries(older).map(async ([provider, before]) => [
            provider, await fetchOlderPage(provider, before, controller.signal),
          ])
        )
        if (controller.signal.aborted) return
        const rows = messagesForThreads(pages.flatMap(([, page]) => page.messages), conversations)
        rememberPosition()
        const cursors = Object.fromEntries(pages.map(([provider, page]) => [provider, page.older?.[provider] ?? null]))
        localPages.current = { messages: mergePages(localPages.current?.messages || [], mergePages(rows, messages)), older: { ...localPages.current?.older, ...cursors } }
        setMessages((current) => mergePages(rows, current))
        setOlder(Object.fromEntries(Object.entries(cursors).filter(([, cursor]) => cursor != null)))
      } catch {
        if (!controller.signal.aborted)
          snackbar.error(
            'Не удалось загрузить ранние сообщения. Попробуйте ещё раз.'
          )
      } finally {
        if (request.current?.controller === controller) request.current = null
        if (!controller.signal.aborted) setPaging(false)
      }
    }

    const loadExternalOlder = async () => {
      if (busy || older.radist || selectedConversation?.provider !== 'radist' || !selectedConversation.canLoadMore) return
      const id = selectedConversation._id
      const controller = new AbortController()
      request.current?.controller.abort()
      request.current = { controller }
      setPaging(true)
      let reload = false
      try {
        const result = await radistRequest({ action: 'older', id }, controller.signal)
        if (controller.signal.aborted) return
        const first = messages.find((row) => messageThreadKey(row) === conversationKey(selectedConversation))
        if (result.added && first?._id) {
          const before = `${first.sentAt == null ? 'null' : new Date(first.sentAt).getTime()}:${first._id}`
          const page = await fetchOlderPage('radist', before, controller.signal)
          if (controller.signal.aborted) return
          const rows = messagesForThreads(page.messages, conversations.filter((c) => c.provider === 'radist'))
          const cursor = page.older?.radist
          localPages.current = { messages: mergePages(localPages.current?.messages || [], mergePages(rows, messages)), older: { ...localPages.current?.older, radist: cursor ?? null } }
          rememberPosition()
          setMessages((current) => mergePages(rows, current))
          if (cursor) setOlder((current) => ({ ...current, radist: cursor }))
        } else if (result.added) reload = true
        if (result.hasMore === false) setClosedHistory((current) => [...current, id])
      } catch {
        if (!controller.signal.aborted) snackbar.error('Не удалось загрузить ранние сообщения. Попробуйте ещё раз.')
      } finally {
        if (request.current?.controller === controller) request.current = null
        if (!controller.signal.aborted) setPaging(false)
      }
      if (reload) await refresh()
    }

    const sendMessage = async () => {
      const nextText = text.trim()
      if (busy || !canReply || !nextText || failure) return
      request.current?.controller.abort()
      if (selectedTarget) {
        if (startLock.current) return
        startLock.current = true
        setStarting(true)
        setStartError('')
        const intent = JSON.stringify([selectedTarget.key, nextText])
        const attempts = startAttempts.current
        try {
          if (!attempts.has(intent)) attempts.set(intent, crypto.randomUUID())
          const result = await radistRequest({ action: 'start', source: selectedTarget.source.id,
            clientId, target: selectedTarget.target.key, text: nextText, requestId: attempts.get(intent) })
          if (!result.threadId) throw new Error()
          attempts.delete(intent)
          setText('')
          selectChannel(`radist:${result.threadId}`)
          invalidateRadist(cache, clientId)
          await refresh()
        } catch (error) {
          const reason = error.status >= 400 && error.status < 500 ? `${error.message} ` : ''
          setStartError(`${reason}Отправка не подтверждена. Проверьте переписку перед повтором.`)
        } finally {
          startLock.current = false
          setStarting(false)
        }
        return
      }
      const result = await send(url, {
        provider: selectedConversation.provider,
        conversationId: selectedConversation._id,
        text: nextText,
      })
      if (!result) return
      setText((current) => (current === text ? '' : current))
      if (avitoEventId) {
        // Ответ содержит только отправивший канал. Архив перечитывается общим GET заявки.
        if (Array.isArray(result.messages)) {
          const rows = messagesForThreads(result.messages, [selectedConversation])
          setMessages((current) => mergePages(current, rows))
        }
        await refresh()
      } else if (Array.isArray(result.conversations) && Array.isArray(result.messages))
        applyPayload(result)
      else await load()
    }

    const clientName = getPersonFullName(client, { fallback: 'Клиент' })

    if (loading && !messages.length && !conversations.length && !radistSources.length && !text) {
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
        <AppButton variant="secondary" onClick={() => load({ initial: true })} disabled={busy}>
          Повторить загрузку
        </AppButton>
      </div>
    )
    if (avitoEventId && !conversations.length)
      return (
        problem || (
          <div className={styles.muted}>
            Чат Авито для этой заявки недоступен. Проверьте подключение и привязку клиента.
          </div>
        )
      )

    return (
      <div
        className={`${styles.view} tablet:h-[70dvh] tablet:flex-none min-h-0 flex-1 overflow-y-auto`}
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
              onClick={() => refresh({ showSuccess: true })}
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
        {!avitoEventId && ((owner && radistSources.length > 0) || (!targets.length && !replyConversations.length)) && (
          <div className="flex shrink-0 flex-wrap gap-2">
            {owner && radistSources.length > 0 && <AppButton variant="ghost" size="sm" className="min-h-11" aria-expanded={attach} onClick={() => {
              if (!attach && request.current?.background) request.current.controller.abort()
              setAttach(!attach)
            }}>
              {attach ? 'Закрыть привязку' : 'Привязать чат'}
            </AppButton>}
            {!targets.length && <AppButton variant="ghost" size="sm" className="min-h-11" onClick={() => modalsFunc.client.edit(clientId, () => refresh())}>Добавить контакт</AppButton>}
          </div>
        )}
        {attach && owner && radistSources.length > 0 && (
          <RadistAttach sources={radistSources} clientId={clientId} onAttached={(id) => {
            if (id && !text.trim()) selectChannel(`radist:${id}`)
            setAttach(false)
            void refresh()
          }} />
        )}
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
          {owner && !older.radist && selectedConversation?.provider === 'radist' && selectedConversation.canLoadMore && !closedHistory.includes(selectedConversation._id) && (
            <AppButton variant="secondary" className="min-h-11 shrink-0" disabled={busy} onClick={loadExternalOlder}>
              {paging ? 'Загружаем…' : 'Загрузить ещё'}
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
                  messageThreadKey(message)
                )}
              />
            ))
          )}
        </div>

        {owner && selectedConversation?.provider === 'radist' && (
          <RadistThreadActions key={selectedConversation._id} conversation={selectedConversation} clientId={clientId} onChanged={refresh} />
        )}
        {(replyConversations.length > 0 || targets.length > 0 || text) ? (
          <div className="flex shrink-0 flex-col gap-2">
            <label className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="shrink-0 text-sm">Ответить через</span>
              <select
                className={`${details.field} flex-1 basis-44 cursor-pointer`}
                value={selectedConversation || selectedTarget ? selectedKey : 'unavailable'}
                disabled={busy}
                onChange={(event) => selectChannel(event.target.value)}
              >
                {!selectedConversation && !selectedTarget && (
                  <option value="unavailable" disabled>
                    Выбранный чат недоступен
                  </option>
                )}
                {replyConversations.map((conversation) => (
                  <option
                    key={`${conversation.provider}:${conversation._id}`}
                    value={`${conversation.provider}:${conversation._id}`}
                  >
                    {threadLabels.get(conversationKey(conversation))}{conversation.archived ? ' · архив' : ''}
                  </option>
                ))}
                {targets.map(({ key, source, target }) => (
                  <option value={key} key={key}>Начать · {accountLabel(source)} · {target.label}</option>
                ))}
              </select>
            </label>
            {selectedTarget && <p className="text-xs text-(--cabinet-muted) [overflow-wrap:anywhere]">Кому: {selectedTarget.target.label} · Аккаунт: {accountLabel(selectedTarget.source)}</p>}
            <textarea
              className={`${details.field} min-h-20 resize-y`}
              aria-label="Написать клиенту"
              value={text}
              onChange={(event) => { if (!selection && selectedKey) setSelection(selectedKey); setText(event.target.value) }}
              placeholder="Написать клиенту"
              disabled={!canReply || starting || sending}
              maxLength={4000}
            />
            {startError && <Notice role="alert" tone="warning">{startError}</Notice>}
            {selectedConversation?.archived ? (
              <Notice tone="info" className="text-xs">Это архив прямого подключения. Ответьте через действующий аккаунт или откройте мессенджер кнопкой рядом с именем клиента.
                {avitoEventId && <AppButton variant="ghost" size="sm" onClick={() => modalsFunc.client.messenger(clientId)}>Все переписки клиента</AppButton>}
              </Notice>
            ) : selectedConversation?.provider === 'radist' && !canReply ? (
              <Notice tone="warning" className="rounded text-xs">
                Только чтение. Проверьте состояние чата и разрешение отвечать у аккаунта.
              </Notice>
            ) : selectedConversation?.provider === 'telegram' && !canReply ? (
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
              {sending || starting ? 'Отправка…' : 'Отправить'}
            </AppButton>
          </div>
        ) : (!failure && <div className={styles.muted}>
          {radistSources.some((source) => source.kind === 'avito')
            ? 'В Авито нельзя написать первым. Дождитесь сообщения покупателя по объявлению.'
            : 'Нет доступного получателя. Проверьте контакты клиента, привяжите существующий чат или откройте мессенджер кнопкой рядом с именем.'}
        </div>)}
      </div>
    )
  }

  return {
    title: avitoEventId ? 'Чат Авито' : 'Диалог с клиентом',
    onClose: () => cancelOnClose?.(),
    confirmButtonName: 'Закрыть',
    contentClassName: 'flex min-h-0 flex-col overflow-hidden',
    showDecline: false,
    onConfirm: true,
    Children: ClientMessengerModal,
  }
}

export default clientMessengerFunc
