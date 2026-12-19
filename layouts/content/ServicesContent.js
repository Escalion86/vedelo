'use client'

import { useMemo, useState } from 'react'
import { useAtomValue } from 'jotai'
import CabinetIcon from '@components/CabinetIcon'
import ServiceCard from '@layouts/cards/ServiceCard'
import Notice from '@components/Notice'
import formatMinutes from '@helpers/formatMinutes'
import { useServicesQuery } from '@helpers/useEntityQueries'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { modalsFuncAtom } from '@state/atoms'
import serviceGroupsAtom from '@state/atoms/serviceGroupsAtom'
import CatalogOrders from './CatalogOrders'
import {
  CatalogWorkspace,
  CatalogHeading,
  CatalogRow,
  CatalogAction,
  useCatalogSelection,
} from './CatalogWorkspace'
import css from './CatalogWorkspace.module.css'

const byTitle = (a, b) => (a.title || '').localeCompare(b.title || '', 'ru')

export function ServiceHeaderAction() {
  const { service } = useAtomValue(modalsFuncAtom)
  if (!service?.add) return null
  return (
    <CatalogAction
      icon="add"
      tone="primary"
      aria-label="Добавить услугу"
      onClick={() => service.add()}
    >
      Услуга
    </CatalogAction>
  )
}

export default function ServicesContent() {
  const {
    data: services = [],
    isPending,
    isError,
    refetch,
  } = useServicesQuery()
  const serviceGroups = useAtomValue(serviceGroupsAtom)
  const {
    service: actions,
    serviceGroup: groupActions,
    event: work,
  } = useAtomValue(modalsFuncAtom)
  const terms = useWorkItemTerminology()
  const [collapsed, setCollapsed] = useState({})
  const [mode, setMode] = useState('')
  const selection = useCatalogSelection(null)
  const groups = useMemo(() => {
    const ordered = [...serviceGroups].sort(
      (a, b) => (a.order ?? 0) - (b.order ?? 0)
    )
    const buckets = new Map(ordered.map((group) => [group._id, []]))
    const other = []
    for (const item of [...services].sort(byTitle)) {
      const bucket = buckets.get(item.groupId) || other
      bucket.push(item)
    }
    const result = ordered.map((group) => ({
      ...group,
      items: buckets.get(group._id),
    }))
    if (other.length || !ordered.length)
      result.unshift({
        _id: null,
        title: ordered.length ? 'Без группы' : 'Все услуги',
        items: other,
      })
    return result
  }, [services, serviceGroups])
  const active =
    services.find((item) => item._id === selection.key) ||
    groups.find((group) => group.items.length)?.items[0]
  const team = serviceGroups.find((group) => group._id === active?.groupId)
  if (mode && active && active._id === selection.key)
    return (
      <CatalogOrders service={active} mode={mode} onBack={() => setMode('')} />
    )
  const list = (
    <>
      {isError ? (
        <Notice tone="error">
          Не удалось загрузить услуги.{' '}
          <button type="button" onClick={() => refetch()}>
            Повторить
          </button>
        </Notice>
      ) : isPending ? (
        <p className={css.muted}>Загружаем услуги…</p>
      ) : (
        groups.map((group, index) => (
          <section key={group._id || 'none'}>
            <div className={css.groupHeader}>
              <button
                type="button"
                aria-expanded={!collapsed[group._id]}
                onClick={() =>
                  setCollapsed((prev) => ({
                    ...prev,
                    [group._id]: !prev[group._id],
                  }))
                }
              >
                <CabinetIcon
                  name={collapsed[group._id] ? 'next' : 'down'}
                  size={16}
                />
                {group.title}
                <span>{group.items.length}</span>
              </button>
              {index === 0 && groupActions?.add && (
                <CatalogAction
                  icon="layers"
                  tone={group._id ? 'icon' : 'soft'}
                  title="Новая группа"
                  aria-label="Новая группа"
                  onClick={() => groupActions.add()}
                >
                  {!group._id && 'Новая группа'}
                </CatalogAction>
              )}
              {group._id && groupActions?.edit && (
                <CatalogAction
                  icon="edit"
                  tone="icon"
                  aria-label={`Изменить группу ${group.title}`}
                  onClick={() => groupActions.edit(group._id)}
                />
              )}
              {group._id && actions?.addToGroup && (
                <CatalogAction
                  icon="add"
                  tone="icon"
                  aria-label={`Добавить услугу в группу ${group.title}`}
                  onClick={() => actions.addToGroup(group._id)}
                />
              )}
              {group._id && groupActions?.delete && (
                <CatalogAction
                  icon="trash"
                  tone="icon"
                  aria-label={`Удалить группу ${group.title}`}
                  onClick={() =>
                    groupActions.delete(group._id, { title: group.title })
                  }
                />
              )}
            </div>
            {!collapsed[group._id] &&
              (group.items.length ? (
                <div className={css.serviceList}>
                  {group.items.map((item) => (
                    <ServiceCard
                      key={item._id}
                      service={item}
                      onView={(id) => {
                        setMode('')
                        selection.select(id)
                      }}
                      selected={active === item}
                    />
                  ))}
                </div>
              ) : (
                <p className={css.muted}>
                  {group._id ? 'В группе ещё нет услуг' : 'Услуги не найдены'}
                </p>
              ))}
          </section>
        ))
      )}
    </>
  )
  return (
    <CatalogWorkspace list={list} title="Услуга" selection={selection}>
      {!active ? (
        <p className={css.muted}>
          Добавьте услугу, чтобы указать её длительность и стоимость.
        </p>
      ) : (
        <>
          <div>
            <h2 className={css.title}>{active.title || 'Без названия'}</h2>
            <p className={css.muted}>{team?.title || 'Без группы'}</p>
          </div>
          <div className={css.box}>
            <p className={css.muted}>Стоимость</p>
            <div className={css.amount}>
              {active.price != null
                ? `${Number(active.price).toLocaleString('ru-RU')} ₽`
                : 'Не указана'}
            </div>
            <p className={css.muted}>
              {active.duration
                ? formatMinutes(active.duration)
                : 'Длительность не указана'}
            </p>
          </div>
          {active.description && (
            <p className={css.description}>{active.description}</p>
          )}
          <div className={css.bar}>
            {actions?.edit && (
              <CatalogAction
                icon="edit"
                tone="primary"
                onClick={() => actions.edit(active._id)}
              >
                Изменить
              </CatalogAction>
            )}
            {actions?.add && (
              <CatalogAction
                icon="copy"
                onClick={() => actions.add(active._id)}
              >
                Создать копию
              </CatalogAction>
            )}
            {actions?.delete && (
              <CatalogAction
                icon="trash"
                tone="danger"
                onClick={() => actions.delete(active._id)}
              >
                Удалить
              </CatalogAction>
            )}
          </div>
          <CatalogHeading>{terms.pluralCapitalized}</CatalogHeading>
          <div className={css.group}>
            {work?.edit && (
              <CatalogRow
                icon="add"
                name={`Добавить в ${terms.accusative}`}
                onClick={() => {
                  selection.select(active._id)
                  setMode('addService')
                }}
              />
            )}
            {work?.view && (
              <CatalogRow
                icon="work"
                name={`Связанные ${terms.plural}`}
                onClick={() => {
                  selection.select(active._id)
                  setMode('related')
                }}
              />
            )}
            {actions?.view && (
              <CatalogRow
                icon="layers"
                name="Карточка услуги"
                onClick={() => actions.view(active._id)}
              />
            )}
          </div>
        </>
      )}
    </CatalogWorkspace>
  )
}
