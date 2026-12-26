'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Icon from '@components/CabinetIcon'
import EventCard from '@layouts/cards/EventCard'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { useAgendaNow } from '@helpers/usePersonalItems'
import { linkedEventTiming } from '@helpers/additionalEvents'
import { dayKey, clock, dayTitle, dayStart, prettyDay } from './WorkAgendaData.mjs'
import { Caption, ContactButtons, Initials, TextLink } from './WorkAgendaChrome'
import s from './WorkAgendaPanels.module.css'

export function dueTime(row, short = false) {
  if (!row.date) return 'Без срока'
  return clock(row.date) + (row.end
    ? '–' + (+dayStart(row.end) !== +dayStart(row.date) && !short ? prettyDay(row.end) + ' ' : '') + clock(row.end)
    : '')
}

const dateLine = (row, now) => {
  if (!row.date) return 'Без срока'
  const prefix = Math.abs(+dayStart(row.date) - +dayStart(now)) <= 86400000
    ? dayTitle(row.date, now) + ', ' : ''
  const date = prettyDay(row.date, { month: 'long', ...(new Date(row.date).getFullYear() !== now.getFullYear() && { year: 'numeric' }) })
  return prefix + date + ' · ' + dueTime(row)
}

export function openTaskPanel(agenda, row) {
  agenda.modals.add({
    title: row.kind === 'event' ? 'Событие' : row.kind === 'deposit' ? 'Задаток' : 'Задача',
    showDecline: false, onConfirm: true, confirmButtonName: 'Закрыть',
    Children: TaskDetail, childrenProps: { row, agenda },
  })
}

function DepositActions({ row, agenda, action, closeModal }) {
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const cancel = async () => {
    if (saving) return
    setSaving(true)
    if (await agenda.cancelDeposit(row)) closeModal?.()
    setSaving(false)
  }
  if (confirming) return <>
    <p className={s.cancelPrompt} role="status">
      Отменить ожидание задатка? Срок и ожидаемая сумма будут очищены. Платежи не изменятся.
    </p>
    <button type="button" className={s.cancelDeposit} disabled={saving} onClick={cancel}>
      {saving ? 'Отменяем…' : 'Да, отменить'}
    </button>
    <button type="button" disabled={saving} onClick={() => setConfirming(false)}>Оставить</button>
  </>
  return <>
    <button type="button" className={s.main} onClick={action(agenda.receive)}>
      <Icon name="wallet" size={18} />Внести задаток
    </button>
    <button type="button" onClick={action(agenda.move)}><Icon name="reschedule" size={18} />
      {row.date ? 'Перенести' : 'Выбрать срок'}</button>
    <button type="button" className={s.cancelWait} onClick={() => setConfirming(true)}>
      <Icon name="close" size={18} />Отменить ожидание
    </button>
  </>
}

export default function TaskDetail({ row, agenda, onSelect, closeModal, now: suppliedNow }) {
  const terms = useWorkItemTerminology()
  const router = useRouter()
  const [saving, setSaving] = useState(false)
  const { event, personal, title, note, done, overdue } = row
  const money = row.kind === 'deposit'
  const personalEvent = personal?.kind === 'event'
  const linkedEvent = Boolean(event) && !personal && row.kind === 'event'
  const liveNow = useAgendaNow(!suppliedNow && Boolean(event), event?.additionalEvents)
  const now = suppliedNow ?? liveNow
  const timing = linkedEventTiming(row.task, now)
  const meeting = personalEvent || linkedEvent
  const locked = agenda.locked(row)
  const draft = event?.status === 'draft'
  const linked = draft ? 'заявке' : terms.dative
  const role = money ? 'Ожидание задатка' : personalEvent ? 'Личное событие'
    : linkedEvent ? 'Событие по ' + linked
    : personal ? 'Личная задача' : 'Задача по ' + linked
  const status = linkedEvent ? timing.linkedLabel : done ? (personalEvent ? 'Завершено' : 'Выполнено') : overdue ? 'Просрочено' : ''
  const contacts = [
    ...(row.client ? [{ name: row.name, client: row.client, comment: 'Клиент' }] : []),
    ...(event?.otherContacts || []).map(({ clientId, comment }) => ({
      ...agenda.contacts.get(String(clientId)), comment: comment || 'Доп. контакт',
    })),
  ]
  const others = event ? agenda.tasks.filter(other => other.event?._id === event._id && other.key !== row.key && !other.done)
    .map(other => other.task?.kind === 'event' ? { ...other, ...linkedEventTiming(other.task, now) } : other)
    .filter(other => other.linkedPhase !== 'past')
    .sort((a, b) => (Date.parse(a.date) || Infinity) - (Date.parse(b.date) || Infinity)) : []
  const action = callback => () => {
    closeModal?.()
    callback(row)
  }
  const toggle = async () => {
    if (saving) return
    setSaving(true)
    if (await agenda.toggle(row)) closeModal?.()
    setSaving(false)
  }
  return <section className={s.detail} data-dialog={!!closeModal} aria-label="Подробности записи">
    <div className={s.detailTop}>
      <span><Icon name={money ? 'wallet' : meeting ? 'date' : 'task'} size={18} />{role}</span>
      {!money && !locked && <>
        <button type="button" className={s.link} aria-label={'Редактировать «' + title + '»'} onClick={action(agenda.edit)}>
          <Icon name="edit" size={16} /><span>Изменить</span>
        </button>
        <button type="button" className={s.trash} aria-label={'Удалить «' + title + '»'} onClick={action(agenda.remove)}>
          <Icon name="trash" size={17} />
        </button>
      </>}
    </div>
    <div className={s.detailMain}>
      <h2>{title}</h2>
      <div className={s.due} data-phase={timing.linkedPhase} data-state={done ? 'done' : overdue ? 'late' : ''}>
        <Icon name="clock" size={16} /><span>{dateLine(row, now)}</span>{status && <b>{status}</b>}
      </div>
      {note && <p className={s.note}>{note}</p>}
      {personal?.remindAt && <p className={s.reminder}>Напоминание · {dateLine({ date: personal.remindAt }, now)}</p>}
      {!locked && <div className={s.detailActions}>
        {money ? <DepositActions key={row.key} row={row} agenda={agenda} action={action} closeModal={closeModal} /> : linkedEvent ? null : <button type="button" className={s.main} onClick={toggle} disabled={saving || !!agenda.busy}>
          <Icon name={done ? 'back' : 'check'} size={18} />{done ? 'Вернуть в работу' : personalEvent ? 'Завершить' : 'Выполнить'}
        </button>}
        {!money && !done && <button type="button" onClick={action(agenda.move)}><Icon name="reschedule" size={18} />
          {row.date ? 'Перенести' : 'Выбрать срок'}</button>}
        {meeting && row.date && <button type="button" onClick={action(() => router.push('/cabinet/eventsUpcoming?view=calendar&date=' + dayKey(new Date(row.date))))}>
          <Icon name="date" size={18} />В календаре</button>}
      </div>}
      {!!contacts.length && <>
        <h3>Клиент и контакты</h3>
        {contacts.map(({ client, name, comment }, index) =>
          <div className={s.contact} key={index}>
            <button type="button" className={s.person} disabled={!client} onClick={() => agenda.modals.client.view(client._id)}>
              <Initials name={name || comment} index={index + 2} />
              <Caption title={name || 'Контакт'} sub={[comment, client?.phone].filter(Boolean).join(' · ')} />
            </button>
            <ContactButtons client={client} compact />
          </div>
        )}
      </>}
      {event && <>
        <h3>{draft ? 'Заявка' : terms.labelCapitalized}
          <TextLink onClick={() => agenda.view(row)}>Открыть</TextLink>
        </h3>
        <EventCard eventId={event._id} event={event} showClient={false} noHorizontalPadding />
        <button type="button" className={s.link} onClick={action(() => agenda.modals.event.additionalEvents(event._id))}>
          Задачи и события по {linked}<Icon name="next" size={15} />
        </button>
      </>}
      {!!others.length && <>
        <h3>Ещё по {linked}</h3>
        {others.map(other => <button key={other.key} type="button" className={s.alertLink} data-phase={other.linkedPhase}
          onClick={action(() => onSelect ? onSelect(other) : openTaskPanel(agenda, other))}>
          <Icon name={other.kind === 'deposit' ? 'wallet' : other.kind === 'event' ? 'date' : 'task'} size={17} />
          <Caption title={other.title} sub={[other.linkedLabel, dateLine(other, now)].filter(Boolean).join(' · ')} /><Icon name="next" size={14} />
        </button>)}
      </>}
    </div>
  </section>
}
