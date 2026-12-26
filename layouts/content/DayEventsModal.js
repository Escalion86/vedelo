'use client'

import { usePersonalItems } from '@helpers/usePersonalItems'
import { useEventClock } from '@helpers/useEventClock'
import { linkedEventTiming } from '@helpers/additionalEvents'
import agendaStyles from './WorkAgendaPanels.module.css'
import { personalCalendarItems } from '@helpers/personalItems.mjs'
import PersonalItemCard from '@components/PersonalItemCard'
import EventCard from '@layouts/cards/EventCard'
import AppButton from '@components/AppButton'

const getCalendarItemTimeLabel = (value) => {
  const date = value ? new Date(value) : null
  if (!date || Number.isNaN(date.getTime())) return 'Время не указано'
  return date.toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

const PersonalDayItems = ({ day }) => {
  const { data = [] } = usePersonalItems()
  const rows = personalCalendarItems(data, [day]).sort(
    (a, b) => a.date - b.date
  )
  return rows.map(({ personal }) => (
    <PersonalItemCard key={personal._id} item={personal} />
  ))
}

const DayEventTime = ({ item }) => {
  const now = useEventClock(item.source?.kind === 'event', item.source)
  const { linkedPhase, linkedLabel } = linkedEventTiming(item.source, now)
  const status = linkedPhase ? linkedLabel || 'Событие' : item.done ? 'Выполнено' : 'Активно'
  return (
    <div className={`text-xs text-gray-600 ${agendaStyles.phase}`} data-phase={linkedPhase}>
      {status} • {getCalendarItemTimeLabel(item.date)}
    </div>
  )
}

const DayEventsModal = ({ day, eventItems, additionalItems, openEvent }) => (
  <div className="flex flex-col gap-2 px-1 py-1">
    <PersonalDayItems day={day} />
    {eventItems.length > 0 ? (
      <>
        <div className="text-sm font-semibold text-gray-700">Мероприятия</div>
        <div className="grid min-w-0">
          {eventItems.map((item) => (
            <EventCard
              key={item.eventId}
              eventId={item.eventId}
              event={item.event}
            />
          ))}
        </div>
      </>
    ) : null}
    {additionalItems.length > 0 ? (
      <>
        <div className="mt-2 text-sm font-semibold text-gray-700">
          Задачи/События
        </div>
        {additionalItems.map((item, index) => (
          <div
            key={`month-day-additional-${item.eventId}-${item.index}-${index}`}
            className="rounded border border-gray-200 bg-white px-3 py-2"
          >
            <div className="text-sm font-semibold text-gray-900">
              {item.title}
            </div>
            <DayEventTime item={item} />
            {item.description ? (
              <div className="text-xs text-gray-600">{item.description}</div>
            ) : null}
            <div className="mt-2">
              <AppButton
                variant="secondary"
                size="sm"
                className="tablet:w-auto w-full rounded-md"
                onClick={() => openEvent?.(item.eventId)}
              >
                Открыть мероприятие
              </AppButton>
            </div>
          </div>
        ))}
      </>
    ) : null}
  </div>
)

export default DayEventsModal
