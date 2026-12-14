'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import { useClientsQuery } from '@helpers/useClientsQuery'
import { useEventsQuery } from '@helpers/useEventsQuery'
import { usePersonalItems } from '@helpers/usePersonalItems'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { getAdditionalEventsDisplayGroups } from '@helpers/additionalEvents'
import { taskRows } from '@helpers/personalItems.mjs'
import openPersonalItem from '@layouts/modals/modalsFunc/personalItemFunc'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import PersonalItemCard, { taskTime } from '@components/PersonalItemCard'
import QuickActionButtons from '@components/QuickActionButtons'
import SurfaceCard from '@components/SurfaceCard'

const LinkedTask = ({ row, terms, modals }) => (
  <SurfaceCard>
    <div className="card-muted text-xs">По {terms.dative}{row.done ? ' · Выполнено' : ''}</div>
    <button type="button" className="card-title cursor-pointer text-left font-semibold wrap-anywhere hover:underline"
      onClick={() => modals.event.additionalEvents(row.event._id)}>
      {row.task.title || 'Задача'}
    </button>
    <div className="mt-1 text-sm">{taskTime(row.date)}</div>
    {row.task.description ? (
      <p className="card-muted mt-2 line-clamp-2 text-sm whitespace-pre-wrap wrap-anywhere">{row.task.description}</p>
    ) : null}
    <AppButton variant="ghost" size="sm" className="mt-1 min-h-10 max-w-full text-left whitespace-normal wrap-anywhere"
      onClick={() => modals.event.view(row.event._id)}>
      {row.event.eventType || terms.labelCapitalized} · {taskTime(row.event.eventDate)}
    </AppButton>
  </SurfaceCard>
)

export default function TasksContent({ onHeaderCountChange }) {
  const modals = useAtomValue(modalsFuncAtom)
  const terms = useWorkItemTerminology()
  const personal = usePersonalItems()
  const linked = useEventsQuery()
  const { data: clients } = useClientsQuery()
  const [scope, setScope] = useState('all')
  const [status, setStatus] = useState('all')
  const [now, setNow] = useState(() => new Date())
  const target = useSearchParams()?.get('personalItemId')
  const opened = useRef(null)
  const pending = (scope !== 'linked' && personal.isPending) || (scope !== 'personal' && linked.isPending)
  const clientsById = useMemo(() => new Map((clients ?? []).map((client) => [client._id, client])), [clients])
  const rows = useMemo(() => taskRows(personal.data ?? [], linked.data?.data ?? [], scope),
    [personal.data, linked.data, scope])
  const groups = useMemo(() => getAdditionalEventsDisplayGroups(rows, now).filter(({ key }) =>
    status === 'all' || (key === 'completed') === (status === 'completed')
  ), [rows, now, status])

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    onHeaderCountChange?.(pending ? null : rows.filter((row) => !row.done).length)
  }, [pending, rows, onHeaderCountChange])

  const selected = target && personal.data?.find((item) => item._id === target)
  useEffect(() => {
    if (!target) {
      opened.current = null
    } else if (selected && !personal.isFetching && modals?.add && opened.current !== target) {
      opened.current = target
      openPersonalItem(modals, { item: selected })
    }
  }, [modals, target, selected, personal.isFetching])

  return (
    <div className="h-full min-h-0 overflow-y-auto p-3 laptop:p-4">
      <div className="mx-auto flex max-w-3xl flex-col gap-4 pb-6">
        <div className="flex flex-wrap gap-2">
          <AppButton onClick={() => openPersonalItem(modals)}>+ Задача</AppButton>
          <AppButton variant="secondary" onClick={() => openPersonalItem(modals, { kind: 'event' })}>
            + Событие
          </AppButton>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <QuickActionButtons buttonClassName="min-h-10 rounded-full" actions={[
            ['all', 'Все'], ['personal', 'Без привязки'], ['linked', 'По ' + terms.pluralDative],
          ].map(([key, label]) => ({ key, label, selected: scope === key, onClick: () => setScope(key) }))} />
          <QuickActionButtons buttonClassName="min-h-10 rounded-full" actions={[
            ['all', 'Все статусы'], ['open', 'Открытые'], ['completed', 'Выполненные'],
          ].map(([key, label]) => ({ key, label, selected: status === key, onClick: () => setStatus(key) }))} />
        </div>
        {personal.isError && scope !== 'linked' ? (
          <Notice tone="error" role="alert">Задачи и события без привязки не загрузились.{' '}
            <AppButton size="sm" variant="secondary" onClick={() => personal.refetch()}>Повторить</AppButton>
          </Notice>
        ) : null}
        {linked.isError && scope !== 'personal' ? (
          <Notice tone="error" role="alert">Задачи по {terms.pluralDative} не загрузились.{' '}
            <AppButton size="sm" variant="secondary" onClick={() => linked.refetch()}>Повторить</AppButton>
          </Notice>
        ) : null}
        {target && personal.isSuccess && !personal.isFetching && !selected ? (
          <Notice role="status">Запись удалена или недоступна.</Notice>
        ) : null}
        {pending ? <p role="status">Загружаем задачи и события…</p> : null}
        {!pending && !groups.length && !(personal.isError || linked.isError) ? (
          <p className="card-muted" role="status">
            {status !== 'all' ? 'Нет записей с таким статусом.' : scope === 'linked'
              ? `Добавьте задачу в карточке ${terms.genitive}.`
              : 'Пока нет записей. Создайте задачу или запланируйте событие.'}
          </p>
        ) : null}
        {groups.map(({ key, label, items }) => (
          <section key={key} className="flex flex-col gap-2">
            <h2 className="card-title font-semibold">
              <span className="task-group-title" data-tone={key}>{label}</span>
              <span className="card-muted ml-2 text-sm">{items.length}</span>
            </h2>
            {items.map((row) => row.personal ? (
              <PersonalItemCard key={row.key} item={row.personal} client={clientsById.get(row.personal.clientId)} />
            ) : (
              <LinkedTask key={row.key} row={row} terms={terms} modals={modals} />
            ))}
          </section>
        ))}
      </div>
    </div>
  )
}
