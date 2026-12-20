'use client'

import { useId, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import { useClientsQuery } from '@helpers/useClientsQuery'
import { queryKeys } from '@helpers/queryKeys'
import getPersonFullName from '@helpers/getPersonFullName'
import { radistLabel, radistOwner } from '@helpers/radistAccess'
import useSnackbar from '@helpers/useSnackbar'
import AppButton from '@components/AppButton'
import ClipboardActionButton from '@components/ClipboardActionButton'
import Notice from '@components/Notice'
import { ServiceRow } from '@layouts/content/CabinetServices'
import styles from '@layouts/content/CabinetServices.module.css'

async function request(payload, signal) {
  const response = await fetch('/api/integrations/radist', {
    cache: 'no-store',
    redirect: 'error',
    signal,
    ...(payload
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      : {}),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.success)
    throw new Error(
      result?.error?.message ||
        'Ведело не получило подтверждение. Проверьте подключение.'
    )
  return result.data
}
export function useRadistStatus(user) {
  const allowed = radistOwner(user)
  const queryKey = ['radist-settings', allowed ? String(user._id) : null]
  const query = useQuery({
    queryKey,
    enabled: allowed,
    queryFn: ({ signal }) => request(null, signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
  const data = query.data
  const active = data?.sources.some((s) => s.active)
  const warning =
    query.isError ||
    (data?.configured &&
      (!active ||
        data.sources.some((s) => s.pending) ||
        !data.threads.some((t) => t.active)))
  const reason = query.isError
    ? 'Проверить доступ'
    : data?.sources.some((s) => s.pending)
      ? 'Проверить подписку'
      : active
        ? 'Выбрать рабочие чаты'
        : 'Включить личный ВК или МАКС'
  return {
    allowed,
    queryKey,
    query,
    connected: !!active,
    warning: !!warning,
    reason,
  }
}

export function RadistGuide() {
  return (
    <ol className="list-decimal space-y-3 pl-5">
      <li>
        В Радисте откройте «Подключения». Подключите «VK Мессенджер» для личного
        ВК или «MAX» для личного МАКС. Проверьте входящие в разделе чатов.
        Тарифы и пробный период определяет Радист.
      </li>
      <li>
        В «Настройках» Радиста откройте «Интеграции» → «API». Разрешите доступ к
        подключениям, сообщениям и вебхукам. Включите интеграцию и скопируйте
        ключ. Номер интеграции вместо ключа не подходит.
      </li>
      <li>
        Вставьте ключ в Ведело и нажмите «Подключить». Если компаний несколько,
        выберите нужную. Включите нужный аккаунт. Адрес для уведомлений Ведело
        зарегистрирует самостоятельно.
      </li>
      <li>
        Нажмите «Выбрать чат». Найдите собеседника и привяжите его к клиенту или
        создайте карточку. Без выбора чата Ведело не сохраняет переписку. Группы
        и боты не подключаются.
      </li>
      <li>
        По умолчанию доступны только новые сообщения и только чтение. Отдельно
        можно разрешить ответы, создать черновик при следующем входящем или
        вручную загрузить последние 20 сообщений.
      </li>
      <li>
        Попросите собеседника написать вам. Откройте чат клиента в Ведело и
        обновите сообщения. Если включены ответы, убедитесь, что выбран нужный
        канал. При сомнении проверьте отправку в мессенджере до повтора.
      </li>
      <li>
        «Пауза» останавливает один чат. «Отключить Радист» удаляет подписки
        Ведело и сохранённый ключ, но оставляет импортированную историю. Чтобы
        сменить ключ, сначала отключите Радист в Ведело.
      </li>
    </ol>
  )
}

const Button = ({ primary, children, ...props }) => (
  <AppButton
    variant={primary ? 'primary' : 'secondary'}
    className="min-h-11 max-w-full whitespace-normal"
    {...props}
  >
    {children}
  </AppButton>
)
const Check = ({ children, value, onChange }) => (
  <label className="flex min-h-11 cursor-pointer items-center gap-3 py-1">
    <input
      type="checkbox"
      className="h-5 w-5 shrink-0 accent-(--cabinet-primary)"
      checked={!!value}
      onChange={(e) => onChange(e.target.checked)}
    />
    {children}
  </label>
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
      if (!text) {
        snackbar.info('Буфер обмена пуст')
        return
      }
      input.value = text
      setCompanies([])
    } catch {
      snackbar.error('Не удалось прочитать буфер обмена. Вставьте ключ вручную')
    } finally {
      setPasting(false)
    }
  }
  const connect = async (companyId) => {
    const result = await act('connect', {
      apiKey: key.current.value.trim(),
      companyId,
    })
    if (result?.companies) setCompanies(result.companies)
    else if (key.current) key.current.value = ''
  }
  return (
    <form
      className={styles.box + ' ' + styles.stack}
      onSubmit={(e) => {
        e.preventDefault()
        if (!companies.length) connect()
      }}
    >
      <div className="flex flex-col gap-2 font-semibold">
        <label htmlFor={keyId}>Ключ API Радиста</label>
        <div className="relative flex min-w-0">
          <input
            id={keyId}
            required
            type="password"
            autoComplete="off"
            ref={key}
            spellCheck={false}
            onChange={() => setCompanies([])}
            className={styles.integrationSearch + ' ' + styles.radistKey}
            placeholder="Вставьте ключ"
          />
          <div className="absolute inset-y-0 right-1 flex items-center">
            <ClipboardActionButton
              action="paste"
              title="Вставить ключ Радиста"
              onClick={pasteKey}
              large
              disabled={pasting}
              loading={pasting}
            />
          </div>
        </div>
      </div>
      <p className={styles.note}>
        Ключ хранится на сервере в зашифрованном виде. Подключение само по себе
        не импортирует переписку.
      </p>
      {companies.length ? (
        <div className={styles.stack}>
          <b>Выберите компанию в Радисте</b>
          {companies.map((id) => (
            <Button key={id} onClick={() => connect(id)}>
              Компания №{id}
            </Button>
          ))}
        </div>
      ) : (
        <Button primary type="submit">
          Подключить
        </Button>
      )}
    </form>
  )
}

function Permissions({ chat, thread, save, cancel }) {
  const { data: clients = [], isError } = useClientsQuery()
  const [clientId, setClientId] = useState('')
  const [createClient, setCreate] = useState(false)
  const [allowReply, setReply] = useState(!!thread?.allowReply)
  const [autoLead, setLead] = useState(!!thread?.autoLead)
  const profile = clients.find((c) => c._id === thread?.clientId)
  return (
    <div className={styles.stack}>
      <div>
        <h4 className="font-semibold">{chat.name}</h4>
        {thread && (
          <p className={styles.note}>
            Клиент: {getPersonFullName(profile, { fallback: thread.name })}
          </p>
        )}
      </div>
      {!thread && (
        <div>
          <label className="flex flex-col gap-2">
            Клиент в Ведело
            <select
              className={styles.integrationSearch}
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              disabled={createClient}
            >
              <option value="">Выберите клиента</option>
              {clients.map((c) => (
                <option key={c._id} value={c._id}>
                  {getPersonFullName(c, { fallback: 'Без имени' })}
                  {c.phone ? ` · …${String(c.phone).slice(-4)}` : ''}
                </option>
              ))}
            </select>
          </label>
          {isError && (
            <Notice tone="error">Не удалось загрузить список клиентов.</Notice>
          )}
          <Check
            value={createClient}
            onChange={(enabled) => {
              setCreate(enabled)
              setClientId('')
            }}
          >
            Создать нового клиента
          </Check>
          <p className={styles.note}>
            Выберите клиента из списка или создайте нового. Переписка останется
            в этой карточке. Карточка и заявки доступны по обычным правам
            кабинета.
          </p>
        </div>
      )}
      <div>
        <Check value={allowReply} onChange={setReply}>
          Разрешить ответы из Ведело
        </Check>
        {thread?.hasLead ? (
          <p className={styles.note}>Черновик уже создан.</p>
        ) : (
          <Check value={autoLead} onChange={setLead}>
            Создать черновик заявки при следующем входящем
          </Check>
        )}
        <p className={styles.note}>
          Только выбранный диалог. Старые сообщения не загружаются
          автоматически.
        </p>
      </div>
      <div className={styles.bar}>
        <Button
          primary
          disabled={!thread && !createClient && !clientId}
          onClick={() =>
            save({
              allowReply,
              autoLead,
              ...(!thread ? { createClient, clientId } : {}),
            })
          }
        >
          {thread
            ? thread.active
              ? 'Сохранить'
              : 'Возобновить'
            : 'Подключить чат'}
        </Button>
        <Button onClick={cancel}>Отмена</Button>
      </div>
    </div>
  )
}

function Picker({ source, threads, act, close, initial }) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(initial)
  const [chosen, setChosen] = useState(null)
  const search = async (cursor) => {
    const result = await act('chats', { source: source.id, query, cursor })
    if (result) setPage(result)
  }
  if (chosen)
    return (
      <Permissions
        chat={chosen}
        cancel={() => setChosen(null)}
        save={async (options) => {
          if (
            await act('attach', {
              source: source.id,
              chatId: chosen.id,
              ...options,
            })
          )
            close()
        }}
      />
    )
  const chats = page.chats.filter(
    (c) => !threads.some((t) => t.chatId === c.id)
  )
  return (
    <div className={styles.stack}>
      <form
        className={styles.bar}
        onSubmit={(e) => {
          e.preventDefault()
          search()
        }}
      >
        <input
          type="search"
          className={styles.integrationSearch + ' min-w-0 flex-1 basis-40'}
          maxLength={128}
          value={query}
          placeholder="Имя собеседника"
          aria-label="Поиск в Радисте"
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button type="submit">Найти</Button>
      </form>
      {!chats.length ? (
        <p className={styles.note}>
          Новых личных чатов не найдено. Попробуйте поиск по имени.
        </p>
      ) : (
        <div className={styles.menu}>
          {chats.map((c) => (
            <ServiceRow
              title={c.name}
              key={c.id}
              onClick={() => setChosen(c)}
            />
          ))}
        </div>
      )}
      <div className={styles.bar}>
        {!!page.cursor && (
          <Button onClick={() => search(page.cursor)}>Дальше</Button>
        )}
        <Button onClick={close}>Закрыть список</Button>
      </div>
    </div>
  )
}

function Thread({ thread, act }) {
  const modals = useAtomValue(modalsFuncAtom)
  const [edit, setEdit] = useState(false)
  const id = thread.id
  if (edit)
    return (
      <Permissions
        chat={thread}
        thread={thread}
        cancel={() => setEdit(false)}
        save={async (options) => {
          if (await act('update', { id, ...options })) setEdit(false)
        }}
      />
    )
  return (
    <div className="flex flex-col gap-2 border-t border-(--cabinet-divider) pt-3">
      <div>
        <b>{thread.name}</b>
        <p className={styles.note}>
          {!thread.active
            ? 'На паузе'
            : thread.allowReply
              ? 'Можно отвечать'
              : 'Только чтение'}
          {thread.autoLead ? ' · Создастся заявка' : ''}
          {thread.unreadCount > 0 ? ` · Новых: ${thread.unreadCount}` : ''}
        </p>
      </div>
      <div className={styles.bar}>
        <Button
          primary
          onClick={() =>
            modals.client?.messenger(thread.clientId, { radistThreadId: id })
          }
        >
          Открыть чат
        </Button>
        <Button onClick={() => setEdit(true)}>
          {thread.active ? 'Настроить' : 'Снять с паузы'}
        </Button>
        {thread.active && (
          <>
            <Button onClick={() => act('pause', { id })}>Пауза</Button>
            <Button onClick={() => act('sync', { id })}>
              Загрузить последние 20 сообщений
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

function Source({ source, threads, act }) {
  const [picker, setPicker] = useState(null)
  const [confirm, setConfirm] = useState(false)
  const label = radistLabel(source.kind)
  const args = { source: source.id }
  const open = async () => {
    const result = await act('chats', args)
    if (result) setPicker(result)
  }
  return (
    <section className={styles.box + ' ' + styles.stack} aria-label={label}>
      <div>
        <div className={styles.between}>
          <h3 className={styles.heading}>{label} · личный аккаунт</h3>
          <span
            className={styles.badge}
            data-tone={source.active ? 'ok' : 'quiet'}
          >
            {source.active
              ? 'Включён'
              : source.pending
                ? 'Проверить'
                : 'Выключен'}
          </span>
        </div>
        {source.name && <p className={styles.note}>{source.name}</p>}
      </div>
      {source.missing && (
        <Notice tone="warning">
          Аккаунт не найден в Радисте. Проверьте его подключение.
        </Notice>
      )}
      {source.active &&
        threads.map((thread) => (
          <Thread key={thread.id} thread={thread} act={act} />
        ))}
      {source.active && picker ? (
        <Picker
          source={source}
          initial={picker}
          threads={threads}
          act={act}
          close={() => setPicker(null)}
        />
      ) : confirm ? (
        <div className={styles.stack}>
          <p>
            Остановить обмен для всех чатов этого аккаунта? История останется в
            карточках.
          </p>
          <div className={styles.bar}>
            <Button
              onClick={async () => {
                if (await act('disable', args)) setConfirm(false)
              }}
            >
              Отключить канал
            </Button>
            <Button onClick={() => setConfirm(false)}>Отмена</Button>
          </div>
        </div>
      ) : (
        <div className={styles.bar}>
          {source.active ? (
            <Button primary={!threads.length} onClick={open}>
              Выбрать чат
            </Button>
          ) : (
            !source.missing && (
              <Button primary onClick={() => act('enable', args)}>
                {source.pending ? 'Проверить подписку' : `Включить ${label}`}
              </Button>
            )
          )}
          {(source.active || source.pending) && (
            <Button onClick={() => setConfirm(true)}>Отключить {label}</Button>
          )}
        </div>
      )}
    </section>
  )
}

export default function RadistSettings({ status }) {
  const { query, queryKey } = status
  const cache = useQueryClient()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false),
    lock = useRef(false)
  const [error, setError] = useState(''),
    [note, setNote] = useState('')
  const act = async (action, options = {}) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    setNote('')
    try {
      await cache.cancelQueries({ queryKey })
      const result = await request({ action, ...options })
      if (result.configured !== undefined) {
        cache.setQueryData(queryKey, result)
        if (action === 'attach')
          cache.invalidateQueries({ queryKey: ['clients'] })
        cache.invalidateQueries({ queryKey: queryKeys.messengerSummary })
        setConfirm(false)
      }
      if (action === 'sync') setNote('История обновлена. Откройте чат клиента.')
      if (action === 'refresh') setNote('Подключения проверены.')
      return result
    } catch (e) {
      setError(
        e instanceof TypeError
          ? 'Нет связи с Ведело. Проверьте настройки перед повтором.'
          : e.message
      )
      await query.refetch()
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  if (query.isError)
    return (
      <div className={styles.stack}>
        <Notice role="alert" tone="error">
          Настройки Радиста недоступны.
        </Notice>
        <Button onClick={() => query.refetch()}>Повторить загрузку</Button>
      </div>
    )
  if (!query.data) return <p role="status">Проверяем подключение…</p>
  const { configured, sources, threads } = query.data
  return (
    <fieldset
      disabled={busy}
      aria-busy={busy}
      className={styles.stack + ' min-w-0'}
    >
      <p className={styles.note}>
        Только для разработчика. Ведело сохраняет сообщения только из выбранных
        чатов. Авито, Telegram и сообщества ВК подключаются напрямую.
      </p>
      {error && (
        <Notice role="alert" tone="error">
          {error}
        </Notice>
      )}
      {(busy || note) && (
        <p role="status" className={styles.note}>
          {busy ? 'Обновляем…' : note}
        </p>
      )}
      {!configured ? (
        <Connect act={act} />
      ) : (
        <>
          {!sources.length && (
            <p>
              В Радисте нет доступных личных аккаунтов. Добавьте аккаунт и
              проверьте подключение.
            </p>
          )}
          {sources.map((s) => (
            <Source
              key={s.id}
              source={s}
              threads={threads.filter((t) => t.source === s.id)}
              act={act}
            />
          ))}
          {confirm ? (
            <div className={styles.box + ' ' + styles.stack}>
              <p>
                Удалить ключ и подписки Ведело? Уже загруженная история
                останется в чате клиента.
              </p>
              <div className={styles.bar}>
                <Button onClick={() => act('disconnect')}>
                  Удалить подключение
                </Button>
                <Button onClick={() => setConfirm(false)}>Отмена</Button>
              </div>
              {error && sources.every((s) => !s.active) && (
                <>
                  <Notice tone="warning">
                    Приём в Ведело остановлен. Удаление подписок в Радисте не
                    подтверждено. Если ключ отозван, удалите вебхуки в самом
                    Радисте.
                  </Notice>
                  <Button onClick={() => act('forget', { confirmed: true })}>
                    Удалить ключ только из Ведело
                  </Button>
                </>
              )}
            </div>
          ) : (
            <div className={styles.bar}>
              <Button onClick={() => act('refresh')}>
                Проверить подключение
              </Button>
              <Button onClick={() => setConfirm(true)}>Отключить Радист</Button>
            </div>
          )}
        </>
      )}
    </fieldset>
  )
}
