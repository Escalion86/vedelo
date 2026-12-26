import { useEffect, useMemo } from 'react'
import { linkedEventTiming } from '@helpers/additionalEvents'
import { useEventClock } from '@helpers/useEventClock'
import CardButtons from '@components/CardButtons'
import Icon from '@components/CabinetIcon'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import styles from './AdditionalEvent.module.css'
import ContactsIconsButtons from '@components/ContactsIconsButtons'
import formatDateTime from '@helpers/formatDateTime'
import { formatEventDateRange } from '@helpers/formatEventDateRange.mjs'
import { formatPhoneWithPlus } from '@helpers/phoneUi'
import getPersonFullName from '@helpers/getPersonFullName'
import { useClientsQuery } from '@helpers/useClientsQuery'
import {
  getEventAddressLine,
  getEventTitle,
} from '@helpers/upcomingEventsOverview'

const EVENT_STATUS_LABELS = Object.freeze({
  draft: 'Заявка',
  active: 'Подтверждено',
  canceled: 'Отменено',
  closed: 'Закрыто',
})

const findClientById = (clients, clientId) => {
  if (!clientId) return null
  const normalizedId = String(clientId)
  return (
    clients.find((client) => String(client?._id) === normalizedId) ?? null
  )
}

const EventContactCard = ({ client, label, comment, modalsFunc }) => {
  const clientName = getPersonFullName(client, {
    fallback: client ? client._id : 'Контакт не найден',
  })
  const phone = formatPhoneWithPlus(client?.phone)
  const openClient = () => {
    if (!client?._id) return
    modalsFunc.client?.view(client._id)
  }
  const ClientLink = client?._id ? 'button' : 'div'
  return (
    <div>
      <ClientLink className={styles.contact} {...(client?._id ? { type: 'button', onClick: openClient } : {})}>
        <span>
          <span className={styles.label}>{label}</span>
          <b>{clientName}</b>
          {comment && <small>{comment}</small>}
          {phone && <small>{phone}</small>}
        </span>
        {client?._id && <Icon name="next" size={17} />}
      </ClientLink>
      {client && <div className={styles.contactActions}>
        <ContactsIconsButtons user={client} showChat compactButtons cabinetIcons />
      </div>}
    </div>
  )
}

const EventContactsBlock = ({ event, clients, isPending, modalsFunc }) => {
  const terms = useWorkItemTerminology()
  const mainClient = useMemo(
    () => findClientById(clients, event?.clientId),
    [clients, event?.clientId]
  )
  const additionalContacts = useMemo(() => {
    const contacts = Array.isArray(event?.otherContacts)
      ? event.otherContacts
      : []
    return contacts
      .map((contact, index) => {
        if (!contact?.clientId && !contact?.comment) return null
        return {
          key: `${contact?.clientId || 'contact'}-${index}`,
          client: findClientById(clients, contact?.clientId),
          comment:
            typeof contact?.comment === 'string' ? contact.comment : '',
        }
      })
      .filter(Boolean)
  }, [clients, event?.otherContacts])
  const hasContactReferences = Boolean(
    event?.clientId || additionalContacts.length > 0
  )

  return (
    <section className={styles.section}>
      <h3>Контакты {terms.genitive}</h3>
      {isPending && hasContactReferences ? (
        <div className={styles.section} aria-label={'Загружаем контакты ' + terms.genitive} aria-busy="true">
          <div className={styles.loading} />
          {additionalContacts.length > 0 && <div className={styles.loading} />}
        </div>
      ) : (
        <>
          <div className={styles.contacts}>
            {event?.clientId ? (
              <EventContactCard client={mainClient} label="Клиент" modalsFunc={modalsFunc} />
            ) : <p className={styles.label}>Клиент не указан</p>}
          </div>
          {additionalContacts.length > 0 && <>
            <h3>Доп. контакты</h3>
            <div className={styles.contacts}>
              {additionalContacts.map(contact => (
                <EventContactCard key={contact.key} client={contact.client} label="Доп. контакт"
                  comment={contact.comment} modalsFunc={modalsFunc} />
              ))}
            </div>
          </>}
        </>
      )}
    </section>
  )
}

const EventReferenceCard = ({ event, onOpen }) => {
  const terms = useWorkItemTerminology()
  const address = getEventAddressLine(event)
  const statusLabel = EVENT_STATUS_LABELS[event?.status]
  const title = getEventTitle(event)
  return (
    <button type="button" className={styles.record} onClick={onOpen}
      aria-label={'Открыть ' + terms.accusative + ' «' + title + '»'}>
      <span className={styles.line}>
        {terms.labelCapitalized}
        {statusLabel && <span className={styles.badge}>{statusLabel}</span>}
      </span>
      <span className={styles.line}>
        <strong>{title}</strong><Icon name="next" size={17} />
      </span>
      <span className={styles.when}><Icon name="date" size={16} />
        {event?.eventDate ? formatDateTime(event.eventDate) : 'Без даты'}
      </span>
      {address && <span className={styles.when}><Icon name="pin" size={16} />{address}</span>}
    </button>
  )
}

const openEventAdditionalEventViewModal = ({
  modalsFunc,
  event,
  item,
  index,
  onToggleDone,
  onEdit,
  onDelete,
  onOpenEvent,
}) => {
  if (!modalsFunc?.add || !item) return
  const isEventKind = item?.kind === 'event'
  const displayDate = isEventKind
    ? item?.date
    : item?.done ? item?.doneAt ?? item?.date : item?.date
  const displayDateLabel = isEventKind
    ? 'Дата и время'
    : item?.done ? 'Дата выполнения' : 'Дата и время'
  const displayWhen =
    isEventKind && item?.dateEnd
      ? formatEventDateRange(displayDate, item.dateEnd)
      : formatDateTime(displayDate) || 'Без даты'

  const AdditionalEventViewContent = ({ closeModal, setTopLeftComponent }) => {
    const now = useEventClock(isEventKind, item)
    const { linkedPhase, linkedLabel } = linkedEventTiming(item, now)
    const { data: clients = [], isPending: areClientsPending } =
      useClientsQuery()
    const handleOpenEvent = () => {
      closeModal?.()
      setTimeout(() => onOpenEvent?.(event), 150)
    }

    useEffect(() => {
      if (!setTopLeftComponent) return
      setTopLeftComponent(() => (
        <CardButtons
          item={{
            _id: `${event?._id || 'event'}-additional-${index}`,
            status: 'active',
          }}
          typeOfItem="event"
          minimalActions
          alwaysCompact
          dropDownPlacement="left"
          showAdditionalEventsButton={false}
          showCloneButton={false}
          showHistoryButton={false}
          showStatusButton={false}
          onEdit={() => {
            closeModal?.()
            onEdit?.(index)
          }}
          onDelete={() =>
            modalsFunc.confirm({
              title: isEventKind ? 'Удаление события' : 'Удаление задачи',
              text: isEventKind ? 'Удалить это событие?' : 'Удалить эту задачу?',
              onConfirm: async () => {
                await onDelete?.(index)
                closeModal?.()
              },
            })
          }
        />
      ))
    }, [closeModal, setTopLeftComponent])

    return (
      <div className={styles.detail} data-state={linkedPhase}>
        <dl className={styles.info}>
          <div className={styles.line}>
            <dt>Тип</dt>
            <dd>{isEventKind ? 'Событие' : 'Задача'}{linkedLabel && ` · ${linkedLabel}`}</dd>
          </div>
          <div className={styles.line}>
            <dt>{displayDateLabel}</dt>
            <dd>{displayWhen}</dd>
          </div>
          {!isEventKind && (
            <div className={styles.line}>
              <dt>Статус</dt>
              <dd className={styles.badge} data-done={Boolean(item?.done)}>
                <Icon name={item?.done ? 'check' : 'clock'} size={15} />
                {item?.done ? 'Выполнено' : 'Активно'}
              </dd>
            </div>
          )}
          {item?.description && <div className={styles.note}>
            <dt>Описание</dt><dd>{item.description}</dd>
          </div>}
        </dl>
        <EventReferenceCard event={event} onOpen={handleOpenEvent} />
        <EventContactsBlock
          event={event}
          clients={clients}
          isPending={areClientsPending}
          modalsFunc={modalsFunc}
        />
      </div>
    )
  }

  modalsFunc.add({
    contentClassName: 'cabinet-task-detail',
    title: item?.title || (isEventKind ? `Событие #${index + 1}` : `Задача #${index + 1}`),
    ...(isEventKind
      ? {
          confirmButtonName: 'Закрыть',
          showDecline: false,
          onConfirm: true,
        }
      : {
          confirmButtonName: item?.done ? 'Возобновить' : 'Выполнено',
          declineButtonName: 'Закрыть',
          showDecline: true,
          onConfirm: () => onToggleDone?.(index),
        }),
    Children: AdditionalEventViewContent,
  })
}

export default openEventAdditionalEventViewModal
