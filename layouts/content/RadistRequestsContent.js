'use client'

import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useAtomValue } from 'jotai'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import { radistLabel, radistOwner } from '@helpers/radistAccess'
import AppButton from '@components/AppButton'
import ClipboardActionButton from '@components/ClipboardActionButton'
import InputWrapper from '@components/InputWrapper'
import Notice from '@components/Notice'
import styles from './CabinetServices.module.css'

const denied = 'Раздел доступен только назначенному оператору в своём кабинете.'
const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' })

function Button({ variant = 'secondary', ...props }) {
  return <AppButton variant={variant} className="min-h-11 cursor-pointer whitespace-normal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--cabinet-accent)" {...props} />
}

function Activation({ row, send, close }) {
  const id = useId()
  const field = useRef(null)
  const revision = useRef(0)
  const [reading, setReading] = useState(false)
  const [hint, setHint] = useState('')
  useLayoutEffect(() => {
    const input = field.current
    input.focus()
    return () => { input.value = '' }
  }, [])
  const paste = async () => {
    const input = field.current
    const version = revision.current
    setReading(true)
    setHint('')
    try {
      const text = (await navigator.clipboard.readText()).trim()
      if (field.current !== input || version !== revision.current || input.matches(':disabled')) return
      if (!text) return setHint('Буфер обмена пуст.')
      input.value = text
      input.focus()
    } catch {
      if (field.current === input && version === revision.current) setHint('Вставьте ключ вручную.')
    } finally { setReading(false) }
  }
  const submit = event => {
    event.preventDefault()
    revision.current++
    const apiKey = field.current.value.trim()
    field.current.value = ''
    if (!apiKey) return setHint('Введите ключ.')
    setHint('')
    void send({ id: row.id, apiKey })
  }
  return <form className={styles.stack} onSubmit={submit} autoComplete="off">
    <p>Откройте компанию №{row.companyId} в партнёрском кабинете Радиста. Сверьте номер и создайте ключ для Ведело. Первый ключ выдаёт партнёр, не клиент.</p>
    <InputWrapper fullWidth noMargin insetPostfix wrapperClassName="min-w-0"
      label={<label className="flex min-h-10 cursor-pointer items-center text-(--cabinet-ink)" htmlFor={id}>Ключ Радиста</label>}
      postfix={<ClipboardActionButton action="paste" large title="Вставить ключ Радиста" onClick={paste} disabled={reading} loading={reading} />}>
      <input id={id} ref={field} required autoComplete="off" type="password" spellCheck={false}
        onChange={() => { revision.current++; setHint('') }}
        className="w-full min-w-0 self-stretch bg-transparent text-base text-(--cabinet-ink) focus-visible:outline-2 focus-visible:outline-(--cabinet-accent)" />
    </InputWrapper>
    {hint && <p role="status">{hint}</p>}
    <Button type="submit" variant="primary">Подтвердить привязку</Button>
    <Button onClick={close}>Закрыть</Button>
  </form>
}

async function request(signal, payload) {
  const response = await fetch('/api/admin/radist-requests', {
    signal, cache: 'no-store', redirect: 'error',
    ...(payload ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.success || !(payload ? result.data?.activated === true : Array.isArray(result.data?.requests))) {
    throw new Error('Нет подтверждения', { cause: response.status })
  }
  return result.data
}

function Queue() {
  const [rows, setRows] = useState(null)
  const [selected, select] = useState(null)
  const [busy, setBusy] = useState(true)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const lock = useRef(null)
  const choose = id => {
    setError('')
    setMessage('')
    select(id)
  }
  const load = async payload => {
    if (lock.current) return
    const controller = new AbortController()
    lock.current = controller
    const { signal } = controller
    setBusy(true)
    setError('')
    setMessage('')
    try {
      if (payload) {
        try {
          await request(signal, payload)
          if (signal.aborted) return
          setRows(old => old.filter(row => row.id !== payload.id))
          select(null)
          setMessage('Компания привязана.')
        } catch (e) {
          if (signal.aborted || [401, 403].includes(e.cause)) throw e
          if ([400, 422].includes(e.cause)) return setError('Проверьте компанию и введите подходящий ключ заново.')
          setMessage('Ответ не подтверждён. Сверьте обновлённый список перед повтором.')
        }
      }
      const { requests } = await request(signal)
      if (signal.aborted) return
      setRows(requests)
      select(id => requests.some(row => row.id === id && row.state === 'waiting') ? id : null)
    } catch (e) {
      if (signal.aborted) return
      setRows(null)
      select(null)
      setError([401, 403].includes(e.cause) ? denied : 'Не удалось получить очередь. Обновите список.')
    } finally {
      if (!signal.aborted) { lock.current = null; setBusy(false) }
    }
  }
  useLayoutEffect(() => {
    void load()
    return () => { lock.current?.abort(); lock.current = null }
  }, [])
  return <div className={styles.push}>
    <fieldset className={`${styles.pane} mx-auto w-full max-w-2xl`} disabled={busy} aria-busy={busy}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={styles.heading}>Ожидают проверки{rows ? ` · ${rows.length}` : ''}</h2>
        <Button onClick={() => load()}>Обновить</Button>
      </div>
      {busy && <p role="status">Проверяем…</p>}
      {message && <p role="status">{message}</p>}
      {error && !selected && <Notice role="alert" tone="error">{error}</Notice>}
      {!busy && rows?.length === 0 && <p>Заявок нет.</p>}
      {rows?.map(row => <section key={row.id} className={`${styles.box} ${styles.stack}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>{radistLabel(row.kind)}</strong>
          <time dateTime={row.createdAt}>{date.format(new Date(row.createdAt))}</time>
        </div>
        {row.state === 'waiting' && row.companyId ? <>
          <Button aria-expanded={selected === row.id} onClick={() => choose(row.id)}>Компания №{row.companyId}</Button>
          {selected === row.id && error && <Notice role="alert" tone="error">{error}</Notice>}
          {selected === row.id && <Activation row={row} send={load} close={() => choose(null)} />}
        </> : <p>Регистрация не подтверждена. Сверьте результат с Радистом. Привязка недоступна.</p>}
      </section>)}
    </fieldset>
  </div>
}

export default function RadistRequestsContent() {
  const user = useAtomValue(loggedUserAtom)
  if (user?.role !== 'dev' || !radistOwner(user)) return <Notice>{denied}</Notice>
  return <Queue key={user._id} />
}
