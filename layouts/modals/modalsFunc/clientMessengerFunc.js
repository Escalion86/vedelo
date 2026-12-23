import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAtomValue } from 'jotai'
import { useQueryClient } from '@tanstack/react-query'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import CabinetIcon from '@components/CabinetIcon'
import AppButton from '@components/AppButton'
import ClientMessengerChannelSelect, { ChannelIcon } from './ClientMessengerChannelSelect'
import menuStyles from './ClientMessengerChannelSelect.module.css'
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
import getPersonFullName from '@helpers/getPersonFullName'
import useSnackbar from '@helpers/useSnackbar'
import { useClientQuery, useClientsQuery } from '@helpers/useClientsQuery'
import ContactsIconsButtons, { ContactCallButton } from '@components/ContactsIconsButtons'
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
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import useRadistAccess from '@helpers/useRadistAccess'
import { accountLabel, invalidateRadist, radistRequest, supportedRadist } from '@helpers/radistWeb'
import { queryKeys } from '@helpers/queryKeys'
import { RadistAttach, RadistThreadActions } from '@components/RadistChatActions'

const messageCalendar = (zone) => {
  let timeZone
  try { timeZone = new Intl.DateTimeFormat('ru', { timeZone: zone || undefined }).resolvedOptions().timeZone }
  catch { timeZone = undefined }
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const time = new Intl.DateTimeFormat('ru-RU', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const shortDate = new Intl.DateTimeFormat('ru-RU', { timeZone, day: 'numeric', month: 'long' })
  const longDate = new Intl.DateTimeFormat('ru-RU', { timeZone, day: 'numeric', month: 'long', year: 'numeric' })
  return { day, time, shortDate, longDate }
}

const attachmentUrl = (value, provider) => {
  if (typeof value !== 'string' || /[\s\\]/.test(value)) return ''
  if (/^\/(?!\/)/.test(value)) return value
  return provider !== 'radist' && /^https?:\/\//i.test(value) ? value : ''
}

const formatFileSize = (size) => {
  const bytes = Number(size)
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`
}

const PhotoUnavailable = ({ provider }) => (
  <div className={details.photoMissing}>
    <span>Фото недоступно</span>
    {provider === 'radist' && <small>Попробуйте обновить историю в настройках чата, если загрузка доступна.</small>}
  </div>
)

const MessagePhoto = ({ attachment, provider }) => {
  const [failed, setFailed] = useState(false)
  const url = attachmentUrl(attachment.photoUrl, provider)
  if (failed || !url) return <PhotoUnavailable provider={provider} />
  return (
    <a className={details.photo} href={url} target="_blank" rel="noreferrer" aria-label="Открыть фото">
      {/* eslint-disable-next-line @next/next/no-img-element -- История может содержать подписанные ссылки и защищённые маршруты. */}
      <img src={url} alt={attachment.title || 'Фото'} loading="lazy" onError={() => setFailed(true)} />
    </a>
  )
}

const deliveryLabels = { sent: 'Отправлено', delivered: 'Доставлено', read: 'Прочитано' }
const MessageDelivery = ({ status }) => {
  if (status === 'failed' || status === 'pending' || status === 'sending') {
    return (
      <span className={details.delivery} data-status={status}>
        {status === 'failed' ? 'Ошибка отправки' : <><CabinetIcon name="clock" size={13} />Ожидает отправки</>}
      </span>
    )
  }
  const label = Object.hasOwn(deliveryLabels, status) ? deliveryLabels[status] : null
  if (!label) return null
  return (
    <svg className={details.delivery} data-status={status} width="18" height="14" viewBox="0 0 20 16" role="img" aria-label={label}>
      <title>{label}</title>
      <path d={status === 'sent' ? 'm3 8 4 4 8-8' : 'm1 8 4 4 8-8m-4 7 1 1 8-8'} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

const MessageBubble = ({ message, channel, date, time, mediaRevision }) => {
  const attachments = Array.isArray(message.attachments) ? message.attachments : []
  const photoAttachments = attachments.filter((item) => item?.photoUrl || item?.type === 'photo')
  const audioAttachments = attachments.filter((item) => attachmentUrl(item?.audioUrl, message.provider))
  const videoAttachments = attachments.filter((item) => attachmentUrl(item?.videoUrl, message.provider))
  const fileAttachments = attachments.filter((item) => attachmentUrl(item?.fileUrl, message.provider))
  const isOutgoing = message.direction === 'outgoing'
  const isCall = message.provider === 'novofon'
  const original = message.text || ''
  const hasPhoto = message.isPhoto === true || photoAttachments.length > 0
  const text = hasPhoto
    ? original.replace(/^(?:\s*\[Фото\](?=\s|$))+\s*|(?:\s*\[Фото\])+\s*$/giu, '')
    : original
  const author = isCall ? '' : isOutgoing ? 'Вы' : 'Клиент'
  const source = [channel?.description || message.providerLabel || 'Чат', author].filter(Boolean).join(' · ')

  return (
    <div
      data-message={messageKey(message)}
      className={`flex shrink-0 ${isOutgoing ? 'justify-end' : 'justify-start'}`}
    >
      <div className={details.bubble} data-outgoing={isOutgoing}>
        {hasPhoto && (
          <div className={details.photos}>
            {photoAttachments.length > 0 ? photoAttachments.map((attachment, index) => (
              <MessagePhoto key={`${index}:${attachment.photoUrl}:${mediaRevision}`} attachment={attachment} provider={message.provider} />
            )) : <PhotoUnavailable provider={message.provider} />}
          </div>
        )}
        {text && <div className={details.messageText}>{text}</div>}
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
        <div className={details.messageMeta}>
          <span className={details.messageSource} title={source} role="img" aria-label={source}>
            <ChannelIcon icon={channel?.icon || 'chat'} className={details.messageBrand} />
            {channel?.sourceCaption && <span className={details.sourceCaption}>{channel.sourceCaption}</span>}
          </span>
          {date && <time dateTime={date.toISOString()}>{time}</time>}
          {!isCall && isOutgoing && <MessageDelivery status={message.status} />}
        </div>
      </div>
    </div>
  )
}

const emptyHistory = { conversations: [], messages: [], older: {} }
const allChats = { key: 'all', icon: 'chat', label: 'Все чаты' }
const eventChat = { key: 'event', icon: 'avito', label: 'Чат заявки' }
const available = (row, owner) => row.provider !== 'radist' || owner
const isThreadFromStartSource = (thread, { kind, payload }) =>
  thread?.provider === 'radist' && thread.kind === kind && String(thread.source) === String(payload.source)
const historySnapshot = (data, threads, saved) => {
  const rows = messagesForThreads(data.messages, threads)
  return {
    conversations: threads,
    messages: mergePages(saved ? messagesForThreads(saved.messages, threads) : [], rows),
    older: { ...data.older, ...saved?.older },
  }
}

function DialogActionsMenu({ client, triggerRef, onAttach, onAddContact }) {
  const [anchor, setAnchor] = useState(null)
  const menuId = useId()
  const triggerId = `${menuId}-trigger`
  const closeMenu = () => setAnchor(null)
  const optionClassName = `${menuStyles.option} ${details.dialogMenuOption}`
  const select = (action) => () => { closeMenu(); action() }

  return <ContactsIconsButtons user={client} cabinetIcons menu={{
    Item: MenuItem,
    itemClassName: optionClassName,
    onSelect: closeMenu,
    render: (contacts) => (
      <>
        <button
          ref={triggerRef}
          id={triggerId}
          type="button"
          aria-label="Действия диалога"
          title="Действия диалога"
          aria-haspopup="menu"
          aria-expanded={Boolean(anchor)}
          aria-controls={anchor ? menuId : undefined}
          disabled={!anchor && !contacts.length && !onAttach && !onAddContact}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true })
            setAnchor(event.currentTarget)
          }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
            event.preventDefault()
            setAnchor(event.currentTarget)
          }}
        >
          <CabinetIcon name="dots" size={20} />
        </button>
        <Menu
          anchorEl={anchor}
          open={Boolean(anchor)}
          onClose={closeMenu}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          transformOrigin={{ vertical: 'top', horizontal: 'right' }}
          disableScrollLock
          transitionDuration={0}
          slotProps={{
            paper: { className: menuStyles.menu },
            list: { id: menuId, 'aria-labelledby': triggerId, className: menuStyles.list },
          }}
        >
          {contacts}
          {onAddContact && <MenuItem className={optionClassName} onClick={select(onAddContact)}>
            <CabinetIcon name="add" size={17} />
            <span>Добавить контакт</span>
          </MenuItem>}
          {onAttach && <MenuItem className={optionClassName} onClick={select(onAttach)}>
            <CabinetIcon name="link" size={17} />
            <span>Добавить существующую переписку</span>
          </MenuItem>}
          {!contacts.length && !onAttach && !onAddContact && anchor && <MenuItem disabled>Нет доступных действий</MenuItem>}
        </Menu>
      </>
    ),
  }} />
}

const clientMessengerFunc = (
  clientId,
  { avitoEventId, radistThreadId, provider, conversationId, openLatest = false } = {}
) => {
  const requestedKey = radistThreadId ? `radist:${radistThreadId}` : isMessenger(provider) && conversationId
    ? conversationKey({ provider, _id: conversationId }) : ''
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
  const ClientMessengerModal = ({ setOnShowOnCloseConfirmDialog, headerActionsTarget } = {}) => {
    const snackbar = useSnackbar()
    const modalsFunc = useAtomValue(modalsFuncAtom)
    const owner = useRadistAccess(useAtomValue(loggedUserAtom))
    const timeZone = useAtomValue(siteSettingsAtom)?.timeZone
    const calendar = useMemo(() => messageCalendar(timeZone), [timeZone])
    const today = calendar.day.format(Date.now())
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
    const [selection, setSelection] = useState(() => requestedKey ? { key: requestedKey } : null)
    const [feed, setFeed] = useState(requestedKey || (avitoEventId ? 'event' : openLatest ? null : 'all'))
    const [defaultReply, setDefaultReply] = useState(null)
    const defaultKey = defaultReply?.key ?? null
    const [mediaRevision, setMediaRevision] = useState(0)
    const [attach, setAttach] = useState(false)
    const attachMenuTrigger = useRef(null)
    const attachField = useRef(null)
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
    const canAttach = !avitoEventId && radistSources.length > 0
    const attachOpen = canAttach && attach
    const conversations = useMemo(() => {
      const byKey = new Map(history.all.conversations.map((c) => [conversationKey(c), c]))
      for (const c of history.event.conversations) byKey.set(conversationKey(c), c)
      return [...byKey.values()].filter((c) => available(c, owner))
    }, [history, owner])
    const replyConversations = useMemo(() => conversations.filter((c) => isMessenger(c.provider)), [conversations])
    const allOptions = useMemo(() => channelOptions(conversations, owner ? sources : []), [conversations, owner, sources])
    const options = allOptions.filter((option) => option.conversation?.provider !== 'novofon')
    const starters = options.filter((option) => option.source)
    const selectedKey = selection?.key ?? defaultKey ?? ''
    const hasEventThread = history.event.conversations.some((c) => conversationKey(c) === selectedKey)
    const selected = options.find((option) => option.key === selectedKey &&
      (!avitoEventId || selection || hasEventThread) &&
      (selection?.eventId === undefined || option.conversation?.eventId === selection.eventId) &&
      (!selection?.requiresEventHistory || hasEventThread))
    const selectedConversation = selected?.conversation
    const targetKey = (selection ?? defaultReply)?.targetKey ?? ''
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
    const feedKey = feed ?? (defaultKey || 'all')
    const filteredEvent = history.event.conversations.some((c) => conversationKey(c) === feedKey)
    const scope = feedKey === 'event' || filteredEvent ? 'event' : 'all'
    const currentHistory = history[scope]
    const visibleConversations = useMemo(() => {
      if (feedKey === 'all') return conversations
      if (feedKey === 'event') {
        const primary = history.event.conversations.find((c) => conversationKey(c) === defaultKey && available(c, owner))
        return history.event.conversations.filter((c) => available(c, owner) &&
          (c === primary || (primary && !primary.archived && c.archived)))
      }
      return conversations.filter((c) => conversationKey(c) === feedKey)
    }, [conversations, defaultKey, feedKey, history.event.conversations, owner])
    const messages = useMemo(() => {
      const rows = feedKey === 'all' && history.event.messages.length > 0
        ? mergePages(history.event.messages, currentHistory.messages) : currentHistory.messages
      return messagesForThreads(rows, visibleConversations)
    }, [currentHistory.messages, feedKey, history.event.messages, visibleConversations])
    const readableConversations = useMemo(() => visibleConversations.filter((c) => !c.archived && isMessenger(c.provider)), [visibleConversations])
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
    const byThread = new Map(allOptions.filter((option) => option.conversation).map((option) => [option.key, option]))
    const viewOptions = [allChats, ...(avitoEventId ? [eventChat] : []), ...byThread.values()]
    const selectedView = viewOptions.find((option) => option.key === feedKey)
    const settingsThread = feedKey === 'all' ? selectedConversation
      : visibleConversations.find((c) => conversationKey(c) === (feedKey === 'event' ? defaultKey : feedKey))
    const replyOutsideView = feedKey !== 'all' && selectedConversation &&
      !visibleConversations.some((c) => conversationKey(c) === selectedKey)

    const applyPayload = useCallback((data, event, preservePosition = false) => {
      const allThreads = data.conversations.filter((c) => available(c, owner))
      const eventThreads = event?.conversations.filter((c) => available(c, owner) && matchesEvent(c)) || []
      if (preservePosition) rememberPosition(true)
      setHistory({
        all: historySnapshot(data, allThreads, localPages.current.all),
        event: event ? historySnapshot(event, eventThreads, localPages.current.event) : emptyHistory,
      })
      const nextSources = owner ? (data.radistSources || []).filter(supportedRadist) : []
      setSources(nextSources)
      const threads = event ? eventThreads : allThreads.filter((c) => isMessenger(c.provider))
      const preferred = threads.find((c) => c.provider === (event || data).defaultProvider && c._id === (event || data).defaultConversationId)
      const recentIncoming = !event && openLatest && !preferred
        ? data.messages.findLast((message) => message.direction === 'incoming' && isMessenger(message.provider) && available(message, owner)) : null
      const ranked = preferred ? [preferred, ...threads] : threads
      const initial = (event && (ranked.find(canReplyTo) || ranked.find((c) => !c.archived))) ||
        (recentIncoming && ranked.find((c) => conversationKey(c) === messageThreadKey(recentIncoming))) || ranked[0]
      const firstContacts = !initial && !event && !openLatest ? channelOptions([], nextSources) : []
      const firstContact = firstContacts.length === 1 ? firstContacts[0] : null
      const next = initial ? { key: conversationKey(initial) } : {
        key: firstContact?.key || '',
        targetKey: firstContact?.targets.length === 1 ? firstContact.targets[0].key : '',
      }
      // Первый доступный адрес может появиться после фонового поиска, но не заменяет уже показанный.
      setDefaultReply((current) => current?.key ? current : next)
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
      if (busy || failure || attachOpen) return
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
    }, [attachOpen, busy, failure, historyPending, refresh])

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

    const loadExternalOlder = async (thread) => {
      if (busy || !owner || older.radist || thread?.provider !== 'radist' || !thread.canLoadMore) return
      const id = thread._id
      const controller = new AbortController()
      request.current?.controller.abort()
      request.current = { controller }
      setPaging(true)
      let reload = false
      try {
        const result = await radistRequest({ action: 'older', id }, controller.signal)
        if (controller.signal.aborted) return
        const first = messages.find((row) => messageThreadKey(row) === conversationKey(thread))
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
            all: { ...state.all, messages: mergePages(state.all.messages, rows) },
            event: hasEventThread ? { ...state.event, messages: mergePages(state.event.messages, rows) } : state.event,
          }))
        }
        await refresh()
      } else if (Array.isArray(result.conversations) && Array.isArray(result.messages))
        applyPayload(result, null)
      else await load()
    }

    const clientName = getPersonFullName(client, { fallback: 'Клиент' })
    const syncHistory = async (options) => {
      if (await refresh(options)) setMediaRevision((revision) => revision + 1)
    }
    const openAttach = () => {
      if (request.current?.background) request.current.controller.abort()
      setAttach(true)
      // Переводим фокус в форму после того, как меню завершит возврат фокуса.
      requestAnimationFrame(() => attachField.current?.focus())
    }
    const closeAttach = () => {
      setAttach(false)
      attachMenuTrigger.current?.focus()
    }
    const showAddContact = !avitoEventId && (canAttach || !options.length) && !starters.length
    const headerActions = headerActionsTarget && createPortal(
      <div className={details.dialogTools}>
        <ContactCallButton user={client} compactButtons cabinetIcons allowNovofon />
        <button
          type="button"
          aria-label="Обновить сообщения"
          onClick={() => syncHistory({ showSuccess: true })}
          disabled={busy}
          title="Обновить сообщения"
        >
          <CabinetIcon name="sync" size={17} className={loading ? 'animate-spin' : ''} />
        </button>
        <DialogActionsMenu
          client={client}
          triggerRef={attachMenuTrigger}
          onAttach={canAttach ? openAttach : undefined}
          onAddContact={showAddContact ? () => modalsFunc.client.edit(clientId, () => refresh()) : undefined}
        />
      </div>,
      headerActionsTarget
    )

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
    const body = loading && defaultKey === null ? (
      <p role="status" className={styles.muted}>Загружаем переписку…</p>
    ) : (
      <div className={`${styles.view} tablet:h-[70dvh] tablet:flex-none min-h-0 flex-1 overflow-y-auto`}>
        <button
          type="button"
          className={`${styles.identityLine} ${details.clientCardButton}`}
          onClick={() => modalsFunc.client.view(clientId)}
          title="Открыть карточку клиента"
          aria-label={`Открыть карточку клиента ${clientName}`}
        >
          <span>
            <strong>{clientName}</strong>
          </span>
          <CabinetIcon name="next" size={16} />
        </button>
        {problem}
        {!failure && feedKey === 'event' && !visibleConversations.length && (
          <Notice tone="info" className="text-xs">
            Чат Авито для этой заявки недоступен. Выберите другую переписку или проверьте привязку клиента.
          </Notice>
        )}
        {attachOpen && (
          <div className="flex shrink-0">
            <AppButton variant="ghost" size="sm" className="min-h-11" onClick={closeAttach}>Закрыть привязку</AppButton>
          </div>
        )}
        {attachOpen && (
          <RadistAttach sources={radistSources} clientId={clientId} initialFocusRef={attachField} onAttached={(id) => {
            if (id && !text.trim()) selectChannel(`radist:${id}`)
            closeAttach()
            void refresh()
          }} />
        )}
        <ClientMessengerChannelSelect
          label="История"
          options={viewOptions}
          selected={selectedView}
          placeholder="Чат недоступен"
          disabled={busy}
          onChange={setFeed}
        />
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
          {owner && !older.radist && settingsThread?.provider === 'radist' && settingsThread.canLoadMore && !closedHistory.includes(settingsThread._id) && (
            <AppButton variant="secondary" className="min-h-11 shrink-0" disabled={busy} onClick={() => loadExternalOlder(settingsThread)} title={byThread.get(conversationKey(settingsThread))?.description}>
              {paging ? 'Загружаем…' : 'Загрузить ещё'}
            </AppButton>
          )}
          {messages.length === 0 ? (
            <div className={styles.muted}>Сообщений пока нет.</div>
          ) : (
            messages.map((message, index) => {
              const sent = message.sentAt || message.createdAt
              const previous = messages[index - 1]
              const previousSent = previous?.sentAt || previous?.createdAt
              const date = sent && Number.isFinite(Date.parse(sent)) ? new Date(sent) : null
              const day = date && calendar.day.format(date)
              const newDay = day && day !== today && !(previousSent && Number.isFinite(Date.parse(previousSent)) && calendar.day.format(new Date(previousSent)) === day)
              return (
                <Fragment key={messageKey(message)}>
                  {newDay && (
                    <div className={details.day}>
                      <time dateTime={day}>{(day.slice(0, 4) === today.slice(0, 4) ? calendar.shortDate : calendar.longDate).format(date)}</time>
                    </div>
                  )}
                  <MessageBubble message={message} channel={byThread.get(messageThreadKey(message))} date={date} time={date && calendar.time.format(date)} mediaRevision={mediaRevision} />
                </Fragment>
              )
            })
          )}
        </div>

        {owner && settingsThread?.provider === 'radist' && (
          <RadistThreadActions key={settingsThread._id} conversation={settingsThread} clientId={clientId} onChanged={syncHistory} label={byThread.get(conversationKey(settingsThread))?.description} />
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
            {replyOutsideView && canReply && (
              <p className="text-xs text-(--cabinet-muted)">Ответ уйдёт в выбранный канал, а не в открытый чат.</p>
            )}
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
              <Notice tone="info" className="text-xs">Это архив прямого подключения. Ответьте через действующий аккаунт или откройте мессенджер через меню в шапке.</Notice>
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
            : 'Нет доступного получателя. Проверьте контакты клиента, привяжите существующий чат или откройте мессенджер через меню в шапке.'}
        </div>)}
      </div>
    )
    return <>{headerActions}{body}</>
  }

  return {
    title: 'Диалог с клиентом',
    onClose: () => cancelOnClose?.(),
    declineButtonName: 'Закрыть',
    headerActionsClassName: details.dialogHeader,
    contentClassName: 'flex min-h-0 flex-col overflow-hidden',
    Children: ClientMessengerModal,
  }
}

export default clientMessengerFunc
