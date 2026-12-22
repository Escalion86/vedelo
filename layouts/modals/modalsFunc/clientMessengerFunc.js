import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useAtomValue } from 'jotai'
import { useQueryClient } from '@tanstack/react-query'
import CabinetIcon from '@components/CabinetIcon'
import AppButton from '@components/AppButton'
import ClientMessengerChannelSelect from './ClientMessengerChannelSelect'
import styles from './RecordDetails.module.css'
import details from './ContactDetails.module.css'
import {
  canReplyTo,
  channelOptions,
  conversationKey,
  isAvitoConversation,
  messageThreadKey,
  messagesForThreads,
} from './clientMessengerChannels'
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
import { accountLabel, invalidateRadist, radistRequest, supportedRadist } from '@helpers/radistWeb'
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

const emptyHistory = { conversations: [], messages: [], older: {} }
const available = (row, owner) => row.provider !== 'radist' || owner
const isThreadFromStartSource = (thread, { kind, payload }) =>
  thread?.provider === 'radist' && thread.kind === kind && String(thread.source) === String(payload.source)
const historySnapshot = (data, threads, saved) => {
  const rows = messagesForThreads(data.messages, threads)
  return {
    conversations: threads,
    messages: saved ? mergePages(messagesForThreads(saved.messages, threads), rows) : rows,
    older: { ...data.older, ...saved?.older },
  }
}

const clientMessengerFunc = (
  clientId,
  { avitoEventId, radistThreadId } = {}
) => {
  const endpoint = `/api/clients/${clientId}/messenger`
  const eventUrl = (id) => `${endpoint}?provider=avito&eventId=${encodeURIComponent(id)}`
  const matchesEvent = (c) =>
    isAvitoConversation(c) && String(c.eventId) === String(avitoEventId)
  const readPayload = async (url, signal) => {
    const response = await fetch(url, { signal, cache: 'no-store' })
    const result = await response.json()
    if (!response.ok || !result?.success || !Array.isArray(result.data?.messages) ||
      !Array.isArray(result.data?.conversations)) throw new Error()
    return result.data
  }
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
    const [history, setHistory] = useState({ all: emptyHistory, event: emptyHistory })
    const [sources, setSources] = useState([])
    const [closedHistory, setClosedHistory] = useState([])
    const [selection, setSelection] = useState(() => radistThreadId && !avitoEventId ? { key: `radist:${radistThreadId}` } : null)
    const [defaultKey, setDefaultKey] = useState(null)
    const [attach, setAttach] = useState(false)
    const [starting, setStarting] = useState(false)
    const [startError, setStartError] = useState('')
    const startLock = useRef(false)
    const [startAttempts, setStartAttempts] = useState([])
    const localPages = useRef({})
    const windowLifetime = useRef(null)
    const reading = useRef(null)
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
    const radistSources = owner ? sources : []
    const conversations = useMemo(() => {
      const byKey = new Map(history.all.conversations.map((c) => [conversationKey(c), c]))
      for (const c of history.event.conversations) byKey.set(conversationKey(c), c)
      return [...byKey.values()].filter((c) => available(c, owner))
    }, [history, owner])
    const replyConversations = useMemo(() => conversations.filter((c) => isMessenger(c.provider)), [conversations])
    const options = channelOptions(replyConversations, radistSources)
    const starters = options.filter((option) => option.source)
    const selectedKey = selection?.key ?? (defaultKey || (!avitoEventId && starters.length === 1 ? starters[0].key : ''))
    const hasEventThread = history.event.conversations.some((c) => conversationKey(c) === selectedKey)
    const selected = options.find((option) => option.key === selectedKey &&
      (!avitoEventId || selection || hasEventThread) &&
      (selection?.eventId === undefined || option.conversation?.eventId === selection.eventId) &&
      (!selection?.requiresEventHistory || hasEventThread))
    const selectedConversation = selected?.conversation
    const targetKey = selection ? selection.targetKey : selected?.targets?.length === 1 ? selected.targets[0].key : ''
    const selectedTarget = selected?.targets?.find((target) => target.key === targetKey)
    const nextText = text.trim()
    const channelAttempts = startAttempts.filter((attempt) =>
      (selectedKey === attempt.key && targetKey === attempt.payload.target) ||
      isThreadFromStartSource(selectedConversation, attempt))
    const matchingAttempts = channelAttempts.filter((attempt) => attempt.payload.text === nextText)
    const startAttempt = matchingAttempts.length === 1 ? matchingAttempts[0] : null
    // Ветка не раскрывает адрес получателя. Не подменяем исходный start ответом
    // и узнаём точную ветку только из подтверждения сервера по прежнему requestId.
    const checkingStart = !selectedTarget && matchingAttempts.length > 0
    const retrySource = checkingStart && startAttempt && radistSources.find((source) =>
      source.allowReply && source.kind === startAttempt.kind && String(source.id) === String(startAttempt.payload.source))
    const retryTarget = retrySource && !replyConversations.some((thread) =>
      isThreadFromStartSource(thread, startAttempt) && !canReplyTo(thread)) &&
      retrySource.targets?.find((target) => target.key === startAttempt.payload.target)
    const canReply = Boolean(selectedTarget || (selectedConversation && canReplyTo(selectedConversation)))
    const canSend = checkingStart ? Boolean(retryTarget) : canReply
    const canEditDraft = canReply || (!selected && channelAttempts.length > 0)
    const scope = hasEventThread && selectedConversation ? 'event' : 'all'
    const currentHistory = history[scope]
    const visibleKey = avitoEventId ? selected?.key ?? '' : null
    const includeArchive = scope === 'event' && !selectedConversation?.archived
    const visibleConversations = useMemo(() => currentHistory.conversations.filter((c) => available(c, owner) &&
      (visibleKey === null || conversationKey(c) === visibleKey || (includeArchive && c.archived))),
    [currentHistory.conversations, includeArchive, owner, visibleKey])
    const messages = useMemo(() => messagesForThreads(currentHistory.messages, visibleConversations), [currentHistory.messages, visibleConversations])
    const readableConversations = useMemo(() => visibleConversations.filter((c) => !c.archived), [visibleConversations])
    const older = Object.fromEntries(Object.entries(currentHistory.older).filter(
      ([provider, cursor]) => cursor != null && isMessenger(provider) && visibleConversations.some((c) => c.provider === provider)
    ))
    const { stream, rememberPosition } = useMessengerStream({
      clientId,
      conversations: readableConversations,
      messages,
      enabled: !loading && !failure,
    })
    const pinChannel = (option, targetKey) => ({
      key: option.key,
      targetKey,
      ...(avitoEventId && option.conversation && isAvitoConversation(option.conversation) ? {
        eventId: option.conversation.eventId,
        requiresEventHistory: history.event.conversations.some((c) => conversationKey(c) === option.key),
      } : {}),
    })
    const selectChannel = (key) => {
      const option = options.find((option) => option.key === key)
      setSelection(option ? pinChannel(option, option.targets?.length === 1 ? option.targets[0].key : '') : { key })
      setStartError('')
    }
    const threadLabels = new Map(options.filter((option) => option.conversation).map(({ key, label }) => [key, label]))

    const applyPayload = useCallback((data, event, preservePosition = false) => {
      const allThreads = data.conversations.filter((c) => available(c, owner))
      const eventThreads = event?.conversations.filter((c) => available(c, owner) && matchesEvent(c)) || []
      if (preservePosition) rememberPosition(true)
      setHistory({
        all: historySnapshot(data, allThreads, localPages.current.all),
        event: event ? historySnapshot(event, eventThreads, localPages.current.event) : emptyHistory,
      })
      setSources(owner ? (data.radistSources || []).filter(supportedRadist) : [])
      const threads = event ? eventThreads : allThreads.filter((c) => isMessenger(c.provider))
      const preferred = threads.find((c) => c.provider === (event || data).defaultProvider && c._id === (event || data).defaultConversationId)
      const ranked = preferred ? [preferred, ...threads] : threads
      const initial = (event && (ranked.find(canReplyTo) || ranked.find((c) => !c.archived))) || ranked[0]
      const key = initial ? conversationKey(initial) : ''
      // Фоновое чтение не выбирает другой чат заявки вместо открытого.
      setDefaultKey((current) => event ? (current ?? key) : key)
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
        const signal = reading.current?.signal
        const previous = request.current
        if (windowLifetime.current?.aborted || signal?.aborted || (background && previous &&
          (background === 'poll' || !previous.background))) return
        previous?.controller.abort()
        const controller = new AbortController()
        request.current = { controller, background }
        if (!background) setLoading(true)
        try {
          // У заявки отдельная страница Авито: общий курсор может уже
          // указывать на сообщения из совсем других объявлений.
          const [data, event] = await Promise.all([
            readPayload(endpoint, controller.signal),
            avitoEventId ? readPayload(eventUrl(avitoEventId), controller.signal) : null,
          ])
          if (controller.signal.aborted) return
          applyPayload(data, event, preservePosition)
          if (!firstReadSucceeded.current) {
            firstReadSucceeded.current = true
            if (initial) void discoverHistory(data, signal)
          }
          if (showSuccess) snackbar.success('Сообщения обновлены')
          return data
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
    useLayoutEffect(() => {
      const controller = new AbortController()
      windowLifetime.current = controller.signal
      const cancel = () => {
        controller.abort()
        reading.current?.cancel()
      }
      cancelOnClose = cancel
      return () => {
        cancel()
        if (cancelOnClose === cancel) cancelOnClose = undefined
      }
    }, [])

    // Смена доступа отменяет чтение, но не закрывает окно с черновиком.
    useLayoutEffect(() => {
      const controller = new AbortController()
      const { signal } = controller
      const cancel = () => {
        controller.abort()
        request.current?.controller.abort()
        request.current = null
      }
      reading.current = { signal, cancel }
      // Отдельная задача позволяет отменить первое чтение при повторном монтаже.
      void Promise.resolve().then(() => {
        if (signal.aborted || windowLifetime.current?.aborted) return
        setPaging(false)
        return load({ initial: true })
      })
      return cancel
    }, [load])

    useEffect(() => {
      if (busy || failure || attach) return
      if (historyPending) {
        const signal = reading.current?.signal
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
      const params = new URLSearchParams({ provider, before, ...(scope === 'event' ? { eventId: avitoEventId } : {}) })
      const response = await fetch(`${endpoint}?${params}`, { signal, cache: 'no-store' })
      const result = await response.json()
      if (!response.ok || !result?.success || !Array.isArray(result.data?.messages)) throw new Error()
      return result.data
    }
    const savePages = (pages) => {
      const rows = messagesForThreads(pages.flatMap(([, page]) => page.messages), currentHistory.conversations)
      const cursors = Object.fromEntries(pages.map(([provider, page]) => [provider, page.older?.[provider] ?? null]))
      const next = { ...currentHistory, messages: mergePages(currentHistory.messages, rows), older: { ...currentHistory.older, ...cursors } }
      localPages.current[scope] = { messages: next.messages, older: { ...localPages.current[scope]?.older, ...cursors } }
      rememberPosition()
      setHistory((state) => ({ ...state, [scope]: next }))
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
        savePages(pages)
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
      if (busy || !owner || older.radist || selectedConversation?.provider !== 'radist' || !selectedConversation.canLoadMore) return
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
          savePages([['radist', page]])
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
      if (busy || !canSend || !nextText || failure) return
      const lifetime = windowLifetime.current
      const signal = reading.current?.signal
      if (lifetime?.aborted || signal?.aborted) return
      const clearConfirmedDraft = () => setText((current) => (current === text ? '' : current))
      request.current?.controller.abort()
      if (selectedTarget || retryTarget) {
        if (!owner || startLock.current) return
        startLock.current = true
        setStarting(true)
        setStartError('')
        try {
          const attempt = startAttempt || {
            key: selected.key,
            kind: selected.source.kind,
            payload: { action: 'start', source: selected.source.id, clientId, target: selectedTarget.key,
              text: nextText, requestId: crypto.randomUUID() },
          }
          if (!startAttempt) setStartAttempts((current) => [...current, attempt])
          const result = await radistRequest(attempt.payload)
          if (!result.threadId) throw new Error()
          if (lifetime?.aborted) return
          setStartAttempts((current) => current.filter((entry) => entry !== attempt))
          clearConfirmedDraft()
          if (signal?.aborted) return
          invalidateRadist(cache, clientId)
          selectChannel(`radist:${result.threadId}`)
          await refresh()
        } catch (error) {
          if (!lifetime?.aborted && !signal?.aborted) {
            const reason = error.status >= 400 && error.status < 500 ? `${error.message} ` : ''
            setStartError(`${reason}Отправка не подтверждена. Проверьте переписку перед повтором.`)
          }
        } finally {
          startLock.current = false
          if (!lifetime?.aborted) setStarting(false)
        }
        return
      }
      const replyEventId = avitoEventId && isAvitoConversation(selectedConversation) && selectedConversation.eventId
      const result = await send(replyEventId ? eventUrl(replyEventId) : endpoint, {
        provider: selectedConversation.provider,
        conversationId: selectedConversation._id,
        text: nextText,
      })
      if (!result || lifetime?.aborted) return
      clearConfirmedDraft()
      if (signal?.aborted) return
      if (avitoEventId) {
        // Ответ содержит только отправивший канал. Архив перечитывается общим GET заявки.
        if (Array.isArray(result.messages)) {
          const rows = messagesForThreads(result.messages, [selectedConversation])
          setHistory((state) => ({
            ...state, [scope]: { ...state[scope], messages: mergePages(state[scope].messages, rows) },
          }))
        }
        await refresh()
      } else if (Array.isArray(result.conversations) && Array.isArray(result.messages))
        applyPayload(result, null)
      else await load()
    }

    const clientName = getPersonFullName(client, { fallback: 'Клиент' })

    if (loading && defaultKey === null) {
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
        {!failure && avitoEventId && !selectedKey && (
          <Notice tone="info" className="text-xs">
            Чат Авито для этой заявки недоступен.{options.length ? ' Выберите другой канал связи.' : ' Проверьте подключение и привязку клиента.'}
          </Notice>
        )}
        {!avitoEventId && ((owner && radistSources.length > 0) || !options.length) && (
          <div className="flex shrink-0 flex-wrap gap-2">
            {owner && radistSources.length > 0 && <AppButton variant="ghost" size="sm" className="min-h-11" aria-expanded={attach} onClick={() => {
              if (!attach && request.current?.background) request.current.controller.abort()
              setAttach(!attach)
            }}>
              {attach ? 'Закрыть привязку' : 'Привязать чат'}
            </AppButton>}
            {!starters.length && <AppButton variant="ghost" size="sm" className="min-h-11" onClick={() => modalsFunc.client.edit(clientId, () => refresh())}>Добавить контакт</AppButton>}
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
        {(options.length > 0 || selectedKey || text) ? (
          <div className="flex shrink-0 flex-col gap-2">
            <ClientMessengerChannelSelect
              options={options}
              selected={selected}
              placeholder={checkingStart ? 'Первое сообщение не подтверждено' : selectedKey ? 'Выбранный канал недоступен' : 'Выберите канал'}
              disabled={busy}
              onChange={selectChannel}
            />
            {selected?.targets && (selected.targets.length > 1 || !selectedTarget) && (
              <label className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                Получатель
                <select
                  className={`${details.field} flex-1 basis-44 cursor-pointer`}
                  value={selectedTarget?.key || ''}
                  disabled={busy}
                  onChange={(event) => {
                    setSelection(pinChannel(selected, event.target.value))
                    setStartError('')
                  }}
                >
                  <option value="" disabled>{targetKey && !selectedTarget ? 'Адрес недоступен. Выберите другой' : 'Выберите адрес получателя'}</option>
                  {selected.targets.map((target) => <option key={target.key} value={target.key}>{target.label}</option>)}
                </select>
              </label>
            )}
            {(selectedTarget || retryTarget) && <p className="text-xs text-(--cabinet-muted) [overflow-wrap:anywhere]">Кому: {(selectedTarget || retryTarget).label} · Аккаунт: {accountLabel(selectedTarget ? selected.source : retrySource)}</p>}
            <textarea
              className={`${details.field} min-h-20 resize-y`}
              aria-label="Написать клиенту"
              value={text}
              onChange={(event) => {
                if (!selection && selected) setSelection(pinChannel(selected, selectedTarget?.key))
                setText(event.target.value)
              }}
              placeholder="Написать клиенту"
              disabled={!canEditDraft || starting || sending}
              maxLength={4000}
            />
            {startError ? <Notice role="alert" tone="warning">{startError}</Notice> : checkingStart && !retryTarget && (
              <Notice tone="warning">Проверка первой отправки недоступна. Проверьте аккаунт и исходного получателя.</Notice>
            )}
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
              disabled={busy || failure || !canSend || !nextText}
            >
              <CabinetIcon name="send" size={17} />
              {sending || starting ? 'Отправка…' : checkingStart ? 'Проверить отправку' : 'Отправить'}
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
    title: 'Диалог с клиентом',
    onClose: () => cancelOnClose?.(),
    declineButtonName: 'Закрыть',
    contentClassName: 'flex min-h-0 flex-col overflow-hidden',
    Children: ClientMessengerModal,
  }
}

export default clientMessengerFunc
