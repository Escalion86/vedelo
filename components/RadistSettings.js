'use client'

import { useId, useLayoutEffect, useRef, useState } from 'react'
import RadistWizard, { CompanySetup } from './RadistWizard'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import useRadistAccess from '@helpers/useRadistAccess'
import { accountLabel, radistAccessDenied as denied, radistRequest, radistSettingsKey, supportedRadist } from '@helpers/radistWeb'
import { queryKeys } from '@helpers/queryKeys'
import useSnackbar from '@helpers/useSnackbar'
import AppButton from '@components/AppButton'
import IntegrationSuccess from '@components/IntegrationSuccess'
import ClipboardActionButton from '@components/ClipboardActionButton'
import Notice from '@components/Notice'
import styles from '@layouts/content/CabinetServices.module.css'

const activeSource = (source) => source.active && !source.pending && !source.missing
const inProgress = state => ['linking', 'review', 'waiting'].includes(state)
const requestLabels = {
  linking: 'Ожидает закрепления', review: 'На согласовании', waiting: 'Требуется ключ',
  rejected: 'Отказано', unknown: 'Проверить регистрацию',
}

export function useRadistStatus(user) {
  const allowed = useRadistAccess(user)
  const queryKey = radistSettingsKey(allowed ? user._id : null)
  const query = useQuery({
    queryKey,
    enabled: allowed,
    queryFn: ({ signal }) => radistRequest(null, signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchInterval: q => inProgress(q.state.data?.wizard?.state) && !denied(q.state.error) ? 30000 : false,
  })
  const state = query.data?.wizard?.state
  const waiting = inProgress(state)
  const { refetch } = query
  useLayoutEffect(() => {
    if (!allowed || !waiting || denied(query.error)) return
    const check = () => { if (!document.hidden) void refetch({ cancelRefetch: false }) }
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [allowed, waiting, refetch, query.error])
  // Отказ при действии в панели не меняет последний успешный ответ в кэше каталога.
  const [revokedAt, setRevokedAt] = useState(null)
  const unavailable = query.isError || denied(query.error) ||
    (revokedAt !== null && revokedAt.userId === user?._id && revokedAt.updatedAt === query.dataUpdatedAt)
  const sources = (query.data?.sources || []).filter(supportedRadist)
  const activeKinds = !allowed || unavailable ? [] : [...new Set(sources.filter(activeSource).map(s => s.kind))]
  const connected = activeKinds.length > 0
  const needsCheck = sources.some((s) => s.pending || s.missing)
  return {
    allowed, queryKey, query, connected, activeKinds, developer: user?.role === 'dev',
    onAccessDenied: () => setRevokedAt({ userId: user?._id, updatedAt: query.dataUpdatedAt }),
    warning: unavailable || Boolean(requestLabels[state]) || needsCheck || Boolean(query.data?.configured && !connected),
    reason: unavailable ? 'Проверить доступ' : requestLabels[state] || (needsCheck ? 'Проверить подключение' : 'Настроить аккаунты'),
  }
}

export function RadistGuide() {
  return (
    <ol className="list-decimal space-y-3 pl-5">
      <li>Сначала выберите приложение. Для новой компании заполните форму и подтвердите согласие. Оператор оформит доступ для всех каналов по одной заявке. После отключения запросите доступ повторно без новой регистрации.</li>
      <li>Если кабинет уже есть, укажите номер компании и отправьте подготовленное обращение в поддержку Радиста. Затем подтвердите отправку в Ведело. Номер сам по себе не даёт доступа.</li>
      <li>Радист — отдельный сервис. Проверьте стоимость, лимит подключений и срок пробного периода до подтверждения. Нужны права на подключения, сообщения и вебхуки. Для поиска по телефону нужен доступ к контактам.</li>
      <li>Выберите личный профиль ВКонтакте, Телеграм, МАКС или обычный WhatsApp. Сообщества, боты и WhatsApp Business API не поддерживаются. Для WhatsApp отдельное подключение создаётся ещё до входа.</li>
      <li>Подтвердите подключение и отсканируйте код в выбранном приложении. Если открыли Ведело на телефоне, покажите код на другом своём устройстве через «Возобновить вход». Никому не передавайте код и пароль.</li>
      <li>Настройте и включите каждый нужный аккаунт отдельно. Для личного аккаунта по умолчанию сохраняется переписка с известными клиентами, для рабочего — также неразобранные диалоги. Автосоздание выключено в обоих наборах.</li>
      <li>В шапке окна «Диалог с клиентом» откройте меню «⋮» и выберите «Добавить существующую переписку». Диалоги без клиента открываются в «Переписки → Неразобранные». Авито позволяет отвечать только в чате объявления.</li>
      <li>Проверьте входящие и нужный аккаунт ответа на согласованном тестовом диалоге. Подтверждённое подключение не гарантирует доставку. Если ответ не подтверждён, сначала сверяйте историю.</li>
      <li>«Отключить аккаунт» останавливает обмен и сохраняет историю. Отмена входа и отключение в Ведело не удаляют подключение и не отменяют оплату в Радисте. Для удаления обратитесь в поддержку Радиста.</li>
    </ol>
  )
}

const Button = ({ primary, children, ...props }) => (
  <AppButton variant={primary ? 'primary' : 'secondary'} className="min-h-11 max-w-full whitespace-normal" {...props}>{children}</AppButton>
)

function Connect({ act }) {
  const key = useRef(null)
  const keyId = useId()
  const snackbar = useSnackbar()
  const [pasting, setPasting] = useState(false)
  const [companies, setCompanies] = useState([])
  const pasteKey = async () => {
    const input = key.current
    const previous = input.value
    setPasting(true)
    try {
      const text = (await navigator.clipboard.readText()).trim()
      if (key.current !== input || input.matches(':disabled') || input.value !== previous) return
      if (!text) return snackbar.info('Буфер обмена пуст')
      input.value = text
      setCompanies([])
    } catch {
      if (key.current === input) snackbar.error('Не удалось прочитать буфер обмена. Вставьте ключ вручную')
    } finally {
      setPasting(false)
    }
  }
  const connect = async (companyId) => {
    const result = await act('connect', { apiKey: key.current.value.trim(), companyId })
    if (result?.companies) setCompanies(result.companies)
    else if (result?.configured && key.current) key.current.value = ''
  }
  return (
    <form className={styles.box + ' ' + styles.stack} onSubmit={(e) => { e.preventDefault(); if (!companies.length) void connect() }}>
      <div className="flex flex-col gap-2 font-semibold">
        <label htmlFor={keyId}>Ключ API Радиста</label>
        <div className="relative flex min-w-0">
          <input id={keyId} required type="password" autoComplete="off" ref={key} spellCheck={false}
            onChange={() => setCompanies([])} className={styles.integrationSearch + ' ' + styles.radistKey} placeholder="Вставьте ключ" />
          <div className="absolute inset-y-0 right-1 flex items-center">
            <ClipboardActionButton action="paste" title="Вставить ключ Радиста" onClick={pasteKey} large disabled={pasting} loading={pasting} />
          </div>
        </div>
      </div>
      <p className={styles.note}>Ключ хранится на сервере в зашифрованном виде. Подключение само по себе не импортирует переписку.</p>
      {companies.length ? (
        <div className={styles.stack}>
          <b>Выберите компанию в Радисте</b>
          {companies.map((id) => <Button key={id} onClick={() => connect(id)}>Компания №{id}</Button>)}
        </div>
      ) : <Button primary type="submit">Подключить</Button>}
    </form>
  )
}

const presetRules = (preset = 'personal') => ({
  preset, autoClient: false, autoLead: false, keepUnknown: preset === 'work', allowReply: true, history: true,
  notify: preset === 'work' ? 'all' : 'clients',
})
const flags = {
  autoClient: 'Создавать клиента автоматически',
  autoLead: 'Создавать заявку автоматически',
  keepUnknown: 'Сохранять диалоги неизвестных',
  allowReply: 'Разрешить ответы из Ведело',
  history: 'Загружать историю',
}
const notifications = { all: 'От всех', clients: 'Только от клиентов', unknown: 'Только от неизвестных', none: 'Не уведомлять' }

const unknownChatsSummary = ({ autoClient, autoLead, keepUnknown }) => {
  if (keepUnknown) return 'новые диалоги с неизвестными контактами сохраняются'
  const actions = [autoClient && 'клиента', autoLead && 'заявки'].filter(Boolean)
  return actions.length
    ? `новые диалоги с неизвестными контактами сохраняются при автоматическом создании ${actions.join(' или ')}`
    : 'новые диалоги неизвестных контактов не сохраняются'
}

function Source({ source, act }) {
  const [draft, setDraft] = useState(null)
  const [confirm, setConfirm] = useState('')
  const [conflict, setConflict] = useState(false)
  const formId = useId()
  const label = accountLabel(source)
  const active = activeSource(source)
  const updates = { source: source.id }
  const save = async (switchDirect) => {
    if (!active && !switchDirect && (source.directConflict || conflict)) {
      setConfirm('switch')
      return
    }
    const result = await act(active ? 'rules' : 'enable', {
      ...updates, rules: draft, ...(switchDirect ? { switchDirect: true } : {}),
    }, (error, fresh) => {
      // 409 бывает и при других ошибках. Подтверждаем переход только если сервер сообщил о конфликте подключения.
      if (!switchDirect && !active && error.status === 409 && (
        fresh?.sources?.some((item) => item.id === source.id && item.directConflict) ||
        /прям[а-яё]*\s+(подключ|интеграци)/i.test(error.message)
      )) {
        setConflict(true)
        setConfirm('switch')
      }
    })
    if (!result) return
    const saved = result.sources?.find((item) => item.id === source.id)
    if (saved?.rules) setDraft(null)
    setConflict(false)
    setConfirm('')
  }
  const rules = draft ?? source.rules
  return (
    <section className={styles.box + ' ' + styles.stack + ' min-w-0 [overflow-wrap:anywhere]'} aria-label={label}>
      <div className={styles.radistAccountHeader}>
        <h3 className={styles.heading}>{label}</h3>
        {active ? <IntegrationSuccess label="Включён" /> : (
          <span className={styles.badge} data-tone="quiet">
            {source.missing || source.pending ? 'Проверить' : 'Выключен'}
          </span>
        )}
      </div>
      {rules ? (
        <p className={styles.note}>{draft && 'После сохранения: '}{[
          rules.preset === 'work' ? 'Рабочий' : 'Личный',
          rules.autoClient && 'автоматическое создание клиента', rules.autoLead && 'автоматическое создание заявки',
          unknownChatsSummary(rules),
          rules.allowReply ? 'можно отвечать' : 'только чтение',
          rules.history ? 'с историей' : 'без загрузки истории',
          notifications[rules.notify],
        ].filter(Boolean).join(' · ')}</p>
      ) : active && <p className={styles.note}>Прежний режим: только ранее выбранные чаты, пока вы не сохраните правила.</p>}
      {source.missing && <Notice tone="warning">Аккаунт не найден в Радисте. Проверьте подключение.</Notice>}
      {(source.directConflict || conflict) && !active && <p className={styles.note}>Найдена прямая интеграция. Переход потребует отдельного подтверждения.</p>}
      {source.switched && <p className={styles.note}>Прежние сообщения доступны в карточках. Прямой обмен остановлен.</p>}
      {confirm === 'switch' && (
        <Notice tone="warning">
          <p>Перейти на Радист для аккаунта «{label}»? Прямой обмен остановится, прежние сообщения останутся в Ведело.</p>
          <div className={styles.bar}>
            <Button primary onClick={() => save(true)}>Подтвердить переход</Button>
            <Button onClick={() => setConfirm('')}>Отмена перехода</Button>
          </div>
        </Notice>
      )}
      {confirm === 'disable' && (
        <Notice tone="warning">
          <p>{source.switched ? 'Отключить обмен через Радист и вернуть прежний способ подключения?' : 'Остановить обмен для этого аккаунта?'} История останется в карточках.</p>
          <div className={styles.bar}>
            <Button variant="danger" onClick={async () => { if (await act('disable', updates)) { setConfirm(''); setDraft(null) } }}>Отключить канал</Button>
            <Button onClick={() => setConfirm('')}>Отмена</Button>
          </div>
        </Notice>
      )}
      {draft && !confirm && <div id={formId} className={styles.stack}>
        <label className="flex flex-col gap-1">Тип аккаунта
          <select className={styles.integrationSearch + ' cursor-pointer'} value={draft.preset} onChange={(e) => setDraft(presetRules(e.target.value))}>
            <option value="personal">Личный</option><option value="work">Рабочий</option>
          </select>
        </label>
        <div>
          {Object.entries(flags).map(([field, title]) => (
            <label key={field} className="flex min-h-11 cursor-pointer items-center gap-3 py-1">
              <input type="checkbox" className="h-5 w-5 shrink-0 accent-(--cabinet-primary)" checked={!!draft[field]}
                onChange={(e) => setDraft({ ...draft, [field]: e.target.checked })} />{title}
            </label>
          ))}
        </div>
        <label className="flex flex-col gap-1">Уведомления о новых сообщениях
          <select className={styles.integrationSearch + ' cursor-pointer'} value={draft.notify} onChange={(e) => setDraft({ ...draft, notify: e.target.value })}>
            {Object.entries(notifications).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>
        <div className={styles.bar}>
          <Button primary onClick={() => save(false)}>{active ? 'Сохранить правила' : 'Сохранить и включить'}</Button>
          <Button onClick={() => setDraft(null)}>Отмена</Button>
        </div>
      </div>}
      {!draft && !confirm && <div className={styles.bar}>
        {!source.missing && <Button aria-expanded={false} aria-controls={formId} onClick={() => setDraft(rules ? { ...rules } : presetRules())}>Настроить аккаунт</Button>}
        {(source.active || source.pending || source.switched) && <Button onClick={() => setConfirm('disable')}>{source.switched ? 'Вернуть прямое подключение' : 'Отключить аккаунт'}</Button>}
      </div>}
    </section>
  )
}

export default function RadistSettings({ status }) {
  if (!status.allowed) return null
  return <SettingsPanel key={`${status.queryKey[1]}:${status.developer}`} status={status} />
}

const stopped = (data) => data?.configured && data.sources?.every(s => s.active === false) &&
  data.threads?.every(t => t.active === false)

function SettingsPanel({ status }) {
  const { query, queryKey, developer } = status
  const cache = useQueryClient()
  const lock = useRef(null)
  const [revoked, setRevoked] = useState(false)
  const revoke = () => {
    setRevoked(true)
    status.onAccessDenied?.()
  }
  const [service, setService] = useState(false)
  // Каталог остаётся смонтированным после закрытия панели. Сеанс в его кэше не хранится.
  const [checking, setChecking] = useState(Boolean(query.data?.wizard))
  const { refetch } = query
  useLayoutEffect(() => {
    if (checking) void refetch().finally(() => setChecking(false))
    return () => lock.current?.abort()
  }, [checking, refetch])
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const act = async (action, options = {}, onError) => {
    if (lock.current) return
    const request = new AbortController()
    lock.current = request
    setBusy(true)
    setError('')
    setNote('')
    try {
      await cache.cancelQueries({ queryKey })
      if (request.signal.aborted) return
      const result = await radistRequest({ action, ...options }, request.signal)
      if (request.signal.aborted) return
      if (action === 'linkExisting') {
        const fresh = await query.refetch()
        if (request.signal.aborted || fresh.isError) return
        if (fresh.data?.wizard?.state === 'rejected') onError?.()
        if (fresh.data?.wizard?.state === 'empty') setError('Заявка не подтверждена. Проверьте состояние подключения.')
        return
      }
      if (result.configured !== undefined) {
        cache.setQueryData(queryKey, result)
        void cache.invalidateQueries({ queryKey: queryKeys.messengerSummary })
        setConfirm(false)
        setService(false)
      }
      if (action === 'refresh') setNote('Проверка завершена. Состояние указано у каждого аккаунта.')
      return result
    } catch (e) {
      if (request.signal.aborted) return
      if (denied(e)) return revoke()
      const fresh = await query.refetch()
      if (request.signal.aborted) return
      if (action === 'disconnect') setConfirm(fresh.isSuccess && stopped(fresh.data) ? 'stopped' : true)
      if (action === 'linkExisting') {
        if (fresh.isError || !['empty', 'rejected'].includes(fresh.data?.wizard?.state)) return
        onError?.(e)
        return
      }
      if (action === 'register' || action === 'requestAccess') {
        if (inProgress(fresh.data?.wizard?.state) || ['unknown', 'ready'].includes(fresh.data?.wizard?.state)) return
        if (e.code === 'email_exists' && onError) return onError(e)
        setError(e.code === 'email_exists' ? 'Почта уже занята. Уточните привязку у оператора.'
          : e.status === 400 ? 'Проверьте данные заявки и согласие.'
          : 'Не удалось подтвердить заявку. Проверьте состояние подключения перед повтором.')
        return
      }
      setError(e instanceof TypeError ? 'Нет связи с Ведело. Проверьте настройки перед повтором.' : e.message)
      if (!request.signal.aborted) onError?.(e, fresh.data)
    } finally {
      lock.current = null
      setBusy(false)
    }
  }
  if (revoked || denied(query.error)) return <Notice role="alert" tone="error">Доступ к Радисту закрыт. Проверьте права и обновите страницу.</Notice>
  const retry = query.isError && (
    <div className={styles.stack}>
      <Notice role="alert" tone="error">Настройки Радиста недоступны.</Notice>
      <Button disabled={query.isFetching || busy} onClick={() => query.refetch({ cancelRefetch: false })}>Повторить загрузку</Button>
    </div>
  )
  if (checking || !query.data) return retry || <p role="status">Проверяем подключение…</p>
  const { configured, sources = [], wizard } = query.data
  // При сбое сверки сохраняем только форму заявки в DOM, без копии полей в кэше.
  if (retry && (configured || !['empty', 'disconnected'].includes(wizard?.state))) return retry
  const accounts = sources.filter(supportedRadist)
  const verifying = configured && query.isFetching
  const allowService = !retry && developer && (!wizard || wizard.state === 'empty')
  return <>
    {retry}
    {verifying && <p role="status">Проверяем подключение…</p>}
    <fieldset disabled={busy || query.isError || verifying} aria-busy={busy || verifying} className={(retry || verifying ? 'hidden' : styles.stack) + ' min-w-0 [--tile:var(--cabinet-paper)]'}>
      {configured && <p className={styles.note}>Правила действуют отдельно для каждого аккаунта. Рабочие чаты открываются в карточках клиентов, непривязанные — в разделе «Переписки».</p>}
      {error && <Notice role="alert" tone="error">{error}</Notice>}
      {(busy || note) && <p role="status" className={styles.note}>{busy ? 'Обновляем…' : note}</p>}
      {!configured ? <>
        <CompanySetup key={wizard?.state} developer={developer} wizard={wizard} act={act} refresh={query.refetch} revoke={revoke} />
        {allowService && <Button aria-expanded={service} onClick={() => setService(!service)}>Служебная привязка</Button>}
        {allowService && service && <Connect act={act} />}
      </> : <>
        {wizard?.canStart ? <RadistWizard key={wizard.companyId} wizard={wizard} sources={sources} refresh={query.refetch} revoke={revoke} />
          : wizard && <Notice tone="warning">В компании партнёра новые подключения запрещены. Действующие аккаунты доступны ниже.</Notice>}
        {!accounts.length && <p className={styles.note}>Пока нет доступных аккаунтов.</p>}
        {accounts.map((source) => <Source key={source.id} source={source} act={act} />)}
        {confirm ? <div className={styles.box + ' ' + styles.stack}>
          <p>Отключить доступ и подписки Ведело? Уже загруженная история останется в чате клиента.</p>
          <div className={styles.bar}>
            <Button variant="danger" onClick={() => act('disconnect')}>Удалить подключение</Button>
            <Button onClick={() => setConfirm(false)}>Отмена</Button>
          </div>
          {error && confirm === 'stopped' && stopped(query.data) && <>
            <Notice tone="warning">Приём в Ведело остановлен. Удаление подписок в Радисте не подтверждено. Обратитесь к оператору для проверки.</Notice>
            <Button onClick={() => act('forget', { confirmed: true })}>Удалить связь только из Ведело</Button>
          </>}
        </div> : <div className={styles.bar}>
          <Button onClick={() => act('refresh')}>Проверить подключение</Button>
          <Button onClick={() => setConfirm(true)}>Отключить Радист</Button>
        </div>}
      </>}
    </fieldset>
  </>
}
