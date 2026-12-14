import { MenuRow } from './MenuRow'
import type { EventsFilter } from './EventsScope'

export function EventsSubmenu({ scope, onSelect }: {
  scope: EventsFilter | 'tasks'; onSelect: (scope: 'upcoming' | 'past' | 'tasks') => void
}) {
  return <>
    <MenuRow title="Предстоящие" icon="calendar-arrow-right" selected={scope === 'upcoming'} onPress={() => onSelect('upcoming')} />
    <MenuRow title="Прошедшие" icon="calendar-check-outline" selected={scope === 'past'} onPress={() => onSelect('past')} />
    <MenuRow title="Задачи" icon="checkbox-marked-circle-outline" selected={scope === 'tasks'} onPress={() => onSelect('tasks')} />
  </>
}
