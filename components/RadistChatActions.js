'use client'

import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import { accountLabel, invalidateRadist, radistRequest } from '@helpers/radistWeb'
import styles from '@layouts/content/CabinetServices.module.css'

export const ChatAction = ({ children, ...props }) => (
  <AppButton variant="secondary" size="sm" className="min-h-11 max-w-full whitespace-normal" {...props}>{children}</AppButton>
)

export function useRadistAction() {
  const pending = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => () => pending.current?.abort(), [])
  const run = async (action, options, apply) => {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      const result = await radistRequest({ action, ...options }, controller.signal)
      if (!controller.signal.aborted) await apply(result)
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof TypeError ? 'Нет связи с Ведело. Проверьте результат перед повтором.' : e.message)
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  return { busy, error, run }
}

export function PrivateChatConfirmation({ busy, onCancel, onConfirm }) {
  return (
    <Notice tone="warning">
      <p>Убрать диалог из рабочих переписок? Новые сообщения не будут сохраняться в Ведело или вызывать уведомления.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <ChatAction variant="danger" disabled={busy} onClick={onConfirm}>Пометить как личную</ChatAction>
        <ChatAction disabled={busy} onClick={onCancel}>Отмена</ChatAction>
      </div>
    </Notice>
  )
}

export function RadistAttach({ sources, clientId, initialFocusRef, onAttached }) {
  const cache = useQueryClient()
  const { busy, error, run } = useRadistAction()
  const [sourceId, setSourceId] = useState(() => sources.length === 1 ? String(sources[0].id) : '')
  const source = sources.find((row) => String(row.id) === sourceId)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(null)
  const [chosen, setChosen] = useState(null)
  const search = (cursor) => {
    if (!source) return
    const term = cursor ? page.query : query.trim()
    void run('chats', { source: source.id, query: term, ...(cursor ? { cursor } : {}) }, (result) => {
      const rows = new Map((cursor ? page.chats : []).map((chat) => [chat.id, chat]))
      for (const chat of result.chats || []) rows.set(chat.id, chat)
      setPage({ chats: [...rows.values()], cursor: result.cursor, query: term })
      setChosen(null)
    })
  }
  const attach = () => {
    if (!source || !chosen) return
    void run('attach', { source: source.id, chatId: chosen.id, clientId, allowReply: !!source.allowReply, autoLead: false, loadHistory: true }, (result) => {
      const thread = result.threads?.find((row) => row.source === source.id && row.chatId === chosen.id && String(row.clientId) === String(clientId))
      invalidateRadist(cache, clientId, true)
      onAttached(thread?.id)
    })
  }
  return (
    <fieldset disabled={busy} aria-busy={busy} className={styles.box + ' ' + styles.stack + ' min-w-0 shrink-0 max-h-[34dvh] overflow-y-auto [--tile:var(--cabinet-paper)]'}>
      <label className="flex min-w-0 flex-col gap-1">Аккаунт для привязки
        <select ref={!source ? initialFocusRef : null} className={styles.integrationSearch + ' cursor-pointer'} value={source ? sourceId : ''} onChange={(e) => { setSourceId(e.target.value); setPage(null); setChosen(null) }}>
          <option value="">Выберите аккаунт</option>
          {sources.map((item) => <option key={item.id} value={item.id}>{accountLabel(item)}</option>)}
        </select>
      </label>
      {source && <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); search() }}>
        <input ref={initialFocusRef} type="search" className={styles.integrationSearch + ' min-w-0 flex-1 basis-36'} maxLength={128} value={query} aria-label="Имя собеседника" placeholder="Имя собеседника" onChange={(e) => setQuery(e.target.value)} />
        <ChatAction type="submit">Найти чаты</ChatAction>
      </form>}
      {busy && <span role="status">Загружаем…</span>}
      {error && <Notice role="alert" tone="error">{error}</Notice>}
      {page?.chats.length === 0 && <p>Доступных чатов не найдено.</p>}
      {page?.chats.map((chat) => <ChatAction key={chat.id} aria-pressed={chosen?.id === chat.id} onClick={() => setChosen(chat)}>{chat.name || `Чат №${chat.id}`}</ChatAction>)}
      {page?.cursor && <ChatAction onClick={() => search(page.cursor)}>Показать ещё чаты</ChatAction>}
      {chosen && <>
        <p className="[overflow-wrap:anywhere]">Привязать «{chosen.name || chosen.id}» к этому клиенту и загрузить историю по правилам аккаунта? Сообщение не отправится.</p>
        <ChatAction variant="primary" onClick={attach}>Подтвердить привязку</ChatAction>
      </>}
    </fieldset>
  )
}

export function RadistThreadActions({ conversation, clientId, onChanged, label }) {
  const cache = useQueryClient()
  const { busy, error, run } = useRadistAction()
  const [confirm, setConfirm] = useState(false)
  const [draft, setDraft] = useState(null)
  const [status, setStatus] = useState(null)
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState('')
  const [note, setNote] = useState('')
  const id = conversation._id
  const findThread = (result) => result?.threads?.find((row) => row.id === id && String(row.clientId) === String(clientId))
  const findSource = (result, thread) => result?.sources?.find((row) => row.id === thread?.source)
  const thread = findThread(status)
  const source = findSource(status, thread)
  const historyAllowed = source?.active && source.rules?.history !== false
  const check = async () => {
    if (checking) return
    setChecking(true)
    setCheckError('')
    try {
      const result = await radistRequest()
      if (!findThread(result)) throw new Error('Ветка больше недоступна.')
      setStatus(result)
    } catch (e) {
      setStatus(null)
      setCheckError(e instanceof TypeError ? 'Не удалось проверить состояние чата.' : e.message)
    }
    finally { setChecking(false) }
  }
  const act = (action, options = {}) => {
    if (action === 'sync' && !historyAllowed) return
    setNote('')
    return run(action, { id, ...options }, async (result) => {
      setStatus(result)
      setDraft(null)
      setConfirm(false)
      const updatedThread = findThread(result)
      const updatedSource = findSource(result, updatedThread)
      if (action === 'sync' && updatedThread?.active && updatedSource?.active && updatedSource.rules?.history !== false)
        setNote('История обновлена.')
      invalidateRadist(cache, clientId)
      await onChanged()
    })
  }
  return (
    <details className="max-h-[34dvh] shrink-0 overflow-y-auto">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium" onClick={(event) => {
        if (!event.currentTarget.parentElement.open && !thread) void check()
      }}>Настройки рабочего чата</summary>
      <fieldset disabled={busy || checking} aria-busy={busy || checking} className="flex min-w-0 flex-col gap-2 pb-2">
        {(busy || checking || note) && <p role="status">{busy || checking ? 'Обновляем…' : note}</p>}
        {(error || checkError) && <Notice tone="error" role="alert">{error || checkError} {checkError && <ChatAction onClick={check}>Повторить</ChatAction>}</Notice>}
        {thread && <p className="text-sm font-medium [overflow-wrap:anywhere]">{label}</p>}
        {thread && (confirm ? <PrivateChatConfirmation busy={busy} onConfirm={() => act('private')} onCancel={() => setConfirm(false)} /> : draft ? <>
          <label className="flex min-h-11 cursor-pointer items-center gap-2"><input type="checkbox" checked={draft.allowReply} onChange={(e) => setDraft({ ...draft, allowReply: e.target.checked })} />Разрешить отправку ответов из Ведело в этот чат</label>
          {!thread.hasLead && <label className="flex min-h-11 cursor-pointer items-center gap-2"><input type="checkbox" checked={draft.autoLead} onChange={(e) => setDraft({ ...draft, autoLead: e.target.checked })} />Создать черновик заявки при следующем входящем сообщении</label>}
          <div className="flex flex-wrap gap-2"><ChatAction variant="primary" onClick={() => act('update', draft)}>{thread.active ? 'Сохранить' : 'Возобновить'}</ChatAction><ChatAction onClick={() => setDraft(null)}>Отмена</ChatAction></div>
        </> : <>
          <p className="text-sm text-(--cabinet-muted)">Здесь можно настроить ответы и создание заявок. Пауза временно останавливает обмен сообщениями в Ведело. Личная переписка скрывает чат из рабочих и отключает приём новых сообщений.</p>
          <div className="flex flex-wrap gap-2">
            <ChatAction onClick={() => setDraft({ allowReply: !!thread.allowReply, autoLead: !!thread.autoLead })}>{thread.active ? 'Ответы и заявки' : 'Снять с паузы'}</ChatAction>
            {thread.active && <>
              <ChatAction onClick={() => act('pause')}>Пауза</ChatAction>
              {historyAllowed && <ChatAction onClick={() => act('sync')}>Загрузить последние 20 сообщений</ChatAction>}
            </>}
            <ChatAction onClick={() => setConfirm(true)}>Личная переписка</ChatAction>
          </div>
        </>)}
        {thread?.active && source?.rules?.history === false && <p className="text-sm text-(--cabinet-muted)">Загрузка истории выключена в настройках аккаунта.</p>}
      </fieldset>
    </details>
  )
}
