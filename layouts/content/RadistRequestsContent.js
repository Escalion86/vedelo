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

const states = {
  linking: 'Ожидает закрепления', review: 'На согласовании', waiting: 'Требуется ключ',
  active: 'Активировано', rejected: 'Отказано',
}
const reasons = {
  ownership: 'Не подтверждены права на компанию',
  partner: 'Не согласована смена партнёра',
  details: 'Проверьте номер компании',
}
const partnerFields = {
  fullName: { label: 'ФИО партнёра в творительном падеже', maxLength: 180 },
  partnerName: { label: 'Имя партнёра', maxLength: 128 },
  promoCode: { label: 'Промокод', maxLength: 64 },
}
const control = 'w-full min-w-0 min-h-10 bg-transparent text-base text-(--cabinet-ink) focus-visible:outline-2 focus-visible:outline-(--cabinet-accent)'

function Field({ label, children, ...props }) {
  const id = useId()
  return <InputWrapper fullWidth noMargin wrapperClassName="min-w-0"
    label={<label className="flex min-h-10 cursor-pointer items-center text-(--cabinet-ink)" htmlFor={id}>{label}</label>}>
    {children ? <select id={id} required className={`${control} cursor-pointer`} {...props}>{children}</select> :
      <input id={id} required autoComplete="off" spellCheck={false} className={control} {...props} />}
  </InputWrapper>
}

function Partner({ partner, send }) {
  const submit = event => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const fields = Object.fromEntries(Object.keys(partnerFields).map(key => [key, data.get(key).trim()]))
    void send({ action: 'savePartner', ...fields })
  }
  return <form className={`${styles.box} ${styles.stack}`} onSubmit={submit} autoComplete="off">
    <p>Эти данные попадут в обращение клиента в поддержку Радиста. Укажите полное ФИО для фразы «работаю с партнёром …».</p>
    {Object.entries(partnerFields).map(([name, props]) =>
      <Field key={name} name={name} {...props} defaultValue={partner?.[name] || ''} pattern=".*\S.*" />)}
    <Button type="submit" variant="primary">Сохранить реквизиты</Button>
  </form>
}

function Decisions({ row, send }) {
  const decide = (state, fields) => send({ action: 'decision', id: row.id, from: row.state, state, ...fields })
  const confirm = event => {
    event.preventDefault()
    const input = event.currentTarget.elements.reference
    const reference = input.value.trim()
    input.value = ''
    if (reference) void decide('waiting', { reference })
  }
  const reject = event => {
    event.preventDefault()
    const reason = event.currentTarget.elements.reason.value
    if (Object.hasOwn(reasons, reason)) void decide('rejected', { reason })
  }
  return <>
    {row.state !== 'waiting' && <form className={styles.stack} onSubmit={confirm} autoComplete="off">
      <p>Сверьте компанию №{row.companyId}, владельца и код из обращения напрямую с поддержкой Радиста. Слов клиента недостаточно. Без подтверждения поддержки не выдавайте ключ.</p>
      <Field label="Код заявки от поддержки" name="reference" type="password" pattern="[a-f0-9]{12}" title="12 символов: цифры и латинские буквы от a до f" />
      <Button type="submit" variant="primary">Подтвердить закрепление</Button>
      {row.state === 'linking' && <Button onClick={() => decide('review')}>Передать на согласование</Button>}
    </form>}
    <form className={styles.stack} onSubmit={reject} autoComplete="off">
      <Field label="Причина отказа" name="reason" defaultValue="">
        <option value="" disabled>Выберите причину</option>
        {Object.entries(reasons).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Field>
      <Button type="submit">Отклонить заявку</Button>
    </form>
  </>
}

function Summary({ row }) {
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>{radistLabel(row.kind)}</strong>
      <time dateTime={row.createdAt}>{date.format(new Date(row.createdAt))}</time>
    </div>
    {row.existing && <p>Действующий кабинет</p>}
    <strong>{states[row.state]}</strong>
  </>
}

async function request(signal, payload) {
  const response = await fetch('/api/admin/radist-requests', {
    signal, cache: 'no-store', redirect: 'error',
    ...(payload ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
  })
  const result = await response.json().catch(() => null)
  const flag = payload?.action === 'decision' ? 'updated' : payload?.action === 'savePartner' ? 'saved' : 'activated'
  if (!response.ok || !result?.success || !(payload ? result.data?.[flag] === true : Array.isArray(result.data?.requests))) {
    throw new Error('Нет подтверждения', { cause: response.status })
  }
  return result.data
}

function confirmed(data, payload) {
  if (payload.action === 'savePartner') return Object.keys(partnerFields).every(key => data.partner?.[key] === payload[key])
  const state = payload.state || 'active'
  const list = ['active', 'rejected'].includes(state) ? data.completed : data.requests
  return list?.some(row => row.id === payload.id && row.state === state &&
    (state !== 'rejected' || row.reason === payload.reason))
}

function Queue() {
  const [data, setData] = useState(null)
  const rows = data?.requests
  const [settings, setSettings] = useState(false)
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
  const load = async (payload, previous) => {
    if (lock.current) return
    const controller = new AbortController()
    lock.current = controller
    const { signal } = controller
    setBusy(true)
    setError('')
    setMessage('')
    let failure = ''
    try {
      if (payload) {
        try {
          await request(signal, payload)
          if (signal.aborted) return
        } catch (e) {
          if (signal.aborted || [401, 403].includes(e.cause)) throw e
          if (e.cause === 409) failure = 'Заявка изменилась. Сверьте обновлённый список.'
          else if ([400, 422].includes(e.cause)) {
            if (payload.action === 'savePartner') failure = 'Проверьте ФИО, имя партнёра и промокод.'
            else if (payload.state === 'waiting') failure = 'Проверьте номер компании и код заявки у поддержки Радиста.'
            else if (payload.action === 'decision') failure = 'Проверьте статус заявки и причину отказа.'
            else failure = 'Проверьте компанию и введите подходящий ключ заново.'
          } else failure = 'Ответ не подтверждён. Сверьте обновлённый список перед повтором.'
        }
      }
      const fresh = await request(signal)
      if (signal.aborted) return
      setData(fresh)
      if (!payload) {
        select(null)
        setSettings(false)
      } else {
        if (!previous || !fresh.requests.some(row => row.id === previous.id && row.state === previous.state && row.companyId === previous.companyId)) select(null)
        if (failure) setError(failure)
        else if (!confirmed(fresh, payload)) setError('Результат не подтверждён. Сверьте обновлённые данные.')
        else if (payload.action === 'savePartner') {
          setSettings(false)
          setMessage('Реквизиты сохранены.')
        } else setMessage(payload.action === 'decision' ? 'Статус заявки обновлён.' : 'Компания привязана.')
      }
    } catch (e) {
      if (signal.aborted) return
      setData(null)
      setSettings(false)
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
      {data && <>
        <Button aria-expanded={settings} onClick={() => { choose(null); setSettings(!settings) }}>Настройки партнёра</Button>
        {settings && <Partner partner={data.partner} send={load} />}
        {data.partner === null && <p>Заполните реквизиты партнёра, чтобы клиенты могли подключить действующий кабинет.</p>}
      </>}
      {!busy && rows?.length === 0 && <p>Заявок нет.</p>}
      {rows?.map(row => <section key={row.id} className={`${styles.box} ${styles.stack}`}>
        <Summary row={row} />
        {row.companyId && (row.state === 'waiting' || (row.existing && ['linking', 'review'].includes(row.state))) ? <>
          <Button aria-expanded={selected === row.id} onClick={() => { setSettings(false); choose(selected === row.id ? null : row.id) }}>Компания №{row.companyId}</Button>
          {selected === row.id && error && <Notice role="alert" tone="error">{error}</Notice>}
          {selected === row.id && row.state === 'waiting' && <Activation row={row} send={payload => load(payload, row)} close={() => choose(null)} />}
          {selected === row.id && row.existing && <Decisions row={row} send={payload => load(payload, row)} />}
        </> : <p>Регистрация не подтверждена. Сверьте результат с Радистом. Привязка недоступна.</p>}
      </section>)}
      {data?.completed?.length > 0 && <h2 className={styles.heading}>Завершённые заявки · {data.completed.length}</h2>}
      {data?.completed?.map(row => <section key={row.id} className={`${styles.box} ${styles.stack}`}>
        <Summary row={row} />
        <p>Компания №{row.companyId}</p>
        {row.state === 'rejected' && <p>{reasons[row.reason]}</p>}
      </section>)}
    </fieldset>
  </div>
}

export default function RadistRequestsContent() {
  const user = useAtomValue(loggedUserAtom)
  if (user?.role !== 'dev' || !radistOwner(user)) return <Notice>{denied}</Notice>
  return <Queue key={user._id} />
}
