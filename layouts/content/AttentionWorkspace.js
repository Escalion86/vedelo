'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAtomValue } from 'jotai'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import Icon from '@components/CabinetIcon'
import ImportantNote from '@components/ImportantNote'
import FieldHelp from '@components/FieldHelp'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import fieldHelp from '@helpers/fieldHelp.json'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import { canUseProposalBuilder } from '@helpers/proposalAccess'
import { useExpiredProposalsQuery } from '@helpers/useExpiredProposalsQuery'
import { useClientReviews } from '@helpers/useClientReviews'
import { getEventAddressLine } from '@helpers/upcomingEventsOverview'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { useWorkAgenda } from './WorkAgendaTools'
import { Header, Heading, Caption, TextLink, Initials, Call, ContactButtons, TaskContext } from './WorkAgendaChrome'
import { clock, dayKey, dayRows, dayStart, dayTitle, intersections, matches, prettyDay, rubles } from './WorkAgendaData.mjs'
import { openTaskPanel } from './WorkAgendaDetail'
import s from './WorkAgendaPanels.module.css'

function Alerts({ notices, counts, completed, select }) {
  const user = useAtomValue(loggedUserAtom)
  const tariffs = useAtomValue(tariffsAtom)
  const canSeeProposals = canUseProposalBuilder(getUserTariffAccess(user, tariffs))
  const expired = useExpiredProposalsQuery(canSeeProposals)
  const reviews = useClientReviews({ unread: true, page: 0 })
  const [picked, setPicked] = useState('')
  useEffect(() => {
    const showMessages = () => {
      if (window.location.hash === '#attention-messages') {
        setPicked('messages')
        requestAnimationFrame(() => document.getElementById('attention-messages')?.scrollIntoView({ block: 'nearest' }))
      }
    }
    showMessages()
    window.addEventListener('hashchange', showMessages)
    return () => window.removeEventListener('hashchange', showMessages)
  }, [])
  const entries = [
    ['messages', 'chat', counts.radistEnabled ? 'Переписки' : 'Без ответа', counts.messages],
    ['expired', 'file', 'Истекло КП', canSeeProposals && (expired.data?.length || expired.isError)],
    ['past', 'note', 'Прошедшие заявки', counts.past],
    ['close', 'check', 'К закрытию', counts.close],
    ['reviews', 'star', 'Отзывы', reviews.data?.total || reviews.isError],
    ['sync', 'sync', 'Синхронизация', counts.sync],
    ['dates', 'gift', 'Даты клиентов', counts.dates],
    ['completed', 'task', 'Выполнено', completed.length],
  ]
    .map(([key, icon, label, count]) => [key, icon, label, Number.isInteger(count) && count > 0 ? count : 0])
    .filter(([key, , , count]) => count > 0 || (key === 'messages' && counts.radistEnabled))

  if (!entries.length && picked !== 'messages') return null
  const all = picked === 'all'
  const toggle = key => setPicked(picked === key ? '' : key)
  return <>
    <div className={s.prompts} role="group" aria-label="Важные уведомления">
      {entries.slice(0, all ? entries.length : 2).map(([key, icon, label, count]) =>
        <button key={key} type="button" aria-expanded={picked === key}
          onClick={() => toggle(key)} aria-label={label + (count > 0 ? ' · ' + count : '')}>
          <Icon name={icon} size={16} /><span>{label}</span>
          {Number.isInteger(count) && count > 0 && <b>{count}</b>}
        </button>
      )}
      {entries.length > 2 && <button type="button" aria-label={all ? 'Свернуть уведомления' : 'Все важные уведомления'}
        aria-expanded={all} className={s.rest} onClick={() => toggle('all')}>
        {all ? 'Свернуть' : 'Ещё ' + (entries.length - 2)}<Icon name={all ? 'up' : 'next'} size={15} />
      </button>}
    </div>
    {!all && (picked === 'messages' || entries.some(([key]) => key === picked)) && <section className={s.noticeDetail}>
      <button type="button" className={s.link} onClick={() => setPicked('')}>Закрыть<Icon name="close" size={15} /></button>
      {picked === 'completed' ? completed.map(row =>
        <button type="button" key={row.key} className={s.alertLink} onClick={() => select(row)}>
        <Icon name="check" size={18} /><Caption title={row.title} sub={row.name || (row.event ? row.event.eventType : 'Личное')} eventDay={row.eventDay} /><Icon name="next" size={18} />
        </button>
      ) : notices[picked]}
    </section>}
  </>
}

function Queue({ rows, query, render }) {
  const [expanded, setExpanded] = useState(false)
  const more = rows.length > 3 && !query.trim()
  return <div className={s.queue}>
    {(more && !expanded ? rows.slice(0, 3) : rows).map(render)}
    {more && <button type="button" className={s.more} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Свернуть' : 'Показать ещё ' + (rows.length - 3)}
      <Icon name={expanded ? 'up' : 'down'} size={15} />
    </button>}
  </div>
}

function Inbox({ agenda, query, now, actions, selectedDay, notices, counts, openTasks, failures }) {
  const router = useRouter()
  const terms = useWorkItemTerminology()
  const late = agenda.attentionTasks.filter(row => row.overdue && matches(row, query))
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
  const completed = agenda.attentionTasks.filter(row => row.done && row.doneAt && +dayStart(row.doneAt) === +dayStart(now))
  const leads = agenda.leads.filter(row => matches(row, query))
  const payments = agenda.payments.filter(row => matches(row, query))
  const looking = !!query.trim()
  const others = looking ? agenda.attentionTasks.filter(row => !row.done && !row.overdue && matches(row, query) &&
    (!row.date || +dayStart(row.date) !== +selectedDay)) : []
  const allTasks = <TextLink onClick={openTasks}>Все задачи</TextLink>
  return <>
    {!looking && <Alerts notices={notices} counts={counts} completed={completed} select={actions.select} />}
    {late.length ? <section className={s.urgent} aria-label="Просрочено">
      <Heading title="Просрочено" count={late.length}>{allTasks}</Heading>
      <Queue rows={late} query={query} render={row => {
        const money = row.kind === 'deposit'
        const who = row.personal ? row.name || (row.kind === 'event' ? 'Личное событие' : 'Личная задача')
          : [row.name, row.event.eventType || terms.labelCapitalized].filter(Boolean).join(' · ')
        return <article className={s.overdue} key={row.key}>
          <button type="button" className={s.overdueTitle} onClick={() => actions.select(row)}>
            <b>{row.title}</b><span><Icon name="clock" size={14} />{dayTitle(row.date, now)}, {clock(row.date)}</span>
          </button>
          {row.event ? <button type="button" className={s.who} onClick={() => agenda.view(row)}>
            <TaskContext eventDay={row.eventDay}>{who}</TaskContext>
          </button>
            : <span className={s.who}>{who}</span>}
          {row.note && <p>{row.note}</p>}
          <div className={s.quick}>
            <ContactButtons compact client={row.client} />
            <button type="button" className={s.move} onClick={() => agenda.move(row)} aria-label={'Перенести · ' + row.title}>
              <Icon name="reschedule" size={17} /><span>Перенести</span>
            </button>
            <button type="button" className={s.main} disabled={!!agenda.busy}
              aria-label={money ? 'Записать задаток' : 'Выполнить · ' + row.title}
              onClick={() => money ? agenda.receive(row) : agenda.toggle(row)}>
              {money ? 'Записать задаток' : <><Icon name="check" size={17} />Готово</>}
            </button>
          </div>
        </article>
      }} />
    </section> : !looking && <div className={s.noLate}>
      {!failures.length && <span><Icon name="check" size={18} />Просроченных дел нет</span>}{allTasks}
    </div>}
    {leads.length > 0 && <section>
      <Heading title="Заявки без следующего шага" count={leads.length}>
        <FieldHelp label="Заявки без следующего шага" text={fieldHelp['attention.withoutNextStep']} />
      </Heading>
      <Queue rows={leads} query={query} render={(row, index) => {
        const name = row.name || 'Клиент не указан'
        const when = row.date ? dayTitle(row.date, now) +
          ([+dayStart(now), +dayStart(now, 1)].includes(+dayStart(row.date)) ? ', ' + clock(row.date) : '') : 'Без даты'
        return <div key={row.key} className={s.queueRow}>
          <button type="button" className={s.person} onClick={() => agenda.view(row)}>
            <Initials name={name} index={index} />
            <Caption title={name} sub={[row.event.eventType, when].filter(Boolean).join(' · ')} />
          </button>
          <Call client={row.client} />
          <button type="button" className={s.intent} onClick={() => agenda.schedule(row)}
            aria-label={'Назначить следующий контакт · ' + name}>
            <Icon name="reschedule" size={17} />Назначить
          </button>
        </div>
      }} />
    </section>}
    {payments.length > 0 && <section>
      <Heading title="Ожидаемые оплаты" count={payments.length}>
        <TextLink onClick={() => router.push('/cabinet/transactions')}>Транзакции</TextLink>
      </Heading>
      <Queue rows={payments} query={query} render={row => {
        const deposit = row.kind === 'deposit'
        const caption = deposit
          ? 'Задаток · ' + (row.date ? dayTitle(row.date, now) + ', ' + clock(row.date) : 'Без срока')
          : 'Остаток · ' + (row.event.eventType || terms.label) +
            (+dayStart(row.date) < +dayStart(now) ? ', ' + prettyDay(row.date) : '')
        return <div key={row.key} className={s.queueRow}>
          <button type="button" className={s.person} onClick={() => agenda.view(row)}>
            <Caption title={row.name || 'Клиент не указан'} sub={caption} eventDay={row.eventDay} />
          </button>
          <strong>{row.amount ? rubles(row.amount) : '—'}</strong>
          <button type="button" className={s.intent} onClick={() => agenda.receive(row)}
            aria-label={(deposit ? 'Записать задаток' : 'Записать оплату') + (row.name ? ' · ' + row.name : '')}>Внести</button>
        </div>
      }} />
    </section>}
    {others.length > 0 && <section>
      <Heading title="Другие задачи и события" count={others.length} />
      {others.map(row => <button key={row.key} className={s.alertLink} data-phase={row.linkedPhase} type="button" onClick={() => actions.select(row)}>
        <Icon name={row.kind === 'deposit' ? 'wallet' : row.kind === 'event' ? 'date' : 'task'} size={18} />
        <Caption title={row.title} sub={[row.name, row.linkedLabel || (row.linkedPhase && clock(row.date)), dayTitle(row.date, now) || 'Без срока'].filter(Boolean).join(' · ')} eventDay={row.eventDay} />
        <Icon name="next" size={14} />
      </button>)}
    </section>}
    {looking && !late.length && !leads.length && !payments.length && !others.length &&
      <p className={s.empty}>В делах совпадений нет</p>}
  </>
}

function DayPlan({ agenda, actions, selectedDay, offset, setOffset, now, query }) {
  const terms = useWorkItemTerminology()
  const router = useRouter()
  const [expanded, setExpanded] = useState(false)
  const timeline = useRef(null)
  const entries = useMemo(() => dayRows([...agenda.jobs, ...agenda.attentionTasks], selectedDay),
    [agenda.jobs, agenda.attentionTasks, selectedDay])
  const visible = entries.filter(row => matches(row, query))
  const clashes = intersections(entries).filter(pair => visible.includes(pair.left) || visible.includes(pair.right))
  const span = pair => clock(pair.start) + '–' + (pair.finish === +dayStart(selectedDay, 1) ? '24:00' : clock(pair.finish))
  const label = row => row.title || terms.labelCapitalized
  return <>
    <Heading title="План на день">
      <TextLink onClick={() => router.push('/cabinet/eventsUpcoming?view=calendar&date=' + dayKey(selectedDay))}>Календарь</TextLink>
    </Heading>
    <div role="group" aria-label="День расписания" className={s.dayTabs}>
      {[0, 1, 2].map(n => {
        const date = dayStart(now, n)
        return <button type="button" key={n} onClick={() => {
          setOffset(n); setExpanded(false)
          if (timeline.current) timeline.current.scrollTop = 0
        }} aria-pressed={n === offset}>
          {dayTitle(date, now)}
          <span>{n === 2 ? '· ' + date.toLocaleDateString('ru-RU', { weekday: 'short' }) : prettyDay(date)}</span>
        </button>
      })}
    </div>
    {clashes.length > 0 && <button type="button" className={s.clash} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <Icon name="warn" size={16} />Пересечение · {span(clashes[0])}
      {clashes.length > 1 ? ' и ещё ' + (clashes.length - 1) : ''}
      <Icon name={expanded ? 'up' : 'next'} size={15} />
    </button>}
    {expanded && clashes.length > 0 && <div className={s.clashList}>
      {clashes.map(pair => <div key={pair.left.key + pair.right.key}>
        <strong>{span(pair)}</strong>
        {[pair.left, pair.right].map(row => <button type="button" key={row.key} className={s.link}
          onClick={() => actions.select(row)}>{label(row)}<Icon name="next" size={14} /></button>)}
      </div>)}
    </div>}
    <div className={s.timeline} ref={timeline} aria-live="polite">
      {!visible.length && <p className={s.empty}>{query.trim() ? 'В плане на этот день совпадений нет' : 'На этот день записей нет'}</p>}
      {visible.map(row => {
        const order = row.kind === 'book' || row.kind === 'lead'
        const tag = row.kind === 'lead' ? 'Заявка' : row.kind === 'event' ? 'Событие' : order ? terms.labelCapitalized : ''
        const place = order ? getEventAddressLine(row.event) : ''
        const name = row.name || (row.personal ? 'Личное' : '')
        const title = row.kind === 'deposit' ? 'Жду ' + row.title.toLowerCase() : label(row)
        return <div key={row.key} className={s.entry} data-kind={row.kind} data-phase={row.linkedPhase}>
          <div className={s.time}><b>{clock(row.start)}</b>
            {(order || row.kind === 'event') && <small>{row.untilMidnight ? '24:00' : row.finish ? clock(row.finish) : '—'}</small>}
          </div>
          <div className={s.axis}>
            {row.kind === 'task' ? <button type="button" className={s.tick} disabled={!!agenda.busy}
              aria-label={'Выполнить · ' + row.title} onClick={() => agenda.toggle(row)}><span><Icon name="check" size={13} /></span></button>
              : row.kind === 'deposit' ? <span className={s.coin}><Icon name="wallet" size={17} /></span> : <i />}
          </div>
          <button type="button" className={s.entryBody} aria-label={[clock(row.start), row.linkedLabel, title, name, place,
            row.eventDay && 'Дата ' + terms.genitive + ' · ' + row.eventDay].filter(Boolean).join(' · ')}
            onClick={() => actions.select(row)}>
            <Caption title={title} sub={name} eventDay={row.eventDay}>
              {place && <small className={s.place}><Icon name="pin" size={13} />{place}</small>}
            </Caption>
          </button>
          {tag ? <button type="button" className={s.tag} onClick={() => actions.select(row)}>{row.linkedLabel || tag}</button>
            : <button type="button" className={s.shift} aria-label={'Перенести · ' + title}
              onClick={() => agenda.move(row)}><Icon name="reschedule" size={18} /></button>}
          {order && <ImportantNote text={row.event?.importantNote} preview className={s.important}
            onOpen={() => agenda.view(row)} />}
        </div>
      })}
    </div>
    <div className={s.dayFoot}>
      {['task', 'event'].map(kind => <button type="button" key={kind} onClick={() => agenda.create(kind, dayKey(selectedDay))}>
        <Icon name="add" size={17} />{kind === 'task' ? 'Задача' : 'Событие'}
      </button>)}
    </div>
  </>
}

export default function AttentionWorkspace(props) {
  const { now, tip, prompt, failures } = props
  const [query, setQuery] = useState('')
  const [pane, setPane] = useState('inbox')
  const [offset, setOffset] = useState(0)
  const selectedDay = useMemo(() => dayStart(now, offset), [now, offset])
  const agenda = useWorkAgenda(props)
  const actions = {
    select: row => row.kind === 'book' || row.kind === 'lead'
      ? agenda.view(row) : openTaskPanel(agenda, row),
  }
  const timestamp = prettyDay(now, { weekday: 'long', month: 'long' })
  return (
    <div className={s.workspace}>
      <header>
        <Header title="Важное" date={timestamp} query={query} onChange={setQuery}
          onNew={agenda.modals.event?.create && (() => agenda.modals.event.create('draft'))} />
        <div className={s.mobileTabs} role="group" aria-label="Разделы важного">
          <button type="button" aria-pressed={pane === 'inbox'} onClick={() => setPane('inbox')}>Мои дела</button>
          <button type="button" aria-pressed={pane === 'plan'} onClick={() => setPane('plan')}>План на день</button>
        </div>
      </header>
      {!!failures.length && <div className={s.errors}>
        {failures.map(([name, retry]) => <Notice key={name} tone="error" role="alert">
          Не удалось загрузить {name}. <AppButton size="sm" variant="secondary" onClick={() => retry()}>Повторить</AppButton>
        </Notice>)}
      </div>}
      <div className={s.columns}>
        <section className={s.inbox} data-visible={pane === 'inbox'} aria-label="Мои дела">
          {prompt}
          <Inbox {...props} agenda={agenda} actions={actions} query={query} selectedDay={selectedDay} />
          {tip}
        </section>
        <aside className={s.plan} data-visible={pane === 'plan'} aria-label="План на день">
          <DayPlan agenda={agenda} actions={actions} query={query} now={now}
            offset={offset} setOffset={setOffset} selectedDay={selectedDay} />
        </aside>
      </div>
    </div>
  )
}
