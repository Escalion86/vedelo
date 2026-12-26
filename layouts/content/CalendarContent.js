'use client'

import { useMemo, useRef, useEffect, useState } from 'react'
import Link from 'next/link'
import Icon from '@components/CabinetIcon'
import ImportantNote from '@components/ImportantNote'
import { useClientsQuery } from '@helpers/useClientsQuery'
import { useAgendaEvents, useAgendaNow, usePersonalItems } from '@helpers/usePersonalItems'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import {
  calendarDate,
  calendarDays,
  setCalendarMonth,
  calendarIndex,
  calendarConflicts,
  freeWindows,
  defaultHours,
  timeLabel,
  slotDate,
} from '@helpers/cabinetCalendar.mjs'
import { dayStart, dayKey, prettyDay } from './WorkAgendaData.mjs'
import { useWorkAgenda } from './WorkAgendaTools'
import CalendarGrid, { DayScale } from './CalendarGrid'
import CalendarSheet from './CalendarSheet'
import useCalendarScroll from './useCalendarScroll'
import { openTaskPanel } from './WorkAgendaDetail'
import './CalendarContent.css'

const empty = []
const capitalize = (text) => text[0].toLocaleUpperCase('ru') + text.slice(1)
const interval = ({ a, b }) => timeLabel(a) + '–' + timeLabel(b)
const duration = (n) =>
  [n >= 60 && Math.floor(n / 60) + ' ч', n % 60 !== 0 && (n % 60) + ' мин']
    .filter(Boolean)
    .join(' ')

function ScheduleRow({ row, labels, open }) {
  const eventTask = Boolean(row.task && row.event)
  const transferred = Boolean(row.event?.isTransferred)
  const sub = [
    eventTask
      ? row.name
      : row.name || (row.event?.eventType !== row.title && row.event?.eventType),
    row.earlier
      ? 'Начало ' + prettyDay(row.date)
      : row.later && 'До ' + prettyDay(row.end),
  ]
    .filter(Boolean)
    .join(' · ')
  const eventLine = eventTask
    ? [row.event.eventType?.trim(), row.eventDay].filter(Boolean).join(' · ')
    : ''
  return (
    <button
      className="vc-row"
      data-cal-kind={row.kind}
      data-phase={row.linkedPhase}
      data-transferred={transferred || undefined}
      onClick={() => open(row)}
    >
      <span className="vc-times">
        <b>{timeLabel(row.a)}</b>
        {row.kind !== 'task' && (
          <small>{row.unknown ? '—' : timeLabel(row.b)}</small>
        )}
      </span>
      <span className="vc-label">
        <b>{row.title || labels[row.kind]}</b>
        {row.linkedLabel && <small className="vc-phase">{row.linkedLabel}</small>}
        {transferred && (
          <small className="vc-transfer">
            <Icon name="share" size={13} />
            Передано коллеге
          </small>
        )}
        {sub && <small>{sub}</small>}
        {eventLine && (
          <small className="vc-event">
            <Icon name="date" size={13} />
            {eventLine}
          </small>
        )}
      </span>
      <span className="vc-type">
        {row.event?.status === 'closed' ? 'Закрыто' : labels[row.kind]}
      </span>
      <Icon name="next" size={15} className="vd-chevron" />
      {(row.kind === 'book' || row.kind === 'lead') && (
        <ImportantNote text={row.event?.importantNote} preview className="vc-important" />
      )}
    </button>
  )
}

export default function CalendarContent({ selectedDate }) {
  const terms = useWorkItemTerminology()
  const labels = {
    book: terms.labelCapitalized,
    lead: 'Заявка',
    personal: 'Событие',
    event: 'Событие',
    task: 'Задача',
  }
  const now = useAgendaNow()
  const [wide, setWide] = useState(false)
  const [week, setWeek] = useState(false)
  const [sheet, setSheet] = useState(null)
  const [hours, setHours] = useState(defaultHours)
  const [shownKinds, setShownKinds] = useState({
    book: true,
    lead: true,
    personal: true,
    task: true,
    transferred: true,
  })
  const container = useRef(null)
  useEffect(() => {
    const size = new ResizeObserver(([entry]) =>
      setWide(entry.contentRect.width >= 624)
    )
    size.observe(container.current)
    return () => size.disconnect()
  }, [])
  const today = dayStart(now)
  const selected = useMemo(
    () => calendarDate(selectedDate, now),
    [selectedDate, now]
  )
  const { page, collapsed, toggle } = useCalendarScroll(wide, dayKey(selected))
  const showWeek = wide ? week : collapsed
  const days = useMemo(() => calendarDays(selected, wide && week), [selected, wide, week])
  const events = useAgendaEvents()
  const personal = usePersonalItems()
  const clients = useClientsQuery()
  const agenda = useWorkAgenda({
    events: events.data?.data ?? empty,
    personal: personal.data ?? empty,
    clients: clients.data ?? empty,
    now,
  })
  const rows = useMemo(() => {
    const kindOf = (row) =>
      row.kind === 'event'
        ? 'personal'
        : row.kind === 'deposit'
          ? 'task'
          : row.kind
    return [...agenda.jobs, ...agenda.tasks].filter((row) => {
      const kind = kindOf(row)
      if (shownKinds[kind] === false) return false
      if (row.event?.isTransferred && shownKinds.transferred === false)
        return false
      return true
    })
  }, [agenda.jobs, agenda.tasks, shownKinds])
  const entries = useMemo(
    () => calendarIndex(rows, days[0], dayStart(selected, 60)),
    [rows, days, selected]
  )
  const items = entries.get(+selected) ?? empty
  const pairs = calendarConflicts(items)
  const current = selected >= today
  const failed = events.isError || personal.isError
  const ready = !failed && events.isSuccess && personal.isSuccess
  const gaps = ready ? freeWindows(items, selected, now, hours) : empty
  const visible = wide ? [...items, ...gaps].sort((a, b) => a.a - b.a) : items

  function choose(day) {
    const url = new URL(window.location.href)
    url.searchParams.set('date', dayKey(day))
    window.history.replaceState(null, '', url.pathname + url.search + url.hash)
  }
  const step = (n) =>
    choose(
      showWeek
        ? dayStart(selected, n * 7)
        : setCalendarMonth(selected, selected.getMonth() + n)
    )
  const close = () => setSheet(null)
  const open = (row) => {
    close()
    // В сетке события помечены как personal, в просмотре нужен исходный тип.
    const item = agenda.tasks.find((task) => task.key === row.key)
    if (item) openTaskPanel(agenda, item)
    else agenda.view(row)
  }
  const create = (start) => {
    if (
      !ready ||
      !gaps.some((gap) => gap.a <= start && start + hours.length <= gap.b)
    )
      return
    close()
    agenda.modals.event.create('active', {
      initialEventDate: slotDate(selected, start),
      initialDateEnd: slotDate(selected, start + hours.length),
    })
  }
  const month = capitalize(selected.toLocaleString('ru-RU', { month: 'long' }))
  const weekday = selected.toLocaleString('ru-RU', {
    weekday: wide ? 'long' : 'short',
  })
  const relative =
    +selected === +today
      ? 'Сегодня'
      : +selected === +dayStart(today, 1)
        ? 'Завтра'
        : +selected === +dayStart(today, -1)
          ? 'Вчера'
          : ''
  const slots = current && ready && (
    <button
      className="vc-slots"
      aria-label="Найти свободное время"
      aria-haspopup="dialog"
      onClick={() => setSheet({ mode: 'slots' })}
    >
      <Icon name="clock" size={17} />
      Найти время
    </button>
  )
  const dateTitle = wide ? (
    <div className="kc-title">
      <div className="kc-when" aria-live="polite">
        <h2>{prettyDay(selected, { month: 'long' })}</h2>
        <span>
          {relative ? relative + ', ' + weekday : capitalize(weekday)}
        </span>
      </div>
      {slots}
    </div>
  ) : (
    <div className="vc-title">
      <h2 aria-live="polite">
        {+selected === +today ? 'Сегодня' : capitalize(weekday)},{' '}
        {prettyDay(selected)}
        {collapsed && (
          <button
            type="button"
            className="vc-expand"
            onClick={toggle}
            aria-expanded="false"
            aria-label="Развернуть месяц"
          >
            <Icon name="down" size={16} />
          </button>
        )}
      </h2>
      {+selected !== +today && (
        <button className="vc-today" onClick={() => choose(today)}>
          Сегодня
        </button>
      )}
      {slots}
    </div>
  )
  const conflict = !!pairs.length && (
    <button
      className="vc-conflict"
      aria-haspopup="dialog"
      onClick={() => setSheet({ mode: 'conflicts' })}
    >
      <Icon name="warn" />
      Пересечение {interval(pairs[0])}
      {pairs.length > 1 ? ' · +' + (pairs.length - 1) : ''}
      <Icon name="next" />
    </button>
  )
  const unknown = items.find(
    (row) => row.unknown && !row.event?.isTransferred
  )
  const schedule = (
    <>
      {!!items.length && (
        <DayScale
          items={items}
          pairs={pairs}
          findSlot={
            current && ready ? () => setSheet({ mode: 'slots' }) : undefined
          }
        />
      )}
      {current && hours !== defaultHours && (
        <button className="kc-rule" onClick={() => setHours(defaultHours)}>
          Сбросить условия поиска
          <Icon name="close" />
        </button>
      )}
      {wide && conflict}
      <div
        className={'vd-results vd-book ' + (wide ? 'kc-agenda' : 'vc-results')}
        aria-label={'Расписание на ' + prettyDay(selected)}
        key={dayKey(selected)}
      >
        {!wide && conflict}
        {!ready && (
          <p role="status" className="vc-note">
            {failed
              ? 'Часть расписания недоступна. Поиск свободного времени приостановлен.'
              : 'Загружаем расписание…'}
          </p>
        )}
        {failed && (
          <button
            className="vc-action"
            onClick={() => {
              events.refetch()
              personal.refetch()
            }}
          >
            Повторить
          </button>
        )}
        {unknown && (
          <p className={wide ? 'kc-unknown' : 'vc-note'}>
            <Icon name="clock" size={16} />
            Не указано время окончания.
            {current ? ' Окна после ' + timeLabel(unknown.a) + ' скрыты.' : ''}
          </p>
        )}
        {ready && !items.length && (
          <div className={wide ? 'kc-blank' : 'vc-none'}>
            {wide && <Icon name="date" />}
            <strong>Записей нет</strong>
            {!!gaps.length &&
              (wide ? (
                <p>Рабочее время свободно</p>
              ) : (
                <button
                  className="vc-action"
                  onClick={() => setSheet({ mode: 'slots' })}
                >
                  <Icon name="add" />
                  Добавить {terms.accusative}
                </button>
              ))}
          </div>
        )}
        {visible.map((row) =>
          row.kind ? (
            <ScheduleRow row={row} open={open} labels={labels} key={row.key} />
          ) : (
            <button
              className="kc-free"
              key={'free' + row.a}
              onClick={() => setSheet({ mode: 'slots', initialGap: row.a })}
            >
              <b>{interval(row)}</b> Свободно · {duration(row.b - row.a)}{' '}
              <span className="kc-plus">
                <Icon name="add" size={16} />
                <span>{terms.labelCapitalized}</span>
              </span>
            </button>
          )
        )}
        {wide && ready && current && !gaps.length && (
          <div className="kc-limit">
            <p>Нет свободных окон на {hours.length} мин</p>
            <button onClick={() => setSheet({ mode: 'slots' })}>
              Изменить условия <Icon name="next" />
            </button>
          </div>
        )}
      </div>
    </>
  )
  const toolbar = (
    <div className={'vc-top' + (wide ? ' kc-head' : '')}>
      <h1>
        <button
          className="vc-month"
          aria-haspopup="dialog"
          onClick={() => setSheet({ mode: 'months' })}
        >
          {month} <span>{selected.getFullYear()}</span>
          <Icon name="down" size={17} />
        </button>
      </h1>
      <div className="vc-sequence">
        <button
          onClick={() => step(-1)}
          aria-label={showWeek ? 'Предыдущая неделя' : 'Предыдущий месяц'}
        >
          <Icon name="back" />
        </button>
        <button
          onClick={() => step(1)}
          aria-label={showWeek ? 'Следующая неделя' : 'Следующий месяц'}
        >
          <Icon name="next" />
        </button>
      </div>
      {wide ? (
        <>
          <button className="kc-today" onClick={() => choose(today)}>
            Сегодня
          </button>
          <div className="vd-tabs" role="group" aria-label="Вид календаря">
            <button aria-pressed={!week} onClick={() => setWeek(false)}>
              Месяц
            </button>
            <button aria-pressed={week} onClick={() => setWeek(true)}>
              Неделя
            </button>
          </div>
        </>
      ) : (
        <Link
          className="vc-list"
          href="/cabinet/eventsUpcoming"
          aria-label={'Показать список ' + terms.pluralGenitive}
        >
          <Icon name="listing" />
        </Link>
      )}
    </div>
  )
  const grid = (
    <CalendarGrid
      {...{ days, entries, today, selected, wide, labels, choose }}
      week={showWeek}
      toggle={toggle}
      step={step}
      visible={shownKinds}
      onToggleVisible={(kind) =>
        setShownKinds((current) => ({ ...current, [kind]: !current[kind] }))
      }
    />
  )
  return (
    <section ref={container} className="vedelo-calendar" aria-label="Календарь">
      <div
        ref={page}
        className={'vd-page vc-page' + (wide ? ' kc-page' : '')}
        data-collapsed={!wide && collapsed}
      >
        {wide ? (
          <>
            {toolbar}
            <div className="kc-layout">
              {grid}
              <aside className="kc-details" aria-label="План на день">
                {dateTitle}
                {schedule}
              </aside>
            </div>
          </>
        ) : (
          <>
            <div className="vc-sticky">
              {toolbar}
              {grid}
              {dateTitle}
            </div>
            <div className="vc-schedule">{schedule}</div>
          </>
        )}
      </div>
      {sheet && (ready || sheet.mode === 'months') && (
        <CalendarSheet
          {...{
            ...sheet,
            selected,
            close,
            choose,
            hours,
            setHours,
            gaps,
            entries,
            pairs,
            now,
            create,
            open,
            items,
          }}
          label={terms.newLabel}
        />
      )}
    </section>
  )
}
