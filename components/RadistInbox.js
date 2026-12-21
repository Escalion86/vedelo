'use client'

import { useId, useState } from 'react'
import { useAtomValue } from 'jotai'
import { useQueryClient } from '@tanstack/react-query'
import { modalsFuncAtom } from '@state/atoms'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import useRadistAccess from '@helpers/useRadistAccess'
import { accountLabel, invalidateRadist, supportedRadist } from '@helpers/radistWeb'
import formatDateTime from '@helpers/formatDateTime'
import Notice from '@components/Notice'
import { ChatAction, PrivateChatConfirmation, useRadistAction } from '@components/RadistChatActions'

export default function RadistInbox({ enabled, count, children, focusThreadId, onLinked }) {
  const user = useAtomValue(loggedUserAtom)
  const allowed = useRadistAccess(user)
  const modals = useAtomValue(modalsFuncAtom)
  const cache = useQueryClient()
  const paneId = useId()
  const [open, setOpen] = useState(false)
  const [threads, setThreads] = useState(null)
  const [choice, setChoice] = useState(null)
  const { busy, error, run } = useRadistAction()
  if (!enabled || !allowed) return children ?? null
  const load = () => run('inbox', {}, (data) => {
    setThreads((data.threads || []).filter(supportedRadist))
  })
  const act = (action, id, options = {}) => run(action, { id, ...options }, (result) => {
    setThreads((current) => current.filter((thread) => thread.id !== id))
    setChoice(null)
    invalidateRadist(cache, result.clientId, action === 'bind')
    if (action === 'bind' && result.clientId && result.threadId) {
      onLinked?.(result.clientId)
      modals.client.messenger(result.clientId, { radistThreadId: result.threadId })
    }
  })
  const inbox = threads?.filter((thread) => !focusThreadId || thread.id === String(focusThreadId))
  const changeTab = () => {
    if (open) { setOpen(false); setChoice(null); return }
    setOpen(true)
    void load()
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <ChatAction aria-expanded={open} aria-controls={paneId} disabled={busy} onClick={changeTab}>
          {focusThreadId ? 'Найти чат заявки в неразобранных' : `Неразобранные${count > 0 ? ` · ${count}` : ''}`}
        </ChatAction>
        {open && <ChatAction disabled={busy} onClick={load}>Обновить список</ChatAction>}
      </div>
      {!open ? children : <section id={paneId} aria-label="Неразобранные диалоги" aria-busy={busy} className="flex min-w-0 flex-col gap-2">
        {busy && <p role="status">Обновляем список…</p>}
        {error && <Notice tone="error" role="alert">{error}</Notice>}
        {inbox?.length === 0 && <p>{focusThreadId ? 'Чат этой заявки недоступен в неразобранных.' : 'Неразобранных диалогов нет.'}</p>}
        {inbox?.map((thread) => <article key={thread.id} className="attention-layer-card flex flex-col gap-2 rounded border p-3 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="font-semibold">{thread.name || 'Без имени'}</h4>
            {!!thread.unreadCount && <span className="text-sm">Новых: {thread.unreadCount}</span>}
          </div>
          <p className="text-sm text-(--cabinet-muted)">{thread.label || accountLabel({ kind: thread.kind })}{thread.lastMessageAt ? ` · ${formatDateTime(thread.lastMessageAt)}` : ''}</p>
          {thread.lastMessageText && <p className="line-clamp-2 text-sm">{thread.lastMessageText}</p>}
          {choice?.id === thread.id && choice.type === 'private' ? <PrivateChatConfirmation busy={busy} onConfirm={() => act('private', thread.id)} onCancel={() => setChoice(null)} /> : (
            <div className="flex flex-wrap gap-2">
              <ChatAction disabled={busy} onClick={() => modals.client.select((clientId) => act('bind', thread.id, { clientId }), 'Привязать чат к клиенту')}>Выбрать клиента</ChatAction>
              {choice?.id === thread.id && choice.type === 'create' ? <>
                <p className="basis-full text-sm">Создать карточку для «{thread.name || 'Без имени'}» и привязать к ней этот чат? Сообщение не отправится.</p>
                <ChatAction disabled={busy} variant="primary" onClick={() => act('bind', thread.id, { createClient: true })}>Подтвердить создание</ChatAction>
                <ChatAction disabled={busy} onClick={() => setChoice(null)}>Отмена</ChatAction>
              </> : <>
                <ChatAction disabled={busy} onClick={() => setChoice({ id: thread.id, type: 'create' })}>Создать клиента</ChatAction>
                <ChatAction disabled={busy} onClick={() => setChoice({ id: thread.id, type: 'private' })}>Личная переписка</ChatAction>
              </>}
            </div>
          )}
        </article>)}
      </section>}
    </div>
  )
}
