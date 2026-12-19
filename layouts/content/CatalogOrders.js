'use client'

import { useMemo, useState } from 'react'
import { useAtomValue } from 'jotai'
import CardListSearch from '@components/CardListSearch'
import Notice from '@components/Notice'
import { useEventsQuery } from '@helpers/useEventsQuery'
import { useClientsQuery } from '@helpers/useClientsQuery'
import { useEventProposalsQuery } from '@helpers/useEventProposalsQuery'
import { getEventProposalsSummary } from '@helpers/proposalSummary'
import { getDocumentTypeLabel } from '@helpers/documentTypes'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { resolveEventFormVariant } from '@helpers/eventFormVariant.mjs'
import getPersonFullName from '@helpers/getPersonFullName'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import { modalsFuncAtom } from '@state/atoms'
import {
  CatalogWorkspace,
  CatalogHeading,
  CatalogRow,
  CatalogAction,
  useCatalogSelection,
} from './CatalogWorkspace'
import css from './CatalogWorkspace.module.css'

const statusLabel = {
  draft: 'Заявка',
  active: 'В работе',
  closed: 'Закрыто',
  canceled: 'Отмена',
}

function ProposalList({ eventId }) {
  const query = useEventProposalsQuery(eventId)
  return (
    <>
      <CatalogHeading>Коммерческие предложения</CatalogHeading>
      <p className={css.muted} aria-live="polite">
        {getEventProposalsSummary({ eventId, ...query })}
      </p>
      {query.isError && (
        <CatalogAction icon="sync" onClick={() => query.refetch()}>
          Повторить
        </CatalogAction>
      )}
      {query.data?.length > 0 && (
        <div className={css.group}>
          {query.data.map((item) => (
            <CatalogRow
              key={item._id}
              icon="send"
              name={item.title || 'Предложение'}
              description={
                item.selectedPackageId ? 'Клиент выбрал вариант' : undefined
              }
              badge={
                {
                  draft: 'Черновик',
                  published: 'Опубликовано',
                  revoked: 'Отозвано',
                  expired: 'Срок истёк',
                }[item.status]
              }
            />
          ))}
        </div>
      )}
    </>
  )
}

function DocumentList({ event }) {
  const docs = event.documents || []
  const files = event.documentFiles || []
  return (
    <>
      <CatalogHeading>Файлы и документы</CatalogHeading>
      {!docs.length && !files.length ? (
        <p className={css.muted}>Документов пока нет</p>
      ) : (
        <div className={css.group}>
          {docs.map((doc, index) => (
            <CatalogRow
              key={doc.id || index}
              icon="document"
              name={
                doc.title || getDocumentTypeLabel(doc.type, doc.customTypeName)
              }
              description={[doc.number, doc.file?.name]
                .filter(Boolean)
                .join(' · ')}
            />
          ))}
          {files.map((file, index) => (
            <CatalogRow
              key={file._id || 'file' + index}
              icon="file"
              name={file.name}
              description={file.description}
            />
          ))}
        </div>
      )}
    </>
  )
}

// Монтируется только после выбора перехода к работам, не загружает весь журнал для списка шаблонов.
export default function CatalogOrders({ mode, tabs, service, onBack }) {
  const terms = useWorkItemTerminology()
  const loggedUser = useAtomValue(loggedUserAtom)
  const settings = useAtomValue(siteSettingsAtom)
  const { event: actions } = useAtomValue(modalsFuncAtom)
  const selection = useCatalogSelection(null)
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(30)
  const events = useEventsQuery({ scope: 'all' })
  const clients = useClientsQuery()
  const rows = useMemo(() => {
    const people = new Map(
      (clients.data || []).map((client) => [client._id, client])
    )
    const query = search.trim().toLocaleLowerCase('ru')
    return (events.data?.data || [])
      .flatMap((event) => {
        const linked = service && event.servicesIds?.includes(service._id)
        if (mode === 'related' && !linked) return []
        if (
          mode === 'addService' &&
          (linked || !['active', 'draft'].includes(event.status))
        )
          return []
        const client = people.get(event.clientId)
        const name = client
          ? getPersonFullName(client, { fallback: 'Без имени' })
          : 'Без клиента'
        const type = event.eventType || terms.labelCapitalized
        const date = event.eventDate ? new Date(event.eventDate) : null
        const when = date
          ? date.toLocaleDateString('ru-RU', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            })
          : 'Без даты'
        if (
          query &&
          ![name, type, when, client?.phone]
            .join(' ')
            .toLocaleLowerCase('ru')
            .includes(query)
        )
          return []
        return [{ event, name, type, when, stamp: date?.getTime() || 0 }]
      })
      .sort((a, b) => b.stamp - a.stamp)
  }, [events.data, clients.data, mode, service, terms.labelCapitalized, search])
  const active = rows.find((item) => item.event._id === selection.key)
  const event = active?.event
  const canEdit = Boolean(actions?.edit && event && event.status !== 'closed')
  const show = () => {
    if (!canEdit || mode === 'related') return actions?.view?.(event._id)
    if (mode === 'addService')
      return actions.edit(event._id, { addServiceId: service._id })
    const initialTab =
      resolveEventFormVariant(loggedUser, settings) === 'classic'
        ? 'Финансы и Документы'
        : mode === 'documents'
          ? 'Файлы и документы'
          : 'Коммерческие предложения'
    actions.edit(event._id, { initialTab })
  }
  const list = (
    <>
      {tabs}
      {onBack && (
        <div className={css.bar}>
          <CatalogAction icon="back" onClick={onBack}>
            {service.title}
          </CatalogAction>
        </div>
      )}
      <CardListSearch
        value={search}
        onChange={(value) => {
          setLimit(30)
          setSearch(value)
        }}
        label={`Поиск ${terms.pluralGenitive}`}
        placeholder="Клиент, телефон или дата"
      />
      <CatalogHeading>
        {mode === 'related'
          ? `Связанные ${terms.plural}`
          : terms.pluralCapitalized}
      </CatalogHeading>
      {events.isError || clients.isError ? (
        <Notice tone="error">
          Не удалось загрузить список.{' '}
          <button
            type="button"
            onClick={() => {
              events.refetch()
              clients.refetch()
            }}
          >
            Повторить
          </button>
        </Notice>
      ) : events.isPending || clients.isPending ? (
        <p className={css.muted}>Загружаем список…</p>
      ) : !rows.length ? (
        <p className={css.muted}>Подходящих записей нет</p>
      ) : (
        <div className={css.group}>
          {rows.slice(0, limit).map((item) => (
            <CatalogRow
              key={item.event._id}
              active={selection.key === item.event._id}
              onClick={() => selection.select(item.event._id)}
              name={item.name}
              icon="work"
              description={item.type + ' · ' + item.when}
              badge={statusLabel[item.event.status]}
            />
          ))}
        </div>
      )}
      {rows.length > limit && (
        <CatalogAction onClick={() => setLimit(limit + 30)}>
          Показать ещё
        </CatalogAction>
      )}
      {mode === 'addService' && actions?.create && (
        <CatalogAction
          icon="add"
          tone="soft"
          onClick={() => actions.create('draft', { addServiceId: service._id })}
        >
          Новая заявка
        </CatalogAction>
      )}
    </>
  )
  return (
    <CatalogWorkspace
      list={list}
      selection={selection}
      title={terms.labelCapitalized}
    >
      {!event ? (
        <p className={css.muted}>Выберите {terms.accusative} в списке</p>
      ) : (
        <>
          <h2 className={css.title}>{active.name}</h2>
          <div className={css.box}>
            <CatalogRow
              icon="date"
              name={active.type}
              description={active.when}
              badge={statusLabel[event.status]}
            />
          </div>
          {mode === 'proposals' && <ProposalList eventId={event._id} />}
          {mode === 'documents' && <DocumentList event={event} />}
          {mode === 'addService' && (
            <>
              <CatalogHeading>{service.title}</CatalogHeading>
              <p className={css.muted}>
                Проверьте сумму в редакторе и сохраните изменения.
              </p>
            </>
          )}
          <div className={css.bar}>
            <CatalogAction
              tone="primary"
              icon={mode === 'addService' ? 'add' : 'next'}
              onClick={show}
              disabled={
                mode === 'addService' ? !canEdit : !canEdit && !actions?.view
              }
            >
              {!canEdit || mode === 'related'
                ? `Открыть ${terms.accusative}`
                : mode === 'addService'
                  ? 'Добавить услугу'
                  : mode === 'documents'
                    ? 'Открыть документы'
                    : 'Открыть предложения'}
            </CatalogAction>
          </div>
        </>
      )}
    </CatalogWorkspace>
  )
}
