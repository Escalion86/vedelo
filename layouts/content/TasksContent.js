'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import cn from 'classnames'
import { useSearchParams } from 'next/navigation'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import { useClientsQuery } from '@helpers/useClientsQuery'
import useEventCreateMenu from '@helpers/useEventCreateMenu'
import { useEventsQuery } from '@helpers/useEventsQuery'
import { usePersonalItems } from '@helpers/usePersonalItems'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { getAdditionalEventsDisplayGroups } from '@helpers/additionalEvents'
import { taskRows } from '@helpers/personalItems.mjs'
import openPersonalItem from '@layouts/modals/modalsFunc/personalItemFunc'
import AppButton from '@components/AppButton'
import ContentHeader from '@components/ContentHeader'
import CreateEventFab from '@components/CreateEventFab'
import ListFiltersMenu from '@components/ListFiltersMenu'
import Notice from '@components/Notice'
import PersonalItemCard, { taskTime } from '@components/PersonalItemCard'
import QuickActionButtons from '@components/QuickActionButtons'
import SurfaceCard from '@components/SurfaceCard'
import TaskGroupSection from '@components/TaskGroupSection'

const TaskFilterGroup = ({ label, options, value, onChange }) => (
  <div role="group" aria-label={label}>
    <QuickActionButtons
      buttonClassName="min-h-10 min-w-10 flex-auto rounded-full px-2! shadow-none!"
      actions={options.map(([key, title]) => ({
        key,
        label: title,
        selected: value === key,
        onClick: () => onChange(key),
      }))}
    />
  </div>
)

const LinkedTask = ({ row, terms, modals }) => (
  <SurfaceCard
    className={cn(
      'additional-event-list-card transition',
      row.done && 'additional-event-list-card--done border-emerald-200 bg-emerald-50/60'
    )}
  >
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
  const { items: createItems } = useEventCreateMenu()
  const terms = useWorkItemTerminology()
  const personal = usePersonalItems()
  const linked = useEventsQuery()
  const { data: clients } = useClientsQuery()
  const [scope, setScope] = useState('all')
  const [status, setStatus] = useState('all')
  const activeFilters = [scope, status].filter((value) => value !== 'all').length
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
    <div className="flex h-full min-h-0 flex-col">
      <CreateEventFab
        title="Добавить задачу или событие"
        items={createItems.filter((item) => item.group === 'personal')}
      />
      <ContentHeader>
        <ListFiltersMenu
          label="Фильтры задач и событий"
          active={activeFilters > 0}
          count={activeFilters}
          onReset={() => {
            setScope('all')
            setStatus('all')
          }}
        >
          <TaskFilterGroup
            label="Привязка"
            value={scope}
            onChange={setScope}
            options={[
              ['all', 'Все'],
              ['personal', 'Без привязки'],
              ['linked', 'По ' + terms.pluralDative],
            ]}
          />
          <TaskFilterGroup
            label="Статус"
            value={status}
            onChange={setStatus}
            options={[
              ['all', 'Все статусы'],
              ['open', 'Открытые'],
              ['completed', 'Выполненные'],
            ]}
          />
        </ListFiltersMenu>
      </ContentHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-3 laptop:p-4">
        <div className="mx-auto flex max-w-3xl flex-col gap-3 pb-6 sm:pb-20">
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
            <TaskGroupSection key={key} group={key} title={label} count={items.length}>
              <div className="flex flex-col gap-2">
                {items.map((row) => row.personal ? (
                  <PersonalItemCard
                    key={row.key}
                    item={row.personal}
                    className="attention-layer-card"
                    client={clientsById.get(row.personal.clientId)}
                  />
                ) : (
                  <LinkedTask key={row.key} row={row} terms={terms} modals={modals} />
                ))}
              </div>
            </TaskGroupSection>
          ))}
        </div>
      </div>
    </div>
  )
}
