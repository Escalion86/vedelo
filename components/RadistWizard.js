'use client'

import { useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import AppButton from '@components/AppButton'
import InputWrapper from '@components/InputWrapper'
import Notice from '@components/Notice'
import { radistAccessDenied, radistRequest } from '@helpers/radistWeb'
import styles from '@layouts/content/CabinetServices.module.css'

const channels = {
  vk_direct: ['ВКонтакте', 'Откройте сканер QR-кодов в приложении ВКонтакте.'],
  telegram: ['Телеграм', 'Откройте Телеграм → Настройки → Устройства → Подключить устройство.'],
  max_personal: ['МАКС', 'Откройте МАКС → Настройки → Устройства → Войти по QR-коду.'],
  whatsapp: ['WhatsApp', 'В меню WhatsApp выберите «Связанные устройства» → «Привязка устройства».'],
}
const panel = `${styles.box} ${styles.stack} [overflow-wrap:anywhere]`
function Button({ primary, ...props }) {
  return <AppButton variant={primary ? 'primary' : 'secondary'}
    className="min-h-11 max-w-full cursor-pointer whitespace-normal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--cabinet-accent)" {...props} />
}

function Field({ label, ...props }) {
  const id = useId()
  return <InputWrapper noMargin fullWidth label={<label className="flex min-h-10 cursor-pointer items-center text-(--cabinet-ink)" htmlFor={id}>{label}</label>}>
    <input id={id} autoComplete="off" required spellCheck={false} autoCapitalize="none"
      className="w-full min-w-0 bg-transparent text-base text-(--cabinet-ink) focus-visible:outline-2 focus-visible:outline-(--cabinet-accent)" {...props} />
  </InputWrapper>
}

function Registration({ act, kind, repeat, back }) {
  const [consent, setConsent] = useState(false)
  const submit = event => {
    event.preventDefault()
    if (!consent) return
    const fields = new FormData(event.currentTarget)
    const values = Object.fromEntries([...fields].map(([key, value]) => [key, value.trim()]))
    setConsent(false)
    void act(repeat ? 'requestAccess' : 'register', { ...values, kind, consent: true })
  }
  return <form className={styles.stack} autoComplete="off" onSubmit={submit}>
    <h3 className={styles.heading}>{channels[kind][0]} · {repeat ? 'Повторный доступ' : 'Заявка на подключение'}</h3>
    <p>У Радиста отдельные тарифы. Проверьте стоимость и лимиты до отправки заявки. Переписка не включится автоматически.</p>
    {repeat ? <p>Запросим доступ к прежней компании без новой регистрации.</p> : <>
      <Field label="Имя и фамилия" name="name" maxLength={255} />
      <Field label="Компания" name="companyName" maxLength={128} />
      <Field label="Электронная почта" name="email" type="email" maxLength={254} />
      <Field label="Телефон" name="phone" type="tel" maxLength={16} placeholder="+ и 10–15 цифр" />
    </>}
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
      <input type="checkbox" required className="size-5 shrink-0 cursor-pointer accent-(--cabinet-primary)" checked={consent} onChange={e => setConsent(e.target.checked)} />
      {repeat ? 'Разрешаю партнёру создать новый ключ для доступа Ведело к прежней компании в Радисте.'
        : 'Соглашаюсь на регистрацию компании в Радисте, передачу Радисту имени, фамилии, названия компании, почты и телефона и создание партнёром ключа для Ведело.'}
    </label>
    <Button primary type="submit" disabled={!consent}>{repeat ? 'Запросить доступ' : 'Отправить заявку'}</Button>
    <Button onClick={back}>Изменить канал</Button>
  </form>
}

export function CompanySetup({ wizard, act, refresh, developer }) {
  const [kind, choose] = useState('')
  const repeat = wizard?.state === 'disconnected'
  const requested = channels[wizard?.requestedKind]?.[0]
  if (wizard?.state === 'waiting' || wizard?.state === 'unknown') return <section className={panel}>
    {wizard.state === 'waiting' ? <>
      <h3 role="status" className={styles.heading}>Заявка на подключение принята</h3>
      <p>{requested && `${requested} · `}Ждём подтверждения от оператора. Статус обновится автоматически.</p>
      <p>Когда доступ будет готов, подтвердите вход в приложение. Другие каналы можно будет добавить без новой заявки.</p>
    </> : <Notice tone="warning">Регистрация не подтверждена. Обратитесь к оператору Ведело для проверки. Не повторяйте регистрацию.</Notice>}
    <Button onClick={() => refresh({ cancelRefetch: false })}>Проверить статус</Button>
  </section>
  const available = repeat ? wizard.canRequestAccess : wizard?.state === 'empty' && wizard.canRegister
  return <section className={panel}>
    {available ? kind ? <Registration kind={kind} act={act} repeat={repeat} back={() => choose('')} /> : <>
      <h3 className={styles.heading}>{repeat ? 'Доступ отключён' : 'Выберите личный канал'}</h3>
      <p>{repeat ? 'Выберите канал для повторного запроса к прежней компании.' : 'Начните с одного приложения. Для всех каналов нужна только одна заявка.'}</p>
      <div className="grid grid-cols-2 gap-2">
        {Object.entries(channels).map(([id, [label]]) => <Button key={id} onClick={() => choose(id)}>{label}</Button>)}
      </div>
    </> : <p>Чтобы получить доступ, обратитесь к оператору Ведело.</p>}
    {developer && wizard?.state === 'empty' && wizard.canBind && <Button onClick={() => act('bindServer')}>Привязать компанию</Button>}
  </section>
}

function Login({ session, run }) {
  const { kind, step, id, qr, qrUntil } = session
  const [name, hint] = channels[kind]
  const code = step === 'code'
  const submit = (event) => {
    event.preventDefault()
    const input = event.currentTarget.elements.namedItem('secret')
    const value = input.value
    input.value = ''
    void run('qrSubmit', { id, [code ? 'code' : 'password']: value })
  }
  const [expired, setExpired] = useState(false)
  useLayoutEffect(() => {
    if (!qrUntil) return
    const timer = setTimeout(() => setExpired(true), Math.max(0, qrUntil - Date.now()))
    return () => clearTimeout(timer)
  }, [qrUntil])
  return <>
    <h3 className={styles.heading}>Вход · {name}</h3>
    {step === 'qr' ? <>
      <p>{hint} Наведите камеру на код с другого устройства. Никому его не пересылайте.</p>
      {!expired && qrUntil && qr?.startsWith('data:image/png;base64,') ? (
        // Временная картинка из прямого ответа. Не отправляем её оптимизатору изображений.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={qr} alt={`QR-код для входа · ${name}`} width={240} height={240}
          className="h-auto w-60 max-w-full self-center rounded-xl p-3" style={{ backgroundColor: 'white' }} />
      ) : <p role="status">Обновляем QR-код…</p>}
    </> : code || step === 'password' ? <form className={styles.stack} onSubmit={submit} autoComplete="off">
      <Field label={code ? 'Код подтверждения ВКонтакте' : 'Пароль двухэтапной проверки'} name="secret" type="password"
        inputMode={code ? 'numeric' : 'text'} pattern={code ? '[0-9]{1,32}' : undefined} maxLength={code ? 32 : 128} />
      <Button primary type="submit">Отправить</Button>
    </form> : <p role="status">Проверяем вход…</p>}
    <Button onClick={() => run('qrCancel', { id })}>Отменить вход</Button>
  </>
}

function failure(error) {
  if (error.code === 'refresh_qr') return 'Код истёк. Подтвердите новый вход.'
  if (error.status === 429) return 'Слишком много запросов. Подождите перед следующей проверкой.'
  if (error.status === 409) return 'Состояние изменилось или время входа истекло. Проверьте список аккаунтов.'
  if ([400, 402, 422].includes(error.status)) return error.message
  return 'Вход не подтверждён. Сверьте состояние подключения, прежде чем продолжать.'
}

export default function RadistWizard({ wizard, sources, refresh, revoke }) {
  const [session, setSession] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const request = useRef(null)
  const pending = wizard.pending || []
  const attempt = kind => pending.find(item => item.kind === kind)
  const available = Object.keys(channels).filter(kind =>
    !sources.some(s => s.kind === kind) || (kind === 'whatsapp' && attempt(kind)?.state === 'login'))

  const [choice, choose] = useState(() => {
    const kind = wizard.requestedKind
    return !wizard.hasSession && available.includes(kind) && !attempt(kind) ? kind : ''
  })

  useLayoutEffect(() => () => request.current?.abort(), [])

  // Ответы входа живут только здесь. В общий список попадает лишь повторное чтение статуса.
  const run = async (action, data = {}) => {
    if (request.current) return
    const controller = new AbortController()
    const { signal } = controller
    request.current = controller
    setBusy(true)
    setError('')
    setSuccess('')
    choose('')
    const kind = data.kind || session?.kind
    try {
      const result = await radistRequest({ action, ...data }, signal)
      if (signal.aborted) return
      const next = result.wizard.session
      setSession(next)
      if (next) return
      const fresh = await refresh()
      if (signal.aborted || fresh.isError || action === 'qrCancel') return
      const status = fresh.data
      if (status.sources.some(s => s.kind === kind) && !status.wizard.pending.some(p => p.kind === kind)) {
        setSuccess(channels[kind][0])
      } else if (action === 'qrResume' && !status.wizard.hasSession) {
        setError('Время входа истекло. Проверьте список аккаунтов.')
      }
    } catch (e) {
      if (signal.aborted) return
      setSession(null)
      if (radistAccessDenied(e)) return revoke()
      setError(failure(e))
      await refresh()
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(false)
      }
    }
  }

  const expire = useEffectEvent(() => {
    request.current?.abort()
    request.current = null
    setSession(null)
    setBusy(false)
    setError('Время входа истекло. Начните вход заново.')
    void refresh()
  })
  const poll = useEffectEvent(() => {
    if (session.until <= Date.now()) expire()
    else if (!document.hidden && ['qr', 'checking'].includes(session.step)) {
      void run('qrPoll', { id: session.id })
    }
  })
  useLayoutEffect(() => {
    if (!session) return
    const deadline = setTimeout(expire, Math.max(0, session.until - Date.now()))
    let hidden = document.hidden
    const timer = !hidden && ['qr', 'checking'].includes(session.step)
      ? setTimeout(poll, session.kind === 'vk_direct' ? 3000 : 5000) : null
    const visibility = () => {
      if (hidden === document.hidden) return
      hidden = document.hidden
      clearTimeout(timer)
      if (!hidden) poll()
    }
    document.addEventListener('visibilitychange', visibility)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      clearTimeout(deadline)
      clearTimeout(timer)
    }
  }, [session])

  const checks = pending.filter(p => p.state !== 'login')
  if (!available.length && !checks.length && !session && !wizard.hasSession && !success && !error && !busy) return null
  return <fieldset className={panel} disabled={busy} aria-busy={busy}>
    {error && <Notice role="alert" tone="error">{error}</Notice>}
    {success && <p role="status">{success}: аккаунт добавлен. Настройте правила ниже и нажмите «Сохранить и включить».</p>}
    {session ? <Login key={`${session.id}:${session.qrUntil}`} session={session} run={run} />
      : busy ? <p role="status">Проверяем состояние…</p>
      : wizard.hasSession ? <>
        <p>Вход не завершён. Продолжите его, чтобы проверить или отменить подключение.</p>
        <Button primary onClick={() => run('qrResume')}>Возобновить вход</Button>
      </> : available.includes(choice) ? <>
        <h3 className={styles.heading}>{channels[choice][0]} · личный аккаунт</h3>
        <p>Радист получит доступ к переписке. Проверьте тариф и лимит подключений: сервис оплачивается отдельно.</p>
        {choice === 'whatsapp' && <Notice tone="warning">{attempt(choice) ? 'Продолжим вход в уже созданное подключение WhatsApp.' : 'Ещё до входа Радист создаст отдельное подключение WhatsApp.'} Отмена входа не удаляет подключение и не останавливает оплату.</Notice>}
        <Button primary onClick={() => run('qrStart', { kind: choice, confirmed: true })}>Подтвердить подключение</Button>
        <Button onClick={() => choose('')}>{wizard.requestedKind ? 'Выбрать другой канал' : 'Назад'}</Button>
      </> : <>
        {available.length > 0 && <>
          <h3 className={styles.heading}>Добавить личный аккаунт</h3>
          <p className={styles.note}>Выберите приложение. Для ВКонтакте нужен личный профиль, не сообщество. Для WhatsApp — обычный аккаунт.</p>
          <div className="grid grid-cols-2 gap-2">
            {available.filter(kind => !attempt(kind) || attempt(kind).state === 'login').map(kind =>
              <Button key={kind} onClick={() => { choose(kind); setSuccess(''); setError('') }}>
                {attempt(kind) ? 'Продолжить вход · ' : ''}{channels[kind][0]}
              </Button>)}
          </div>
        </>}
        {checks.map(({ kind, state }) => <div key={kind} className={styles.stack}>
          <p>{channels[kind][0]}: {state === 'unknown' ? 'создание не подтверждено. Если проверка не поможет, обратитесь к оператору.' : 'ожидаем появления аккаунта в Радисте.'}</p>
          <Button onClick={() => run('qrCheck', { kind })}>Проверить источник</Button>
        </div>)}
      </>}
  </fieldset>
}
