'use client'

import loadingAtom from '@state/atoms/loadingAtom'
import errorAtom from '@state/atoms/errorAtom'
import PropTypes from 'prop-types'
import CardButtons from '@components/CardButtons'
import CardOverlay from '@components/CardOverlay'
import CardActions from '@components/CardActions'
import CardContacts from './CardContacts'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import styles from './ClientCard.module.css'
import card from './RecordCard.module.css'
import formatRecordPhone from './RecordPhone'
import getPersonFullName from '@helpers/getPersonFullName'
import { useAtomValue } from 'jotai'
import CardWrapper from '@components/CardWrapper'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faBellSlash } from '@fortawesome/free-solid-svg-icons'

const LAST_REQUEST_STATUS = {
  draft: 'Ждём ответа',
  active: 'Подтверждена',
  canceled: 'Отменена',
  closed: 'Закрыта',
}

const ClientCard = ({
  client,
  style,
  selected,
  onEdit,
  onView,
  onWorks,
  onDelete,
}) => {
  const loading = useAtomValue(loadingAtom('client' + client._id))
  const error = useAtomValue(errorAtom('client' + client._id))
  const lastRequestLabel = client.lastRequest
    ? client.lastRequest.toLocaleDateString('ru-RU', {
        day: 'numeric',
        month: 'long',
        year:
          client.lastRequest.getFullYear() === new Date().getFullYear()
            ? undefined
            : 'numeric',
      })
    : '-'
  const terms = useWorkItemTerminology()
  const name = getPersonFullName(client, { fallback: 'Без имени' })
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((value) => value?.trim().charAt(0))
    .join('')
    .toLocaleUpperCase('ru')
  const phone =
    formatRecordPhone(client.phone) ||
    client.telegram ||
    client.email ||
    'Телефон не указан'
  const lastRequestStatus = LAST_REQUEST_STATUS[client.lastRequestStatus]
  const statistics = [
    { label: 'Заявки', value: client.requestsCount },
    { label: 'Будут', value: client.eventsCount },
    { label: 'Прошли', value: client.completedEventsCount },
    { label: 'Отмены', value: client.canceledEventsCount },
  ].filter((item) => item.value > 0)
  const Metrics = onWorks ? 'button' : 'div'

  return (
    <CardWrapper
      role="group"
      style={style}
      recordId={client._id}
      outerClassName="px-2 py-1"
      onClick={() => !loading && onView?.()}
      onSwipeLeft={loading ? null : onEdit}
      onSwipeRight={loading ? null : onDelete}
      className={`${card.shell} ${styles.client} ${selected ? card.selected : ''}`}
    >
      <CardOverlay loading={loading} error={error} />
      {!loading && (
        <CardActions>
          <CardButtons
            item={client}
            typeOfItem="client"
            minimalActions
            alwaysCompact
            onEdit={onEdit}
            onDelete={onDelete}
            showEditButton={Boolean(onEdit)}
            showDeleteButton={Boolean(onDelete)}
          />
        </CardActions>
      )}

      <div className={styles.main}>
        <div className={styles.name}>
          <div
            className={styles.avatar}
            data-tone={
              name
                .split('')
                .reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 4
            }
            aria-hidden="true"
          >
            {initials || '•'}
          </div>
          <div className="min-w-0">
            <button
              type="button"
              data-card-open
              disabled={loading || !onView}
              className={card.title}
              title={name}
            >
              {name}
            </button>
            {phone && <div className={styles.phone}>{phone}</div>}
          </div>
          {client.messengerPushMuted ? (
            <span
              className="ml-2 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-gray-100 text-gray-500"
              title="Push-уведомления по входящим сообщениям этого клиента отключены"
              aria-label="Push-уведомления отключены"
            >
              <FontAwesomeIcon icon={faBellSlash} className="h-3.5 w-3.5" />
            </span>
          ) : null}
        </div>

        <div className={styles.request}>
          <span>
            {client.lastRequest ? (
              <>Заявка от {lastRequestLabel}</>
            ) : (
              'Нет заявок'
            )}
          </span>
          {lastRequestStatus && (
            <span data-state={client.lastRequestStatus}>
              {lastRequestStatus}
            </span>
          )}
        </div>
        {client.comment && (
          <div className={styles.comment} title={client.comment}>
            {client.comment}
          </div>
        )}
      </div>
      <div className={`${card.footer} ${styles.footer}`}>
        {statistics.length > 0 && (
          <Metrics
            className={styles.metrics}
            {...(onWorks && {
              type: 'button',
              'aria-label': `Заявки и ${terms.plural} · ${name}`,
              'data-prevent-parent-click': true,
              disabled: Boolean(loading),
              onClick: onWorks,
            })}
          >
            {statistics.map((item) => (
              <span key={item.label}>
                {item.label}
                <b>{item.value}</b>
              </span>
            ))}
          </Metrics>
        )}
        <CardContacts client={client} />
      </div>
    </CardWrapper>
  )
}

ClientCard.propTypes = {
  client: PropTypes.shape({
    _id: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    firstName: PropTypes.string,
    secondName: PropTypes.string,
    thirdName: PropTypes.string,
    phone: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    telegram: PropTypes.string,
    email: PropTypes.string,
    max: PropTypes.string,
    avitoUrl: PropTypes.string,
    preferredContactChannel: PropTypes.string,
    preferredContactChannelOther: PropTypes.string,
    messengerPushMuted: PropTypes.bool,
    significantDates: PropTypes.arrayOf(
      PropTypes.shape({
        title: PropTypes.string,
        date: PropTypes.oneOfType([
          PropTypes.string,
          PropTypes.instanceOf(Date),
        ]),
        comment: PropTypes.string,
      })
    ),
    comment: PropTypes.string,
    requestsCount: PropTypes.number,
    eventsCount: PropTypes.number,
    canceledEventsCount: PropTypes.number,
    completedEventsCount: PropTypes.number,
    lastRequest: PropTypes.instanceOf(Date),
    lastRequestStatus: PropTypes.string,
  }).isRequired,
  style: PropTypes.shape({}),
  selected: PropTypes.bool,
  onWorks: PropTypes.func,
  onEdit: PropTypes.func,
  onView: PropTypes.func.isRequired,
  onDelete: PropTypes.func,
}

ClientCard.defaultProps = {
  style: null,
}

export default ClientCard
