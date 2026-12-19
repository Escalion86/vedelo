'use client'

import { useMemo } from 'react'
import { useAtomValue } from 'jotai'
import {
  CatalogWorkspace,
  CatalogHeading,
  CatalogRow,
  CatalogAction,
  useCatalogSelection,
} from './CatalogWorkspace'
import css from './CatalogWorkspace.module.css'
import { useClientTypes } from '@helpers/useClientTypes'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import { modalsFuncAtom } from '@state/atoms'

const normalizeTowns = (towns = []) =>
  Array.from(
    new Set(
      towns
        .map((town) => (typeof town === 'string' ? town.trim() : ''))
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b, 'ru'))

const normalizeEventTypes = (eventTypes = []) =>
  Array.from(
    new Set(
      eventTypes
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b, 'ru'))

const ListsContent = () => {
  const siteSettings = useAtomValue(siteSettingsAtom)
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const clientTypes = useClientTypes()

  const townsOptions = useMemo(
    () => normalizeTowns(siteSettings?.towns ?? []),
    [siteSettings?.towns]
  )
  const eventTypes = useMemo(
    () => normalizeEventTypes(siteSettings?.custom?.eventTypes ?? []),
    [siteSettings?.custom?.eventTypes]
  )

  const selection = useCatalogSelection('clientTypes')
  const books = [
    {
      key: 'clientTypes',
      name: 'Типы клиентов',
      icon: 'people',
      values: clientTypes.items,
      note: clientTypes.error
        ? 'Не удалось загрузить список'
        : clientTypes.data
          ? ''
          : 'Загружаем список…',
    },
    {
      key: 'towns',
      name: 'Города',
      icon: 'pin',
      values: townsOptions.map((name) => ({ name })),
      note: siteSettings?.defaultTown
        ? `По умолчанию · ${siteSettings.defaultTown}`
        : 'Город по умолчанию не выбран',
    },
    {
      key: 'eventTypes',
      name: 'Типы событий',
      icon: 'date',
      values: eventTypes.map((name) => ({ name })),
    },
  ]
  const current = books.find((book) => book.key === selection.key)
  const edit = () => modalsFunc.settings?.[current.key]?.()
  return (
    <CatalogWorkspace
      selection={selection}
      title={current.name}
      list={
        <>
          <CatalogHeading>Справочники</CatalogHeading>
          <div className={css.group}>
            {books.map((book) => (
              <CatalogRow
                key={book.key}
                name={book.name}
                description={book.note || book.values[0]?.name}
                icon={book.icon}
                active={selection.key === book.key}
                badge={book.values.length}
                onClick={() => selection.select(book.key)}
              />
            ))}
          </div>
          <div className={css.group}>
            <CatalogRow
              href="/cabinet/services"
              name="Мои услуги"
              description="Стоимость и группы услуг"
              icon="work"
            />
          </div>
        </>
      }
    >
      <CatalogHeading
        action={
          <CatalogAction icon="edit" tone="primary" onClick={edit}>
            Изменить список
          </CatalogAction>
        }
      >
        {current.name}
      </CatalogHeading>
      {current.values.length ? (
        <div className={css.group}>
          {current.values.map((item) => (
            <CatalogRow
              key={item.value ?? item.name}
              name={item.name}
              icon={current.icon}
              description={
                item.hidden
                  ? 'Скрыт'
                  : current.key === 'towns' &&
                      siteSettings?.defaultTown === item.name
                    ? 'По умолчанию'
                    : ''
              }
            />
          ))}
        </div>
      ) : (
        <p className={css.muted}>Список пуст</p>
      )}
      {current.key === 'clientTypes' && clientTypes.error && (
        <CatalogAction icon="sync" onClick={() => clientTypes.refetch()}>
          Повторить загрузку
        </CatalogAction>
      )}
    </CatalogWorkspace>
  )
}
export default ListsContent
