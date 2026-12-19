'use client'

import { useState } from 'react'
import { useAtomValue } from 'jotai'
import { faPencilAlt, faTrashAlt, faCheck, faRotateLeft } from '@fortawesome/free-solid-svg-icons'
import { modalsFuncAtom } from '@state/atoms'
import { personalError, usePersonalMutation } from '@helpers/usePersonalItems'
import { movePersonalItem } from '@helpers/personalItems.mjs'
import { moveDateToDayOffset } from '@helpers/upcomingEventsOverview'
import useSnackbar from '@helpers/useSnackbar'
import getPersonFullName from '@helpers/getPersonFullName'
import openPersonalItem from '@layouts/modals/modalsFunc/personalItemFunc'
import openAttentionTaskDateModal from '@layouts/modals/modalsFunc/attentionTaskDateFunc'
import AppButton from './AppButton'
import IconActionButton from './IconActionButton'
import SurfaceCard from './SurfaceCard'
import TaskPostponeActions from './TaskPostponeActions'
import styles from '@layouts/content/WorkAgenda.module.css'

export const taskTime = (date) => date ? new Date(date).toLocaleString('ru-RU', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
}) : 'Без срока'

export const personalTime = (item) => {
  if (!item.endAt) return taskTime(item.startAt)
  const end = new Date(item.endAt)
  const sameDay = new Date(item.startAt).toDateString() === end.toDateString()
  const until = sameDay
    ? end.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
    : taskTime(end)
  return `${taskTime(item.startAt)} – ${until}`
}

export default function PersonalItemCard({ item, client, attention = false, className }) {
  const modals = useAtomValue(modalsFuncAtom)
  const snackbar = useSnackbar()
  const { mutateAsync, isPending } = usePersonalMutation()
  const [postpone, setPostpone] = useState(false)
  const done = item.status === 'completed'
  const label = item.kind === 'event' ? 'Событие' : 'Задача'
  const date = item.startAt ?? item.remindAt
  const edit = () => openPersonalItem(modals, { item })
  const save = async (operation, message) => {
    try {
      await mutateAsync({ item, ...operation })
      snackbar.success(message)
      setPostpone(false)
    } catch (reason) {
      snackbar.error(personalError(reason))
    }
  }
  const remove = () => modals.add({
    title: item.kind === 'event' ? 'Удалить событие?' : 'Удалить задачу?',
    text: item.title,
    confirmButtonName: 'Удалить',
    confirmButtonVariant: 'danger',
    declineButtonBgClassName: 'bg-transparent',
    closeButtonName: 'Отмена',
    waitForConfirm: true,
    onConfirm: () => save({ remove: true }, 'Запись удалена'),
  })
  const moved = (next) => item.startAt
    ? movePersonalItem(item, next)
    : { remindAt: next.toISOString() }

  return (
    <SurfaceCard className={attention ? 'attention-layer-card' : className}>
      <div className="flex items-start gap-1">
        <IconActionButton
          title={`${done ? 'Вернуть в работу' : 'Отметить выполненным'} «${item.title}»`}
          icon={done ? faRotateLeft : faCheck} variant={done ? 'neutral' : 'success'}
          disabled={isPending}
          onClick={() => save({ fields: { status: done ? 'open' : 'completed' } },
            done ? 'Запись возвращена в работу' : 'Отмечено как выполненное')} />
        <div className="min-w-0 flex-1 px-1">
          <div className={styles.meta}>
            <span className={styles.time}>{personalTime(item)}</span>
            <span>{label}{done ? ' · Выполнено' : ''}</span>
          </div>
          <button type="button" onClick={edit} disabled={isPending}
            className={`card-title cursor-pointer text-left font-semibold wrap-anywhere hover:underline ${done ? 'line-through' : ''}`}>
            {item.title}
          </button>
          {item.remindAt && !done ? (
            <div className="card-muted text-xs">Напоминание · {taskTime(item.remindAt)}</div>
          ) : null}
          {client ? (
            <button type="button" onClick={() => modals.client.view(client._id)}
              className="text-general cursor-pointer text-left text-sm wrap-anywhere hover:underline">
              {getPersonFullName(client, { fallback: 'Клиент' })}
            </button>
          ) : null}
        </div>
        <div className="flex shrink-0 gap-1">
          <IconActionButton icon={faPencilAlt} variant="warning" disabled={isPending}
            title={`Редактировать «${item.title}»`} onClick={edit} />
          <IconActionButton icon={faTrashAlt} variant="danger" disabled={isPending}
            title={`Удалить «${item.title}»`} onClick={remove} />
        </div>
      </div>
      {item.description ? <p className="card-muted mt-2 line-clamp-2 text-sm whitespace-pre-wrap wrap-anywhere">{item.description}</p> : null}
      {!done && date && !attention ? (
        <AppButton size="sm" variant="ghost" className="mt-1 min-h-10" disabled={isPending}
          aria-expanded={postpone} onClick={() => setPostpone(!postpone)}>
          {postpone ? 'Свернуть' : 'Перенести'}
        </AppButton>
      ) : null}
      {!done && date && (attention || postpone) ? (
        <TaskPostponeActions disabled={isPending}
          onPostpone={(days) => save({ fields: moved(moveDateToDayOffset(date, days)) }, 'Срок перенесён')}
          onSelectDate={() => openAttentionTaskDateModal({
            modalsFunc: modals, date,
            onConfirm: async (next) => {
              await mutateAsync({ item, fields: moved(next) })
              snackbar.success('Срок перенесён')
              setPostpone(false)
            },
          })}
        />
      ) : null}
    </SurfaceCard>
  )
}
