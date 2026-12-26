'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useClientsQuery } from '@helpers/useClientsQuery'
import { useAgendaEvents, useAgendaNow, useAgendaTransactions, usePersonalItems } from '@helpers/usePersonalItems'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import openPersonalItem from '@layouts/modals/modalsFunc/personalItemFunc'
import Icon from '@components/CabinetIcon'
import AppButton from '@components/AppButton'
import ListFiltersMenu from '@components/ListFiltersMenu'
import Notice from '@components/Notice'
import QuickActionButtons from '@components/QuickActionButtons'
import { useWorkAgenda } from './WorkAgendaTools'
import { dayStart, prettyDay, selectTaskGroups } from './WorkAgendaData.mjs'
import { Call, Header, TaskContext } from './WorkAgendaChrome'
import TaskDetail, { dueTime, openTaskPanel } from './WorkAgendaDetail'
import s from './WorkAgendaPanels.module.css'

const TaskFilterGroup = ({ label, options, value, onChange }) => (
  <div role="group" aria-label={label}>
    <QuickActionButtons
      buttonClassName="min-h-10 min-w-10 flex-auto rounded-full px-2! shadow-none!"
      actions={options.map(([key, title]) => ({
        key, label: title, selected: value === key, onClick: () => onChange(key),
      }))}
    />
  </div>
)

function TaskRow({ row, selected, agenda, onSelect, group }) {
  const contextId = useId()
  const { kind, title, personal, event, date, name, done } = row
  const task = kind === 'task'
  const money = kind === 'deposit'
  const tag = money ? 'Ожидается' : task ? 'Задача' : 'Событие'
  const desc = [name, personal ? 'Личное' : event?.eventType || ''].filter(Boolean).join(' · ')
  const stamp = date && (['today', 'tomorrow'].includes(group) ? '' : prettyDay(date) + ' · ') + dueTime(row)
  const open = () => {
    onSelect(row)
    if (window.matchMedia('(max-width: 687px)').matches) openTaskPanel(agenda, row)
  }
  return <div className={s.item} data-kind={kind} data-phase={row.linkedPhase} data-done={!!done} data-selected={selected}>
    {task ? <button type="button" className={s.tick} disabled={!!agenda.busy || agenda.locked(row)}
      aria-label={(done ? 'Вернуть в работу' : 'Отметить выполненным') + ' «' + title + '»'}
      aria-pressed={!!done} onClick={() => agenda.toggle(row)}><span><Icon name="check" size={14} /></span></button>
      : <button type="button" className={s.symbol} aria-label={(money ? 'Внести' : 'Открыть') + ' · ' + title}
        onClick={money ? () => agenda.receive(row) : open}><Icon name={money ? 'wallet' : 'date'} size={20} /></button>}
    <button type="button" className={s.summary} aria-label={title} aria-describedby={row.eventDay ? contextId : undefined}
      aria-pressed={selected} onClick={open}>
      {(stamp || tag) && <span>{stamp}{tag && <em>{stamp ? ' · ' : ''}{row.linkedLabel || tag}</em>}</span>}
      <b>{title}</b>
      {row.eventDay ? <small id={contextId}><TaskContext eventDay={row.eventDay}>{desc}</TaskContext></small>
        : desc && <small>{desc}</small>}
    </button>
    {!done && /звон|набрать/i.test(title) && <Call client={row.client} />}
    {!done && <button type="button" className={s.shift} data-money={money}
      aria-label={(date ? 'Перенести' : 'Назначить срок') + ' · ' + title} onClick={() => agenda.move(row)}>
      <Icon name="reschedule" size={18} />
    </button>}
    {money && <button type="button" className={s.pay} onClick={() => agenda.receive(row)}>Внести</button>}
  </div>
}

const modes = [['open', 'В работе'], ['withoutDate', 'Без срока'], ['completed', 'Готово']]
const empty = []
export default function TasksContent({ onHeaderCountChange }) {
  const terms = useWorkItemTerminology()
  const router = useRouter()
  const personal = usePersonalItems()
  const linked = useAgendaEvents()
  const transactions = useAgendaTransactions()
  const clients = useClientsQuery()
  const [scope, setScope] = useState('all')
  const [status, setStatus] = useState('open')
  const [query, setQuery] = useState('')
  const [focus, setFocus] = useState('')
  const [fold, setFold] = useState({})
  const now = useAgendaNow()
  const target = useSearchParams()?.get('personalItemId')
  const opened = useRef(null)
  const agenda = useWorkAgenda({
    now, events: linked.data?.data ?? empty, clients: clients.data ?? empty,
    transactions: transactions.isSuccess ? transactions.data : null, personal: personal.data ?? empty,
  })
  const { modals, tasks } = agenda
  const { groups, buckets } = useMemo(() => selectTaskGroups(tasks, now, query, scope, status),
    [tasks, now, query, scope, status])
  const active = buckets[status].find(row => row.key === focus) || groups[0]?.items[0]
  const onSelect = row => setFocus(row.key)
  const sources = [['all', 'Все'], ['linked', 'По ' + terms.pluralDative], ['personal', 'Личные'],
    ['event', 'События'], ['deposit', 'Задатки']]
  const filters = Number(scope !== 'all') + Number(status !== 'open')
  const reset = () => { setScope('all'); setStatus('open') }
  const sourcesUsed = [
    ...(['linked', 'deposit'].includes(scope) ? [] : [[personal, 'личные задачи и события']]),
    ...(['personal', 'event'].includes(scope) ? [] : [[linked, 'задачи по ' + terms.pluralDative], [transactions, 'ожидания задатков']]),
  ]
  const pending = sourcesUsed.some(([request]) => request.isPending)
  const failures = [...sourcesUsed, [clients, 'контакты']].filter(([request]) => request.isError)
  useEffect(() => {
    onHeaderCountChange?.(pending ? null : buckets.open.length)
  }, [pending, buckets.open.length, onHeaderCountChange])

  const selected = target && personal.data?.find((item) => item._id === target)
  useEffect(() => {
    if (!target) {
      opened.current = null
    } else if (selected && !personal.isFetching && modals?.add && opened.current !== target) {
      opened.current = target
      openPersonalItem(modals, { item: selected })
    }
  }, [modals, target, selected, personal.isFetching])

  return <div className={s.workspace}>
    <header>
      <Header title="Задачи" query={query} onChange={setQuery}
        onCalendar={() => router.push('/cabinet/eventsUpcoming?view=calendar')}
        extra={<div className={s.sources} role="group" aria-label="Привязка записи">
          {sources.slice(0, 3).map(([id, label]) => <button key={id} type="button"
            onClick={() => setScope(id)} aria-pressed={scope === id}>{label}</button>)}
        </div>}
        filter={<div className={s.filter}>
          <ListFiltersMenu label="Фильтры задач и событий" active={filters > 0} count={filters} onReset={reset}>
            <TaskFilterGroup label="Привязка" value={scope} onChange={setScope}
              options={sources.map(([id, text]) => [id, id === 'personal' ? 'Без привязки' : text])} />
            <TaskFilterGroup label="Статус" value={status} onChange={setStatus}
              options={[['all', 'Все статусы'], ['open', 'Открытые'], ['withoutDate', 'Без срока'], ['completed', 'Выполненные']]} />
          </ListFiltersMenu>
        </div>}
      >
        <div className={s.mobileTabs} role="group" aria-label={terms.pluralCapitalized}>
          <button type="button" onClick={() => router.push('/cabinet/eventsUpcoming')}>Предстоящие</button>
          <button type="button" onClick={() => router.push('/cabinet/eventsPast')}>Прошедшие</button>
          <button type="button" aria-pressed="true">Задачи</button>
        </div>
      </Header>
    </header>
    <div className={s.taskColumns}>
      <section className={s.catalog} aria-label="Список задач">
        <div className={s.modes} role="group" aria-label="Состояние задачи">
          {modes.map(([id, label]) => <button key={id} type="button" onClick={() => setStatus(id)} aria-pressed={status === id}>
            {label}<span>{buckets[id].length}</span>
          </button>)}
        </div>
        <div className={s.groups}>
          {scope !== 'all' && <button type="button" className={s.clear} data-extra={['deposit', 'event'].includes(scope)}
            onClick={() => setScope('all')} aria-label="Сбросить привязку">
            {sources.find(([id]) => id === scope)[1]}<Icon name="close" size={15} />
          </button>}
          {status === 'all' && <button type="button" className={s.clear} data-extra onClick={() => setStatus('open')}>
            Все статусы<Icon name="close" size={15} />
          </button>}
          {failures.map(([request, label]) => <Notice key={label} tone="error" role="alert">
            Не удалось загрузить {label}. <AppButton size="sm" variant="secondary" onClick={() => request.refetch()}>Повторить</AppButton>
          </Notice>)}
          {target && personal.isSuccess && !personal.isFetching && !selected && <Notice role="status">Запись удалена или недоступна.</Notice>}
          {pending && <p className={s.empty} role="status">Загружаем задачи и события…</p>}
          {!pending && !groups.length && !failures.length && <div className={s.empty} role="status">
            {query ? 'Ничего не найдено' : scope !== 'all' ? 'Нет подходящих записей'
              : status === 'completed' ? 'Пока нет завершённых дел' : status === 'withoutDate' ? 'Нет задач без срока' : 'Пока нет записей'}
            <button type="button" className={s.intent} onClick={() => query ? setQuery('') : scope !== 'all' ? reset() : agenda.create('task')}>
              {query ? 'Очистить поиск' : scope !== 'all' ? 'Сбросить фильтр' : 'Добавить задачу'}
            </button>
          </div>}
          {groups.map(({ key, label, items }) => {
            const day = ['today', 'tomorrow'].includes(key) ? dayStart(now, key === 'today' ? 0 : 1) : null
            return <section key={key} id={'tasks-' + key} className={s.group} data-late={key === 'overdue'}>
              <h2>
                <button type="button" aria-expanded={!fold[key]} onClick={() => setFold(prev => ({ ...prev, [key]: !prev[key] }))}>
                  {key === 'withoutDate' ? 'Без срока' : label}<span className={s.counter}>{items.length}</span>
                  <small>{day && prettyDay(day, { weekday: 'short', month: 'long' })}</small>
                  <Icon name={fold[key] ? 'down' : 'up'} size={15} />
                </button>
              </h2>
              {!fold[key] && items.map(row => <TaskRow key={row.key} row={row} group={key} selected={active?.key === row.key}
                onSelect={onSelect} agenda={agenda} />)}
            </section>
          })}
        </div>
      </section>
      {active && <div className={s.preview}><TaskDetail key={active.key} row={active} agenda={agenda} now={now} onSelect={onSelect} /></div>}
    </div>
  </div>
}
