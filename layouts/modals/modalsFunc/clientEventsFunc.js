import { useId, useMemo, useState } from 'react'
import CabinetIcon from '@components/CabinetIcon'
import formatRecordPhone from '../../cards/RecordPhone'
import { formatPhoneWithPlus } from '@helpers/phoneUi'
import styles from './RecordDetails.module.css'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import ListSubheader from '@mui/material/ListSubheader'
import { groupCreateItems } from '@components/CreateMenuGroups'
import AiBadge from '@components/AiBadge'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import EventCard from '@layouts/cards/EventCard'
import useEventCreateMenu from '@helpers/useEventCreateMenu'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import getPersonFullName from '@helpers/getPersonFullName'
import {
  useClientQuery,
  useClientRelationsQuery,
  useClientsQuery,
} from '@helpers/useClientsQuery'

const clientEventsFunc = (clientId, workItemTerms) => {
  const ClientEventsModal = () => {
    const terms = useWorkItemTerminology()
    const { data: clients = [] } = useClientsQuery()
    const initialClient = useMemo(
      () => clients.find((item) => item._id === clientId) ?? null,
      [clients]
    )
    const { data: client = initialClient } = useClientQuery(
      clientId,
      initialClient
    )
    const { items, draftModals, createDisabled } = useEventCreateMenu(client)
    const createMenuId = useId()
    const [createAnchor, setCreateAnchor] = useState(null)
    const {
      data: relations,
      isError,
      isFetching,
      refetch,
    } = useClientRelationsQuery(clientId)
    const events = useMemo(() => relations?.events ?? [], [relations?.events])

    const clientRequests = useMemo(
      () => events.filter((event) => event.status === 'draft'),
      [events]
    )

    const clientEvents = useMemo(
      () => events.filter((event) => event.status !== 'draft'),
      [events]
    )

    if (!clientId || !client)
      return <Notice tone="warning">Клиент не найден</Notice>

    return (
      <div className={styles.view}>
        {draftModals}
        <div className={styles.section}>
          <h2>{getPersonFullName(client, { fallback: 'Без имени' })}</h2>
          <div className={styles.muted}>
            {formatRecordPhone(formatPhoneWithPlus(client.phone)) ||
              'Телефон не указан'}
          </div>
        </div>

        {isError ? (
          <Notice
            tone="warning"
            role="status"
            className="flex flex-wrap items-center gap-2"
          >
            Не удалось {relations ? 'обновить' : 'загрузить'} список работ
            <AppButton
              variant="secondary"
              size="sm"
              disabled={isFetching}
              aria-busy={isFetching}
              onClick={() => refetch()}
            >
              Повторить
            </AppButton>
          </Notice>
        ) : !relations && isFetching ? (
          <Notice role="status">Загружаем список…</Notice>
        ) : null}

        <div className={styles.section}>
          <div className="flex items-center justify-between gap-2">
            <h3>Заявки клиента</h3>
            {relations && (
              <div className={styles.muted}>Всего: {clientRequests.length}</div>
            )}
          </div>
          {clientRequests.length > 0 ? (
            <div className="mt-3 grid gap-2">
              {clientRequests.map((request) => (
                <EventCard
                  key={request._id}
                  eventId={request._id}
                  event={request}
                  transactions={relations?.transactions ?? []}
                  showClient={request.clientId !== clientId}
                  noHorizontalPadding
                />
              ))}
            </div>
          ) : relations ? (
            <div className={styles.muted}>Заявок нет</div>
          ) : null}
        </div>

        <div className={styles.section}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3>{terms.pluralCapitalized} клиента</h3>
              {relations && (
                <div className={styles.muted}>Всего: {clientEvents.length}</div>
              )}
            </div>
            {!createDisabled && (
              <button
                id={`${createMenuId}-button`}
                type="button"
                className={styles.action}
                aria-haspopup="menu"
                aria-expanded={Boolean(createAnchor)}
                aria-controls={createAnchor ? createMenuId : undefined}
                onClick={(event) => setCreateAnchor(event.currentTarget)}
              >
                <CabinetIcon name="add" size={17} />
                {`Добавить ${terms.accusative}`}
                <CabinetIcon name="down" size={15} />
              </button>
            )}
            <Menu
              anchorEl={createAnchor}
              open={Boolean(createAnchor)}
              onClose={() => setCreateAnchor(null)}
              disableScrollLock
              anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
              transformOrigin={{ vertical: 'top', horizontal: 'right' }}
              slotProps={{
                list: {
                  id: createMenuId,
                  'aria-labelledby': `${createMenuId}-button`,
                },
                paper: {
                  sx: {
                    background: 'var(--cabinet-surface)',
                    color: 'var(--cabinet-ink)',
                    '& .MuiMenuItem-root': {
                      minHeight: 44,
                      fontFamily: 'inherit',
                    },
                    '& .MuiMenuItem-root:is(:hover, .Mui-focusVisible)': {
                      background: 'var(--cabinet-selected)',
                    },
                  },
                },
              }}
            >
              {groupCreateItems(items, terms).flatMap((group) => [
                <ListSubheader
                  key={group.key}
                  disableSticky
                  sx={{
                    background: 'var(--cabinet-paper)',
                    color: 'var(--cabinet-ink)',
                    fontFamily: 'inherit',
                    fontWeight: 700,
                    lineHeight: '40px',
                  }}
                >
                  {group.title}
                </ListSubheader>,
                ...group.items.map((item) => (
                  <MenuItem
                    key={item.key}
                    className="gap-2"
                    onClick={() => {
                      setCreateAnchor(null)
                      item.onClick()
                    }}
                  >
                    {item.icon}
                    {item.label}
                    {item.usesAi && <AiBadge />}
                  </MenuItem>
                )),
              ])}
            </Menu>
          </div>
          {clientEvents.length > 0 ? (
            <div className="mt-3 grid gap-2">
              {clientEvents.map((event) => (
                <EventCard
                  key={event._id}
                  eventId={event._id}
                  event={event}
                  transactions={relations?.transactions ?? []}
                  showClient={event.clientId !== clientId}
                  noHorizontalPadding
                />
              ))}
            </div>
          ) : relations ? (
            <div className={styles.muted}>Нет {terms.pluralGenitive}</div>
          ) : null}
        </div>
      </div>
    )
  }

  return {
    title: `Заявки и ${workItemTerms.plural} клиента`,
    confirmButtonName: 'Закрыть',
    showDecline: false,
    onConfirm: true,
    Children: ClientEventsModal,
  }
}

export default clientEventsFunc
