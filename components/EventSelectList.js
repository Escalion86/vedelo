import { useMemo, useState } from 'react'
import { useAtomValue } from 'jotai'
import { List, useDynamicRowHeight } from 'react-window'
import { faCheck } from '@fortawesome/free-solid-svg-icons/faCheck'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import cn from 'classnames'
import ClipboardActionButton from '@components/ClipboardActionButton'
import Input from '@components/Input'
import ListFiltersMenu from '@components/ListFiltersMenu'
import StatusChip from '@components/StatusChip'
import dateToDateTimeStr from '@helpers/dateToDateTimeStr'
import { getEventStatusFlags } from '@helpers/eventStatusFilter'
import formatAddress from '@helpers/formatAddress'
import formatDate from '@helpers/formatDate'
import getPersonFullName from '@helpers/getPersonFullName'
import { formatPhoneWithPlus } from '@helpers/phoneUi'
import { useClientsQuery } from '@helpers/useClientsQuery'
import servicesAtom from '@state/atoms/servicesAtom'
import windowDimensionsAtom from '@state/atoms/windowDimensionsAtom'

const statuses = {
  request: { label: 'Заявка', filter: 'Заявки', tone: 'today' },
  active: { label: 'Подтверждено', filter: 'Подтверждённые', tone: 'info' },
  finished: { label: 'Завершено', filter: 'Завершённые', tone: 'success' },
  closed: { label: 'Закрыто', filter: 'Закрытые', tone: 'neutral' },
  canceled: { label: 'Отменено', filter: 'Отменённые', tone: 'overdue' },
}
const statusKeys = Object.keys(statuses)

const getPeriod = ({ eventDate, dateEnd }) => {
  if (!eventDate) return 'Без даты'
  const [day, start] = dateToDateTimeStr(eventDate)
  if (!dateEnd) return `${day}, ${start}`
  const [lastDay, end] = dateToDateTimeStr(dateEnd)
  return day === lastDay
    ? `${day}, ${start}–${end}`
    : [`${day}, ${start}`, `${lastDay}, ${end}`]
        .map((part) => part.replaceAll(' ', '\u00a0'))
        .join(' – ')
}

const EventRow = ({
  index,
  style,
  ariaAttributes,
  rows,
  selected,
  onToggle,
  showCountNumber,
}) => {
  const { id, title, subtitle, period, address, status, transferred } =
    rows[index]
  const position = selected.indexOf(id)
  const checked = position >= 0
  const { label, tone } = statuses[status]

  return (
    <div style={style} {...ariaAttributes}>
      <button
        type="button"
        aria-pressed={checked}
        onClick={() => onToggle(id)}
        className={cn(
          'flex min-h-[60px] w-full cursor-pointer items-center gap-3 border-[var(--cabinet-divider)] px-3 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--cabinet-accent)]',
          index > 0 && 'border-t',
          checked ? 'bg-[var(--cabinet-selected)]' : 'hover:bg-[var(--cabinet-paper)]'
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'flex size-5 shrink-0 items-center justify-center rounded-full border text-xs font-bold',
            checked
              ? 'border-[var(--cabinet-primary)] bg-[var(--cabinet-primary)] text-[var(--cabinet-on-primary)]'
              : 'border-[var(--cabinet-muted)]'
          )}
        >
          {checked &&
            (showCountNumber ? (
              position + 1
            ) : (
              <FontAwesomeIcon icon={faCheck} />
            ))}
        </span>
        <div className="tablet:grid-cols-2 tablet:items-center grid min-w-0 flex-1 gap-x-4 gap-y-1 text-sm [overflow-wrap:anywhere] text-[var(--cabinet-muted)]">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-base leading-5 font-semibold text-[var(--cabinet-ink)]">
              {title}
            </span>
            {subtitle && <span>{subtitle}</span>}
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium text-[var(--cabinet-ink)] tabular-nums">{period}</span>
              <StatusChip tone={tone}>{label}</StatusChip>
              {transferred && <StatusChip>Передано</StatusChip>}
            </div>
            {address && <span>{address}</span>}
          </div>
        </div>
      </button>
    </div>
  )
}

const EventSelectList = ({ events, initialIds, terms, ...selection }) => {
  const { data: clients } = useClientsQuery()
  const services = useAtomValue(servicesAtom)
  const { width } = useAtomValue(windowDimensionsAtom)
  const [search, setSearch] = useState('')
  const [hidden, setHidden] = useState([])

  const items = useMemo(() => {
    const now = new Date()
    const names = new Map(
      (clients ?? []).map((client) => [
        client._id,
        getPersonFullName(client, {
          fallback: formatPhoneWithPlus(client.phone),
        }),
      ])
    )
    const titles = new Map(
      services.map((service) => [service._id, service.title])
    )
    return events
      .map((event) => {
        const flags = getEventStatusFlags(event, now)
        const status = statusKeys.find((key) => flags[key])
        const client = names.get(event.clientId)
        const servicesText = (event.servicesIds ?? [])
          .map((id) => titles.get(id))
          .filter(Boolean)
          .join(', ')
        const eventType =
          typeof event.eventType === 'string' ? event.eventType.trim() : ''
        const subject = [eventType, servicesText].filter(Boolean).join(' · ')
        const address = formatAddress(event.address, event.location ?? '')
        const title =
          subject ||
          client ||
          address ||
          `${terms.labelCapitalized} № ${String(event._id).slice(-6)}`
        const period = getPeriod(event)
        const time = event.eventDate ? new Date(event.eventDate).getTime() : 0
        const end = event.dateEnd ? new Date(event.dateEnd).getTime() : time
        // Текущий выбор остаётся наверху при открытии. Затем ближайшие и недавние записи.
        const group = initialIds.includes(event._id)
          ? 0
          : !time
            ? 3
            : end >= now
              ? 1
              : 2
        return {
          id: event._id,
          title,
          subtitle: subject && client,
          period,
          address: title === address ? '' : address,
          status,
          transferred: flags.transferred,
          group,
          order: group === 2 ? -time : time,
          searchText: [
            title,
            client,
            address,
            period,
            formatDate(event.eventDate),
            formatDate(event.dateEnd),
          ]
            .join(' ')
            .toLowerCase(),
        }
      })
      .sort((a, b) => a.group - b.group || a.order - b.order)
  }, [clients, events, initialIds, services, terms])

  const filters = useMemo(() => {
    const options = statusKeys.filter((key) =>
      items.some((item) => item.status === key)
    )
    if (items.some((item) => item.transferred)) options.push('transferred')
    return options
  }, [items])
  const rows = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/)
    return items.filter(
      (item) =>
        !hidden.includes(item.status) &&
        !(item.transferred && hidden.includes('transferred')) &&
        words.every((word) => item.searchText.includes(word))
    )
  }, [items, search, hidden])
  // В двух колонках те же данные занимают примерно вдвое меньше места.
  const defaultRowHeight = width >= 1024 ? 60 : 100
  const listKey = JSON.stringify([search, hidden, defaultRowHeight])
  const rowHeight = useDynamicRowHeight({ defaultRowHeight, key: listKey })
  const searchLabel = `Поиск ${terms.genitive}`

  return (
    <>
      <div className="tablet:flex-row tablet:items-end flex shrink-0 flex-col gap-2">
        <div className="flex min-w-0 flex-1 items-end gap-2">
          <Input
            type="search"
            label={searchLabel}
            ariaLabel={searchLabel}
            value={search}
            onChange={setSearch}
            placeholder="Клиент, дата, адрес, услуга"
            className="min-w-0 flex-1"
            inputClassName="min-w-0"
            fullWidth
            noMargin
          />
          <ClipboardActionButton
            action="paste"
            large
            title="Вставить из буфера обмена"
            ariaLabel={`Вставить в поиск ${terms.genitive}`}
            onClick={async () => {
              try {
                setSearch((await navigator.clipboard.readText()).trim())
              } catch {
                // При отказе в доступе оставляем введённый запрос.
              }
            }}
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <span role="status" className="px-1 text-sm text-gray-600">
            Найдено {rows.length}
          </span>
          {filters.length > 1 && (
            <ListFiltersMenu
              label={`Фильтры ${terms.pluralGenitive}`}
              active={hidden.length > 0}
              count={hidden.length}
              onReset={() => setHidden([])}
            >
              <div>
                {filters.map((key) => (
                  <label
                    key={key}
                    className="flex min-h-10 cursor-pointer items-center gap-2 text-sm text-gray-800"
                  >
                    <input
                      type="checkbox"
                      className="size-5 cursor-pointer accent-[var(--ui-primary)]"
                      checked={!hidden.includes(key)}
                      onChange={(e) =>
                        setHidden(
                          e.target.checked
                            ? hidden.filter((item) => item !== key)
                            : [...hidden, key]
                        )
                      }
                    />
                    {key === 'transferred'
                      ? 'Включать переданные'
                      : statuses[key].filter}
                  </label>
                ))}
              </div>
            </ListFiltersMenu>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden rounded-2xl border border-[var(--cabinet-divider)] bg-[var(--cabinet-surface)]">
        {rows.length ? (
          <List
            key={listKey}
            className="overscroll-y-contain"
            rowCount={rows.length}
            rowHeight={rowHeight}
            rowComponent={EventRow}
            rowProps={{ rows, ...selection }}
            style={{ height: '100%' }}
          />
        ) : (
          <div className="p-3 text-sm text-[var(--cabinet-muted)]" role="status">
            <p>{terms.pluralCapitalized} не найдены</p>
            {(search || hidden.length > 0) && (
              <button
                type="button"
                className="min-h-11 cursor-pointer font-medium text-[var(--cabinet-accent)] underline underline-offset-4"
                onClick={() => {
                  setSearch('')
                  setHidden([])
                }}
              >
                Сбросить поиск и фильтры
              </button>
            )}
          </div>
        )}
      </div>
    </>
  )
}

export default EventSelectList
