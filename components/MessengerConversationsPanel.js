'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  messageKey,
  mergePages,
  useMessageSend,
  useMessengerStream,
} from '@helpers/useMessengerStream'
import AppButton from '@components/AppButton'
import { faRotateRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import formatDateTime from '@helpers/formatDateTime'
import useSnackbar from '@helpers/useSnackbar'
import AudioPlayer from '@components/AudioPlayer'

const buildQuery = ({ clientId, eventId }) => {
  const params = new URLSearchParams()
  if (clientId) params.set('clientId', clientId)
  if (eventId) params.set('eventId', eventId)
  return params.toString()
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

  return (
    <div
      data-message={messageKey(message)}
      className={`flex ${
        message.direction === 'outgoing' ? 'justify-end' : 'justify-start'
      }`}
    >
      <div
        className={`max-w-[85%] rounded px-3 py-2 text-sm ${
          message.direction === 'outgoing'
            ? 'bg-general text-white'
            : 'bg-gray-100 text-gray-800'
        }`}
      >
        <div className="break-words whitespace-pre-wrap">{message.text}</div>
        {photoAttachments.length > 0 ? (
          <div className="mt-2 grid grid-cols-1 gap-2">
            {photoAttachments.map((attachment, index) => (
              <a
                key={`${message._id}-photo-${index}`}
                href={attachment.photoUrl}
                target="_blank"
                rel="noreferrer"
                className="block overflow-hidden rounded border border-black/10 bg-white/20"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={attachment.photoUrl}
                  alt={attachment.title || 'Фото VK'}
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
              ) : attachment.previewUrl ? (
                <a
                  key={`${message._id}-video-${index}`}
                  href={attachment.videoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="relative block max-w-80 overflow-hidden rounded border border-black/10 bg-black"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={attachment.previewUrl}
                    alt={attachment.title || attachment.label || 'Видео VK'}
                    className="max-h-72 w-full object-contain opacity-80"
                    loading="lazy"
                  />
                  <span className="absolute inset-0 flex items-center justify-center text-sm font-semibold text-white">
                    Открыть видео VK
                  </span>
                </a>
              ) : (
                <a
                  key={`${message._id}-video-${index}`}
                  href={attachment.videoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={`inline-flex rounded border px-3 py-2 text-xs font-semibold ${
                    message.direction === 'outgoing'
                      ? 'border-white/30 text-white'
                      : 'border-gray-300 text-gray-700'
                  }`}
                >
                  Открыть видео VK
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
                className={`flex max-w-80 items-center justify-between gap-3 rounded border px-3 py-2 text-xs ${
                  message.direction === 'outgoing'
                    ? 'border-white/30 text-white'
                    : 'border-gray-300 bg-white text-gray-700'
                }`}
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold">
                    {attachment.fileName || 'Файл VK'}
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
        <div className="mt-1 text-[10px] opacity-70">
          {formatDateTime(message.sentAt || message.createdAt)}
          {message.status === 'failed' ? ' · ошибка отправки' : ''}
        </div>
      </div>
    </div>
  )
}

const Conversations = ({
  clientId = '',
  eventId = '',
  provider,
  title,
  emptyText,
  loadingText,
  replyPlaceholder,
  sendButtonText,
  getConversationTitle,
  getConversationSubtitle,
  getConversationMeta,
}) => {
  const snackbar = useSnackbar()
  const [conversations, setConversations] = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(false)
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [text, setText] = useState('')

  const query = useMemo(
    () => buildQuery({ clientId, eventId }),
    [clientId, eventId]
  )
  const selectedConversation = useMemo(
    () => conversations.find((item) => item._id === selectedId) ?? null,
    [conversations, selectedId]
  )

  const endpoint = selectedId
    ? `/api/integrations/${provider}/conversations/${selectedId}/messages`
    : ''
  const { send, sending } = useMessageSend()
  const currentRequest = useRef(null)
  const [before, setBefore] = useState(null)
  const [failed, setFailed] = useState(false)
  const { stream, rememberPosition } = useMessengerStream({
    messages,
    conversations,
    provider,
    conversationId: selectedId,
    enabled: !messagesLoading && !failed,
  })
  const loadMessages = useCallback(
    async ({ showSuccess = false, cursor = null } = {}) => {
      if (!endpoint) return
      currentRequest.current?.abort()
      const controller = new AbortController()
      currentRequest.current = controller
      setMessagesLoading(true)
      try {
        const suffix = cursor ? `?before=${encodeURIComponent(cursor)}` : ''
        const response = await fetch(endpoint + suffix, {
          signal: controller.signal,
          cache: 'no-store',
        })
        const result = await response.json()
        if (controller.signal.aborted) return
        if (
          !response.ok ||
          !result?.success ||
          !Array.isArray(result.data?.messages) ||
          result.data?.conversation?._id !== selectedId
        )
          throw new Error()
        const page = result.data
        if (cursor) rememberPosition()
        setMessages((previous) =>
          cursor ? mergePages(page.messages, previous) : page.messages
        )
        setBefore(page.before || null)
        setConversations((previous) =>
          previous.map((c) => (c._id === selectedId ? page.conversation : c))
        )
        setFailed(false)
        if (showSuccess) snackbar.success('Сообщения обновлены')
      } catch {
        if (!controller.signal.aborted) {
          if (!cursor) setFailed(true)
          snackbar.error(`Не удалось загрузить сообщения ${title}`)
        }
      } finally {
        if (!controller.signal.aborted) setMessagesLoading(false)
      }
    },
    [endpoint, selectedId, snackbar, title, rememberPosition]
  )

  useEffect(() => {
    let active = true
    const load = async () => {
      if (!query) return
      setLoading(true)
      try {
        const response = await fetch(
          `/api/integrations/${provider}/conversations?${query}`
        )
        const result = await response.json().catch(() => ({}))
        if (!active) return
        const items = Array.isArray(result?.data) ? result.data : []
        setConversations(items)
        setSelectedId((current) => current || items[0]?._id || '')
      } catch (error) {
        if (active) snackbar.error(`Не удалось загрузить переписки ${title}`)
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => {
      active = false
    }
  }, [provider, query, snackbar, title])

  useEffect(() => {
    // Смена беседы запускает HTTP-запрос и его индикатор загрузки.
    loadMessages()
    return () => currentRequest.current?.abort()
  }, [loadMessages])

  const selectThread = (id) => {
    if (sending || id === selectedId) return
    currentRequest.current?.abort()
    setText('')
    setBefore(null)
    setFailed(false)
    setMessages([])
    setSelectedId(id)
    setMessagesLoading(true)
  }
  const sendMessage = async () => {
    if (!endpoint || sending || messagesLoading || failed || !text.trim())
      return
    const result = await send(endpoint, { text: text.trim() })
    if (!result?.message) return
    setMessages((current) => mergePages(current, [result.message]))
    setText((current) => (current === text ? '' : current))
  }

  if (loading) {
    return <div className="text-sm text-gray-500">{loadingText}</div>
  }

  if (conversations.length === 0) {
    return (
      <div className="rounded border border-dashed border-gray-300 bg-gray-50 px-3 py-2 text-sm text-gray-500">
        {emptyText}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      {conversations.length > 1 ? (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {conversations.map((conversation) => (
            <button
              key={conversation._id}
              type="button"
              className={`shrink-0 cursor-pointer rounded border px-3 py-2 text-left text-xs ${
                selectedId === conversation._id
                  ? 'border-general bg-general text-white'
                  : 'border-gray-200 bg-white text-gray-700'
              }`}
              disabled={sending}
              onClick={() => selectThread(conversation._id)}
            >
              <div className="font-semibold">
                {getConversationTitle(conversation)}
              </div>
              <div className="max-w-40 truncate opacity-80">
                {getConversationSubtitle(conversation)}
              </div>
            </button>
          ))}
        </div>
      ) : null}

      {selectedConversation ? (
        <div className="rounded border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-600">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-semibold text-gray-800">
                {getConversationTitle(selectedConversation)}
              </div>
              <div>{getConversationMeta(selectedConversation)}</div>
              {selectedConversation.lastMessageAt ? (
                <div>
                  Последнее сообщение:{' '}
                  {formatDateTime(selectedConversation.lastMessageAt)}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              className="hover:border-general hover:text-general flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded border border-gray-200 bg-white text-gray-600 disabled:cursor-not-allowed disabled:opacity-60"
              onClick={() => loadMessages({ showSuccess: true })}
              disabled={messagesLoading || sending}
              title="Обновить сообщения"
            >
              <FontAwesomeIcon
                icon={faRotateRight}
                className={`h-3.5 w-3.5 ${messagesLoading ? 'animate-spin' : ''}`}
              />
            </button>
          </div>
        </div>
      ) : null}

      <div
        role="log"
        aria-label="Переписка"
        tabIndex={0}
        ref={stream}
        className="max-h-72 space-y-2 overflow-y-auto rounded border border-gray-200 bg-white p-2"
      >
        {before && (
          <AppButton
            variant="secondary"
            disabled={messagesLoading || sending}
            onClick={() => loadMessages({ cursor: before })}
          >
            Показать более ранние сообщения
          </AppButton>
        )}
        {failed && (
          <p role="alert">
            Не удалось загрузить переписку. Обновите сообщения.
          </p>
        )}
        {messagesLoading && !messages.length ? (
          <div className="text-sm text-gray-500">Загрузка сообщений...</div>
        ) : !messages.length && !failed ? (
          <div className="text-sm text-gray-500">Сообщений пока нет.</div>
        ) : (
          messages.map((message) => (
            <MessageBubble key={message._id} message={message} />
          ))
        )}
      </div>

      <div className="flex flex-col gap-2">
        <textarea
          className="focus:border-general min-h-20 w-full resize-y rounded border border-gray-300 px-3 py-2 text-sm outline-none"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={replyPlaceholder}
          maxLength={4000}
        />
        <button
          type="button"
          className="action-icon-button action-icon-button--success tablet:w-auto tablet:self-end flex h-10 w-full cursor-pointer items-center justify-center rounded px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
          onClick={sendMessage}
          disabled={
            sending || messagesLoading || failed || !selectedId || !text.trim()
          }
        >
          {sending ? 'Отправка...' : sendButtonText}
        </button>
      </div>
    </div>
  )
}

export default function MessengerConversationsPanel(props) {
  return (
    <Conversations
      key={`${props.provider}:${props.clientId}:${props.eventId}`}
      {...props}
    />
  )
}
