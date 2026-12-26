import { useRef } from 'react'
import Icon from '@components/CabinetIcon'
import { calendarConflicts, timeLabel } from '@helpers/cabinetCalendar.mjs'

const weekNames = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const hours = Array.from({ length: 9 }, (_, i) => i * 3)
const pct = (n) => n / 14.4 + '%'
const Mark = ({ kind, transferred, phase }) => (
  <i
    className="vc-mark"
    data-cal-kind={kind}
    data-phase={phase}
    data-transferred={transferred || undefined}
  />
)

export function DayScale({ items, pairs, small, findSlot }) {
  const lo = small
    ? 0
    : Math.min(540, ...items.map((x) => Math.floor(x.a / 180) * 180))
  const hi = small
    ? 1440
    : Math.max(
        1260,
        ...items.map((x) => Math.ceil((x.unknown ? x.a : x.b) / 180) * 180)
      )
  const percent = (minutes) => (100 * minutes) / (hi - lo) + '%'
  const style = ({ a, b, unknown }) => ({
    left: percent(Math.min(a - lo, (hi - lo) * 0.991)),
    width: percent(unknown ? 0 : Math.min(b, hi) - a),
  })
  const ordered = [...items].sort(
    (a, b) => Number(a.kind === 'task') - Number(b.kind === 'task')
  )
  const scale = (
    <span className={small ? 'kc-ruler' : 'vc-track'} aria-hidden="true">
      {ordered.map((item) => (
        <i
          key={item.key}
          data-cal-kind={item.kind}
          data-phase={item.linkedPhase}
          data-transferred={item.event?.isTransferred || undefined}
          data-uncertain={item.unknown || undefined}
          style={style(item)}
        />
      ))}
      {pairs.map((pair, i) => (
        <i
          key={i}
          className={small ? 'kc-red' : 'vc-overlap'}
          style={style(pair)}
        />
      ))}
    </span>
  )
  const Track = findSlot ? 'button' : 'div'
  return small ? (
    scale
  ) : (
    <Track
      className="vc-scale"
      onClick={findSlot}
      aria-label={findSlot ? 'Подобрать свободное время' : undefined}
    >
      {scale}
      <span className="vc-labels" aria-hidden="true">
        {hours
          .filter((h) => h * 60 >= lo && h * 60 <= hi)
          .map((h) => (
            <span key={h}>{String(h).padStart(2, '0')}</span>
          ))}
      </span>
    </Track>
  )
}

function WeekLane({ items, pairs }) {
  return (
    <span className="kc-lane" aria-hidden="true">
      {hours.map((h) => (
        <i className="kc-hour" key={h} style={{ top: pct(h * 60) }} />
      ))}
      {items.map((item) =>
        item.kind === 'task' ? (
          <i className="kc-dot" key={item.key} style={{ top: pct(item.a) }} />
        ) : (
          <span
            className="kc-period"
            data-cal-kind={item.kind}
            data-phase={item.linkedPhase}
            data-transferred={item.event?.isTransferred || undefined}
            title={item.event?.isTransferred ? 'Передано коллеге' : undefined}
            key={item.key}
            style={{
              top: pct(item.a),
              height: pct(item.b - item.a),
              minHeight: 3,
            }}
          >
            <span>{timeLabel(item.a)}</span>
            {item.event?.isTransferred && (
              <Icon name="share" size={10} className="kc-transfer" />
            )}
            <small>
              {item.title}
              <em>{item.name}</em>
            </small>
          </span>
        )
      )}
      {pairs.map(({ a, b }, i) => (
        <i
          key={i}
          className="kc-over"
          style={{ top: pct(a), height: pct(b - a) }}
        />
      ))}
    </span>
  )
}

function DesktopDay({ day, items, pairs, week, index, rows }) {
  const head = (
    <span className="kc-cellhead">
      <b>{day.getDate()}</b>
      {!!pairs.length && (
        <span className="kc-danger">
          <Icon name="warn" size={14} />
        </span>
      )}
    </span>
  )
  if (week)
    return (
      <>
        <span className="kc-wh">
          {weekNames[index]}
          {head}
        </span>
        <WeekLane items={items} pairs={pairs} />
      </>
    )
  const limit = rows === 6 ? 2 : 3
  return (
    <>
      {head}
      <span className="kc-stamps">
        {items.slice(0, limit).map((item) => (
          <span
            className="kc-mark"
            data-cal-kind={item.kind}
            data-phase={item.linkedPhase}
            data-transferred={item.event?.isTransferred || undefined}
            key={item.key}
          >
            <Mark kind={item.kind} transferred={item.event?.isTransferred} />
            {item.event?.isTransferred && (
              <Icon name="share" size={10} className="kc-transfer" />
            )}
            <span className="kc-time">
              {timeLabel(item.a)}
              {!item.unknown && item.b > item.a && (
                <span>–{timeLabel(item.b)}</span>
              )}
            </span>
          </span>
        ))}
        {items.length > limit && (
          <span className="kc-more">+{items.length - limit}</span>
        )}
      </span>
      {!!items.length && <DayScale items={items} pairs={pairs} small />}
    </>
  )
}

export default function CalendarGrid({
  days,
  entries,
  today,
  selected,
  wide,
  week,
  toggle,
  step,
  choose,
  labels,
  visible = {},
  onToggleVisible,
}) {
  const rows = days.length / 7
  const legendEntries = Object.entries(labels).filter(
    ([, label], index, all) =>
      all.findIndex(([, otherLabel]) => otherLabel === label) === index
  )
  const desktopWeek = wide && week
  const folded = !wide && week
  const selectedRow = Math.floor(days.findIndex((day) => +day === +selected) / 7)
  const gesture = useRef(null)
  const swiped = useRef(false)
  const startSwipe = (event) => {
    swiped.current = false
    gesture.current = folded && event.isPrimary && event.pointerType !== 'mouse'
      ? { x: event.clientX, y: event.clientY, id: event.pointerId }
      : null
  }
  const finishSwipe = (event) => {
    const start = gesture.current
    gesture.current = null
    if (!folded || !start || start.id !== event.pointerId) return
    const dx = event.clientX - start.x
    if (Math.abs(dx) < 44 || Math.abs(dx) < Math.abs(event.clientY - start.y) * 1.5) return
    swiped.current = true
    step(dx < 0 ? 1 : -1)
  }
  const legendButton = (kind, label, transferred = false) => {
    const shown = visible[kind] !== false
    return (
      <button
        key={kind}
        type="button"
        className="vc-key-item"
        aria-pressed={shown}
        title={`${shown ? 'Скрыть' : 'Показать'} «${label}»`}
        onClick={() => onToggleVisible?.(kind)}
      >
        <Mark
          kind={transferred ? 'lead' : kind}
          transferred={transferred}
        />
        {label}
      </button>
    )
  }
  const legend = (
    <div className={wide ? 'vc-key kc-key' : 'vc-key'}>
      {legendEntries.map(([kind, label]) => legendButton(kind, label))}
      {legendButton('transferred', 'Передано', true)}
      {wide ? (
        <span className="kc-key-alert">
          <Icon name="warn" />
          Пересечение
        </span>
      ) : (
        <button
          aria-expanded="true"
          aria-label="Свернуть до недели"
          onClick={toggle}
        >
          <Icon name="up" />
        </button>
      )}
    </div>
  )
  return (
    <>
      <div
        className={wide ? 'vc-calendar kc-calendar' : 'vc-calendar'}
        onPointerDown={startSwipe}
        onPointerUp={finishSwipe}
        onPointerCancel={() => { gesture.current = null }}
        onClickCapture={(event) => {
          if (swiped.current && event.detail) event.stopPropagation()
        }}
      >
        {!desktopWeek && (
          <div
            className={wide ? 'vc-weeknames kc-weeknames' : 'vc-weeknames'}
            aria-hidden="true"
          >
            {weekNames.map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
        )}
        <div
          role="group"
          aria-label="Дни календаря"
          className={wide ? (week ? 'kc-week' : 'kc-month') : 'vc-days'}
          data-rows={rows}
          style={{ '--kc-rows': rows }}
        >
          {desktopWeek && (
            <div className="kc-axis">
              {hours.map((h) => (
                <span key={h} style={{ top: pct(h * 60) }}>
                  {h}
                </span>
              ))}
            </div>
          )}
          {days.map((day, index) => {
            const items = entries.get(+day) ?? []
            const pairs = calendarConflicts(items)
            const outside = day.getMonth() !== selected.getMonth()
            const className = [
              'vc-day',
              wide && (week ? 'kc-weekday' : 'kc-monthday'),
              outside && (wide ? 'kc-out' : 'vc-outside'),
              wide && day < today && 'kc-past',
            ]
              .filter(Boolean)
              .join(' ')
            const dateLabel = day.toLocaleDateString('ru-RU', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
            })
            return (
              <button
                className={className}
                key={+day}
                data-folded-out={(folded && Math.floor(index / 7) !== selectedRow) || undefined}
                aria-pressed={+day === +selected}
                aria-expanded={!wide && +day === +selected ? !week : undefined}
                aria-current={+day === +today ? 'date' : undefined}
                data-weekend={index % 7 > 4 || undefined}
                aria-label={[
                  dateLabel,
                  pairs.length ? 'Есть пересечение' : '',
                  ...items.map(
                    (item) =>
                      timeLabel(item.a) +
                      ' ' +
                      item.title +
                      (item.linkedLabel ? ' — ' + item.linkedLabel : '') +
                      (item.event?.isTransferred ? ' — передано коллеге' : '')
                  ),
                ]
                  .filter(Boolean)
                  .join(', ')}
                onClick={() => {
                  if (!wide && +day === +selected) toggle()
                  else choose(day)
                }}
              >
                {wide ? (
                  <DesktopDay {...{ day, items, pairs, week, index, rows }} />
                ) : (
                  <>
                    <b>{day.getDate()}</b>
                    <span className="vc-signs">
                      {items.slice(0, 4).map((row) => (
                        <Mark
                          kind={row.kind}
                          phase={row.linkedPhase}
                          transferred={row.event?.isTransferred}
                          key={row.key}
                        />
                      ))}
                      {items.length > 4 && <small>+</small>}
                    </span>
                    {!!pairs.length && <i className="vc-busy">!</i>}
                  </>
                )}
              </button>
            )
          })}
        </div>
        {wide && legend}
      </div>
      {!wide && legend}
    </>
  )
}
