'use client'

import { useDeferredValue, useId, useMemo, useState } from 'react'
import { useAtomValue } from 'jotai'
import AppButton from '@components/AppButton'
import FiltersButton from '@components/FiltersButton'
import PeriodPicker from '@components/PeriodPicker'
import HistoryFeed from '@components/HistoryFeed'
import Notice from '@components/Notice'
import { modalsFuncAtom } from '@state/atoms'
import { useUsersQuery } from '@helpers/useEntityQueries'
import styles from './HistoryContent.module.css'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { ExtraDetail, ExtraRow, ExtraTabs, useSplitView } from './CabinetExtraWorkspace'
import s from './CabinetExtraWorkspace.module.css'

const ENTITY_OPTIONS = [
  ['', 'Все карточки'],
  ['event', 'Заявки и мероприятия'],
  ['client', 'Клиенты'],
  ['transaction', 'Финансы'],
]
const OPERATION_OPTIONS = [
  ['', 'Все действия'],
  ['create', 'Добавление'],
  ['update', 'Изменение'],
  ['delete', 'Удаление'],
  ['merge', 'Объединение'],
]
const SOURCE_OPTIONS = [
  ['', 'Все источники'],
  ['web', 'Web'],
  ['android', 'Android'],
  ['public_api', 'Public API'],
  ['tilda', 'Tilda'],
  ['google_import', 'Google Calendar'],
  ['avito', 'Avito'],
  ['vk', 'VK'],
  ['telephony', 'Телефония'],
  ['file_import', 'Импорт из файла'],
]

const FilterSelect = ({ label, value, onChange, options }) => {
  const id = useId()
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className={`ui-input ${styles.input}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map(([optionValue, optionLabel]) => (
          <option key={optionValue} value={optionValue}>
            {optionLabel}
          </option>
        ))}
      </select>
    </div>
  )
}

const HistoryContent = () => {
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const terms = useWorkItemTerminology()
  const wide = useSplitView()
  const [choice, setChoice] = useState('')
  const [entityType, setEntityType] = useState('')
  const [operation, setOperation] = useState('')
  const [source, setSource] = useState('')
  const [actorId, setActorId] = useState('')
  const [search, setSearch] = useState('')
  const [period, setPeriod] = useState({ from: '', to: '' })
  const { from: dateFrom, to: dateTo } = period
  const [filtersOpen, setFiltersOpen] = useState(false)
  const filtersId = useId()
  const deferredSearch = useDeferredValue(search.trim())
  const { data: users = [] } = useUsersQuery()
  const actorOptions = useMemo(
    () => [
      ['', 'Все авторы'],
      ...users.map((user) => [
        String(user._id),
        [user.firstName, user.secondName].filter(Boolean).join(' ') ||
          user.phone ||
          'Пользователь',
      ]),
    ],
    [users]
  )
  const filters = useMemo(
    () => ({
      entityType,
      operation,
      source,
      actorId,
      search: deferredSearch,
      dateFrom,
      dateTo: dateTo ? `${dateTo}T23:59:59.999` : '',
      limit: 30,
    }),
    [actorId, dateFrom, dateTo, deferredSearch, entityType, operation, source]
  )
  const activeCount = [
    entityType,
    operation,
    source,
    actorId,
    dateFrom,
    dateTo,
  ].filter(Boolean).length
  const activeLabels = [
    ENTITY_OPTIONS.find(([value]) => value && value === entityType)?.[1],
    OPERATION_OPTIONS.find(([value]) => value && value === operation)?.[1],
    SOURCE_OPTIONS.find(([value]) => value && value === source)?.[1],
    actorOptions.find(([value]) => value && value === actorId)?.[1],
    dateFrom && `С ${dateFrom}`,
    dateTo && `По ${dateTo}`,
  ]
    .filter(Boolean)
    .join(' · ')
  const resetFilters = () => {
    setEntityType('')
    setOperation('')
    setSource('')
    setActorId('')
    setSearch('')
    setPeriod({ from: '', to: '' })
  }

  const openItem = (item) => {
    if (item.entityType === 'event') modalsFunc.event?.view(item.entityId)
    if (item.entityType === 'client') modalsFunc.client?.view(item.entityId)
    if (item.entityType === 'transaction')
      modalsFunc.transaction?.edit(null, item.entityId)
  }

  const split = ({items, query, describeHistory, formatDay, formatDateTime, formatValue, sources}) => {
    const current = items.find(row => row.id === choice) || items[0]
    const { isCreation, actionLabel, entityLabel } = describeHistory(current, terms)
    const source = sources[current.source] || current.source || 'Web'
    return <div className={s.grid}>
      <section className={s.catalog} aria-label="Записи истории">
        <div className={s.list}>
          {items.map(item => {
            const row = describeHistory(item, terms)
            return <ExtraRow key={item.id} title={row.actionLabel || 'Изменение'}
              sub={[row.entityLabel, formatDateTime(item.occurredAt)].filter(Boolean).join(' · ')}
              badge={item.batchId ? 'Импорт' : null} onClick={() => setChoice(item.id)} selected={item === current} />
          })}
        </div>
        {query.hasNextPage && <AppButton variant="secondary" onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage}>
          {query.isFetchingNextPage ? 'Загрузка…' : 'Показать ещё'}
        </AppButton>}
        <p className={s.muted}>История до даты обновления могла сохраниться не полностью.</p>
      </section>
      <ExtraDetail key={current.id} title={actionLabel || 'Изменение'} sub={entityLabel}>
        <p className={s.muted}>{formatDay(current.occurredAt)} · {new Date(current.occurredAt).toLocaleTimeString('ru-RU', { hour:'2-digit', minute:'2-digit' })}</p>
        <p>{current.actorLabel || 'Пользователь'} · {source}</p>
        {current.changes?.length ? <dl>
          {current.changes.map(change => <div key={change.field} className={s.diff}>
            <dt>{change.label}</dt>
            {!isCreation && <dd><span>Было</span><strong>{formatValue(change.field, change.oldValue)}</strong></dd>}
            <dd><span>Стало</span><strong>{formatValue(change.field, change.newValue)}</strong></dd>
          </div>)}
        </dl> : <p className={s.muted}>Подробные изменения отсутствуют</p>}
        {current.entityExists && <button className={s.primary} type="button" onClick={() => openItem(current)}>Открыть карточку</button>}
      </ExtraDetail>
    </div>
  }
  return (
    <div className={s.frame}>
      <div className={styles.toolbar}>
        <div className={styles.searchRow}>
          <ExtraTabs label="Раздел истории" value={entityType} onChange={setEntityType}
            options={[[ '', 'Все'],['transaction','Оплаты'],['event', terms.pluralCapitalized || 'Мероприятия'],['client','Клиенты']]} />
          <label className={`${styles.field} ${styles.search}`}>
            <span className="sr-only">Поиск</span>
            <input type="search"
              className={`ui-input ${styles.input}`}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Карточка или пользователь"
            />
          </label>
          <FiltersButton
            active={activeCount > 0}
            count={activeCount}
            aria-expanded={filtersOpen}
            aria-controls={filtersId}
            onClick={() => setFiltersOpen((value) => !value)}
          />
        </div>
        {activeCount || search.trim() ? (
          <div className={styles.summaryRow}>
            <span
              className={`card-muted ${styles.summary}`}
              title={activeLabels}
            >
              {activeLabels || 'Поиск по истории'}
            </span>
            <AppButton
              variant="ghost"
              size="sm"
              className={styles.reset}
              aria-label="Сбросить фильтры"
              onClick={resetFilters}
            >
              Сбросить
            </AppButton>
          </div>
        ) : null}
        <div id={filtersId} hidden={!filtersOpen} className={styles.expanded}>
          {filtersOpen ? (
            <div className={styles.grid}>
              <FilterSelect
                label="Карточки"
                value={entityType}
                onChange={setEntityType}
                options={ENTITY_OPTIONS.map(([key,label]) => [key, key === 'event' ? 'Заявки и ' + (terms.plural || 'мероприятия') : label])}
              />
              <FilterSelect
                label="Действия"
                value={operation}
                onChange={setOperation}
                options={OPERATION_OPTIONS}
              />
              <FilterSelect
                label="Источник"
                value={source}
                onChange={setSource}
                options={SOURCE_OPTIONS}
              />
              <FilterSelect
                label="Автор"
                value={actorId}
                onChange={setActorId}
                options={actorOptions}
              />
              <PeriodPicker
                className="col-span-2"
                value={period}
                onChange={setPeriod}
              />
            </div>
          ) : null}
        </div>
      </div>
      {wide ? <HistoryFeed filters={filters} onOpenItem={openItem} renderItems={split} /> : <div
        role="region"
        aria-label="Записи истории"
        tabIndex={0}
        className={s.scroll + ' flex-1 rounded-lg pr-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--cabinet-accent)'}
      >
        <Notice tone="info" className="mb-3 text-xs">
          История до даты обновления могла сохраниться не полностью.
        </Notice>
        <HistoryFeed filters={filters} onOpenItem={openItem} />
      </div>}
    </div>
  )
}

export default HistoryContent
