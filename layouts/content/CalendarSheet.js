import { useEffect, useRef, useState } from 'react'
import Icon from '@components/CabinetIcon'
import {
  timeLabel,
  setCalendarMonth,
  freeWindows,
} from '@helpers/cabinetCalendar.mjs'
import { prettyDay, dayStart } from './WorkAgendaData.mjs'

const minutes = (value) => {
  if (!value) return NaN
  const [h, m] = value.split(':').map(Number)
  return h * 60 + m
}
const interval = (a, b) => timeLabel(a) + '–' + timeLabel(b)

function Gap({ gap, length, create, label, tasks }) {
  const [time, setTime] = useState(timeLabel(gap.a))
  const start = minutes(time)
  const valid = start >= gap.a && start + length <= gap.b
  return (
    <div className="vc-check">
      <strong>{interval(gap.a, gap.b)}</strong>
      {tasks
        .filter((t) => t.kind === 'task' && t.a >= gap.a && t.a < gap.b)
        .map((t) => (
          <p className="vc-note" key={t.key}>
            {timeLabel(t.a)} · {t.title}
          </p>
        ))}
      <div className="vc-fields">
        <label>
          Начало
          <input
            type="time"
            aria-label={'Начало в интервале ' + interval(gap.a, gap.b)}
            min={timeLabel(gap.a)}
            max={timeLabel(gap.b - length)}
            value={time}
            onChange={(e) => setTime(e.target.value)}
          />
        </label>
        <label>
          Окончание
          <input readOnly value={valid ? timeLabel(start + length) : '—'} />
        </label>
      </div>
      {!valid && (
        <p className="vc-error">
          Выберите начало с {timeLabel(gap.a)} до {timeLabel(gap.b - length)}
        </p>
      )}
      <button
        disabled={!valid}
        className="vc-action"
        onClick={() => create(start)}
      >
        <Icon name="add" size={18} />
        {label}
      </button>
    </div>
  )
}

export default function CalendarSheet({
  mode,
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
  label,
  open,
  initialGap,
  items,
}) {
  const panel = useRef(null)
  const [year, setYear] = useState(selected.getFullYear())
  const [none, setNone] = useState(false)
  const title =
    mode === 'months'
      ? 'Выбрать месяц'
      : mode === 'conflicts'
        ? 'Пересечения'
        : 'Найти время'
  useEffect(() => {
    const dialog = panel.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const next = () => {
    for (let i = 1; i <= 60; i++) {
      const day = dayStart(selected, i)
      if (freeWindows(entries.get(+day) ?? [], day, now, hours).length) {
        choose(day)
        return
      }
    }
    setNone(true)
  }
  const set = (change) => {
    setHours({ ...hours, ...change })
    setNone(false)
  }
  const shown = [...gaps].sort(
    (a, b) => Number(b.a === initialGap) - Number(a.a === initialGap)
  )
  return (
    <dialog
      ref={panel}
      className="vc-sheet"
      aria-labelledby="calendar-sheet-heading"
      onCancel={close}
      onClick={(e) => {
        if (e.target !== panel.current) return
        const bounds = panel.current.getBoundingClientRect()
        if (e.clientX < bounds.left || e.clientX > bounds.right ||
            e.clientY < bounds.top || e.clientY > bounds.bottom) close()
      }}
    >
      <header>
        <h2 id="calendar-sheet-heading">{title}</h2>
        <button aria-label="Закрыть" onClick={close}>
          <Icon name="close" />
        </button>
      </header>
      {mode === 'months' ? (
        <>
          <div
            className="vc-sequence"
            style={{ justifyContent: 'space-between', marginBottom: 12 }}
          >
            <button
              aria-label="Предыдущий год"
              disabled={year <= 1000}
              onClick={() => setYear(year - 1)}
            >
              <Icon name="back" />
            </button>
            <strong>{year}</strong>
            <button
              aria-label="Следующий год"
              disabled={year >= 9999}
              onClick={() => setYear(year + 1)}
            >
              <Icon name="next" />
            </button>
          </div>
          <div className="vc-dialog-grid">
            {Array.from({ length: 12 }, (_, m) => (
              <button
                key={m}
                aria-pressed={
                  year === selected.getFullYear() && m === selected.getMonth()
                }
                onClick={() => {
                  choose(setCalendarMonth(selected, m, year))
                  close()
                }}
              >
                {new Date(year, m, 1).toLocaleString('ru-RU', {
                  month: 'long',
                })}
              </button>
            ))}
          </div>
        </>
      ) : mode === 'conflicts' ? (
        pairs.map(({ left, right, a, b }, i) => (
          <div className="vc-check" key={i}>
            <strong>{interval(a, b)}</strong>
            {[left, right].map((row) => (
              <button
                key={row.key}
                className="vc-row"
                data-cal-kind={row.kind}
                data-phase={row.linkedPhase}
                onClick={() => open(row)}
              >
                <span className="vc-times">
                  {timeLabel(row.a)}
                  <small>{timeLabel(row.b)}</small>
                </span>
                <span className="vc-label">
                  <b>{row.title || label}</b>
                  {row.linkedLabel && <small className="vc-phase">{row.linkedLabel}</small>}
                  {row.event?.isTransferred && (
                    <small className="vc-transfer">
                      <Icon name="share" size={13} />
                      Передано коллеге
                    </small>
                  )}
                  <small>{row.name}</small>
                </span>
                <Icon name="next" />
              </button>
            ))}
          </div>
        ))
      ) : (
        <>
          <b>{prettyDay(selected, { month: 'long' })}</b>
          <div className="vc-fields">
            <label>
              Длительность
              <select
                value={hours.length}
                onChange={(e) => set({ length: Number(e.target.value) })}
              >
                {[30, 60, 90, 120, 180, 240, 300, 360].map((n) => (
                  <option key={n} value={n}>
                    {n % 60 ? n + ' мин' : n / 60 + ' ч'}
                  </option>
                ))}
              </select>
            </label>
            {['from', 'to'].map((key) => (
              <label key={key}>
                {key === 'from' ? 'С' : 'До'}
                <input
                  type="time"
                  value={
                    Number.isFinite(hours[key]) ? timeLabel(hours[key]) : ''
                  }
                  onChange={(e) => set({ [key]: minutes(e.target.value) })}
                />
              </label>
            ))}
          </div>
          {!(hours.to - hours.from >= hours.length) ? (
            <p className="vc-error">
              Укажите диапазон не короче длительности записи.
            </p>
          ) : (
            <>
              {items.some((row) => row.unknown) && (
                <p className="vc-note">
                  Время после записи без окончания исключено из поиска.
                </p>
              )}
              {shown.map((gap) => (
                <Gap
                  key={[+selected, gap.a, gap.b, hours.length].join('-')}
                  gap={gap}
                  length={hours.length}
                  tasks={items}
                  label={label}
                  create={create}
                />
              ))}
              {!shown.length && (
                <p className="vc-note">На этот день свободных окон нет</p>
              )}
              {none ? (
                <p className="vc-note">
                  За ближайшие 60 дней подходящих окон нет.
                </p>
              ) : (
                <button className="vc-action" onClick={next}>
                  Следующий свободный день <Icon name="next" />
                </button>
              )}
            </>
          )}
        </>
      )}
    </dialog>
  )
}
