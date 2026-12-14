'use client'

import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import servicesAtom from '@state/atoms/servicesAtom'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { getEventCardTitle } from '@helpers/eventCardTitle.mjs'
import formatDate from '@helpers/formatDate'
import formatAddress from '@helpers/formatAddress'
import RelationSelect from './RelationSelect'

export default function EventPicker({ selectedEvent, selectedEventId, ...field }) {
  const { event } = useAtomValue(modalsFuncAtom)
  const services = useAtomValue(servicesAtom)
  const terms = useWorkItemTerminology()
  const title = selectedEvent ? getEventCardTitle(selectedEvent, services) : 'Не выбрано'
  const date = selectedEvent?.eventDate
  return (
    <RelationSelect
      {...field}
      label={terms.labelCapitalized}
      value={selectedEventId}
      selectTitle={`Выбрать ${terms.accusative}`}
      viewTitle={`Просмотреть ${terms.accusative}`}
      onView={event?.view && (() => event.view(selectedEventId))}
      editTitle={`Редактировать ${terms.accusative}`}
      onEdit={() => event.edit(selectedEventId)}
      clearTitle={`Очистить выбор ${terms.genitive}`}
      createTitle={`Создать ${terms.accusative}`}
    >
      <span className="block truncate" title={title}>{title}</span>
      {selectedEvent ? (
        <span className="block text-sm text-gray-500">
          {date ? (
            <span className="block">
              {formatDate(date, false, true)}{' '}
              {new Date(date).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
            </span>
          ) : null}
          <span className="block break-words">
            {formatAddress(selectedEvent.address, 'Локация не указана')}
          </span>
        </span>
      ) : null}
    </RelationSelect>
  )
}
