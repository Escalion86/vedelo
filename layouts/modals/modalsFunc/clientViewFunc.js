import ClientReviewsList from '@components/ClientReviewsList'
import { useEffect, useMemo, useState } from 'react'
import AppButton from '@components/AppButton'
import EventCard from '@layouts/cards/EventCard'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import CardButtons from '@components/CardButtons'
import ContactsIconsButtons from '@components/ContactsIconsButtons'
import DocumentsEditor from '@components/DocumentsEditor'
import Notice from '@components/Notice'
import useSnackbar from '@helpers/useSnackbar'
import getPersonFullName from '@helpers/getPersonFullName'
import { formatPhoneWithPlus } from '@helpers/phoneUi'
import formatRecordPhone from '../../cards/RecordPhone'
import { OBLIGATION_PAYMENT_METHOD } from '@helpers/transactionObligation'
import {
  useClientQuery,
  useClientRelationsQuery,
  useClientsQuery,
  useClientActions,
} from '@helpers/useClientsQuery'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import CabinetIcon from '@components/CabinetIcon'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import { resolveClientTypes } from '@helpers/clientTypes.mjs'
import { getEventStatusFlags } from '@helpers/eventStatusFilter'
import styles from './RecordDetails.module.css'
import details from './ContactDetails.module.css'

const ClientJobs = ({
  clientId,
  events,
  transactions,
  terms,
  modalsFunc,
  history,
  setHistoryId,
  embedded,
  finance,
}) => {
  const [historyGroup, setHistoryGroup] = useState('all')
  const [showAll, setShowAll] = useState(false)
  const openHistory = () => {
    if (!embedded) return modalsFunc.client?.events?.(clientId)
    setHistoryId(clientId)
    setHistoryGroup('all')
  }
  const now = new Date()
  const jobs = events
    .map((event) => {
      const flags = getEventStatusFlags(event, now)
      const group = flags.canceled
        ? 'canceled'
        : flags.request
          ? 'requests'
          : flags.finished || flags.closed
            ? 'completed'
            : 'active'
      const date = event.eventDate ?? event.dateEnd
      const ended = event.dateEnd ?? event.eventDate
      const isPast = ended && new Date(ended) < now
      const priority = flags.canceled ? 2 : isPast || flags.closed ? 1 : 0
      const stamp = new Date(
        date ?? event.requestCreatedAt ?? event.createdAt ?? 0
      ).getTime()
      return {
        event,
        group,
        priority,
        stamp: !date && !priority ? Infinity : stamp,
      }
    })
    .sort(
      (a, b) =>
        a.priority - b.priority ||
        (a.priority ? b.stamp - a.stamp : a.stamp - b.stamp)
    )

  const renderJob = ({ event }) => (
    <div key={event._id} className="min-w-0">
      {event.clientId !== clientId && (
        <p className={styles.muted}>
          {event.otherContacts?.find((contact) => contact.clientId === clientId)
            ?.comment || 'Дополнительный контакт'}
        </p>
      )}
      <EventCard
        eventId={event._id}
        event={event}
        transactions={transactions}
        showClient={event.clientId !== clientId}
        noHorizontalPadding
      />
    </div>
  )
  if (history) {
    const groups = [
      ['all', 'Все'],
      ['requests', 'Заявки'],
      ['active', 'Будут'],
      ['completed', 'Прошли'],
      ['canceled', 'Отмены'],
    ]
      .map(([key, label]) => ({
        key,
        label,
        rows: key === 'all' ? jobs : jobs.filter((item) => item.group === key),
      }))
      .filter((group) => group.key === 'all' || group.rows.length)
    const group = groups.find((item) => item.key === historyGroup) ?? groups[0]
    return (
      <SectionBlock
        title={`Заявки и ${terms.plural}`}
        action={
          <button
            type="button"
            className={styles.edit}
            onClick={() => setHistoryId(null)}
          >
            <CabinetIcon name="back" size={17} />К клиенту
          </button>
        }
      >
        <div
          className={styles.groups}
          role="group"
          aria-label={`Заявки и ${terms.plural} клиента`}
        >
          {groups.map(({ key, label, rows }) => (
            <button
              key={key}
              type="button"
              aria-pressed={group.key === key}
              onClick={() => setHistoryGroup(key)}
            >
              {label} · {rows.length}
            </button>
          ))}
        </div>
        {group.rows.map(renderJob)}
        {!jobs.length && <p className={styles.muted}>Пока нет записей</p>}
      </SectionBlock>
    )
  }
  const activeJobs = jobs.filter((item) => item.priority === 0)
  const currentJobs = activeJobs.length ? activeJobs : jobs.slice(0, 1)
  const editableJobs = jobs.filter(
    ({ event }) => event.status !== 'canceled' && event.status !== 'closed'
  )
  const tasks = editableJobs
    .flatMap(({ event }) =>
      (event.additionalEvents ?? []).map((task, index) => ({
        task,
        event,
        index,
      }))
    )
    .sort((a, b) =>
      String(a.task.date || '9999').localeCompare(String(b.task.date || '9999'))
    )
  const openTasks = (event) => modalsFunc.event?.additionalEvents?.(event._id)
  const renderTask = ({ task, event, index }) => (
    <button
      key={`${event._id}-${index}`}
      type="button"
      className={styles.task}
      onClick={() => openTasks(event)}
    >
      <CabinetIcon name={task.done ? 'check' : 'task'} size={18} />
      <span>
        <strong>{task.title || 'Задача'}</strong>
        <small>
          {task.date
            ? new Date(task.date).toLocaleString('ru-RU', {
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              })
            : 'Без даты'}{' '}
          · {event.eventType || terms.labelCapitalized}
        </small>
      </span>
      <CabinetIcon name="next" size={16} />
    </button>
  )
  const todo = tasks.filter(({ task }) => !task.done)
  const done = tasks.filter(({ task }) => task.done)
  return (
    <>
      <SectionBlock
        title={
          activeJobs.length
            ? terms.mode === 'events'
              ? 'Ближайшее мероприятие'
              : 'Ближайший заказ'
            : terms.pluralCapitalized
        }
        action={
          <button
            type="button"
            className={styles.edit}
            aria-label="Посмотреть все"
            onClick={openHistory}
          >
            Все · {jobs.length}
            <CabinetIcon name="next" size={16} />
          </button>
        }
      >
        {(showAll ? currentJobs : currentJobs.slice(0, 1)).map(renderJob)}
        {!currentJobs.length && (
          <p className={styles.muted}>Пока нет записей</p>
        )}
        {currentJobs.length > 1 && (
          <AppButton
            variant="ghost"
            size="sm"
            aria-expanded={showAll}
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll ? 'Свернуть' : `+ ещё ${currentJobs.length - 1}`}
          </AppButton>
        )}
      </SectionBlock>
      {finance}
      {editableJobs.length > 0 && (
        <SectionBlock
          title={
            <>
              Задачи и события{' '}
              <span className={styles.count}>{todo.length}</span>
            </>
          }
          action={
            editableJobs.length === 1 && (
              <button
                type="button"
                className={styles.edit}
                onClick={() => openTasks(editableJobs[0].event)}
              >
                <CabinetIcon name="add" size={16} />
                Добавить
              </button>
            )
          }
        >
          {editableJobs.length > 1 && (
            <details>
              <summary>Добавить задачу или событие</summary>
              {editableJobs.map(({ event }) => (
                <button
                  key={event._id}
                  type="button"
                  className={styles.task}
                  onClick={() => openTasks(event)}
                >
                  {event.eventType || terms.labelCapitalized} ·{' '}
                  {event.eventDate
                    ? new Date(event.eventDate).toLocaleDateString('ru-RU')
                    : 'Без даты'}
                </button>
              ))}
            </details>
          )}
          {todo.length ? (
            todo.map(renderTask)
          ) : (
            <p className={styles.muted}>Нет открытых задач</p>
          )}
          {done.length > 0 && (
            <details>
              <summary>Выполненные · {done.length}</summary>
              {done.map(renderTask)}
            </details>
          )}
        </SectionBlock>
      )}
    </>
  )
}

const formatSignificantDate = (value) => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: 'long',
  })
}

const SectionBlock = ({ title, action, children }) => (
  <section className={styles.section}>
    <div className="mb-2 flex items-center justify-between gap-2">
      <h3>{title}</h3>
      {action}
    </div>
    {children}
  </section>
)

const ClientInfo = ({ icon, title, caption, children, onClick }) => {
  const label = (
    <>
      <CabinetIcon name={icon} size={19} />
      <span>{title}</span>
      {caption && <small>{caption}</small>}
      <CabinetIcon name="next" size={16} />
    </>
  )
  return onClick ? (
    <button className={details.link} type="button" onClick={onClick}>
      {label}
    </button>
  ) : (
    <details>
      <summary className={details.link}>{label}</summary>
      <div className={details.content}>{children}</div>
    </details>
  )
}

const CardButtonsComponent = ({ client, onEdit }) => (
  <CardButtons
    item={client}
    typeOfItem="client"
    minimalActions
    alwaysCompact
    onEdit={onEdit}
    dropDownPlacement="left"
  />
)

const clientViewFunc = (clientId) => {
  const ClientViewModal = ({
    setTopLeftComponent,
    embedded = false,
    history = false,
    setHistoryId,
  }) => {
    const siteSettings = useAtomValue(siteSettingsAtom)
    const snackbar = useSnackbar()
    const { data: clients = [] } = useClientsQuery()
    const initialClient = useMemo(
      () => clients.find((item) => item._id === clientId) ?? null,
      [clients]
    )
    const { data: client = initialClient, isPending } = useClientQuery(
      clientId,
      initialClient
    )
    const modalsFunc = useAtomValue(modalsFuncAtom)
    const terms = useWorkItemTerminology()
    const loggedUser = useAtomValue(loggedUserAtom)
    const tariffs = useAtomValue(tariffsAtom)
    const clientActions = useClientActions()
    const {
      data: relations,
      isError: relationsError,
      isFetching: relationsFetching,
      refetch: refetchRelations,
    } = useClientRelationsQuery(clientId)
    const events = useMemo(() => relations?.events ?? [], [relations?.events])
    const transactions = useMemo(
      () => relations?.transactions ?? [],
      [relations?.transactions]
    )

    let incomeTotal = 0
    let expenseTotal = 0
    let obligationTotal = 0
    for (const item of transactions) {
      if (item.clientId !== clientId) continue
      const amount = Number(item.amount ?? 0)
      if (item.paymentMethod === OBLIGATION_PAYMENT_METHOD) {
        obligationTotal += amount
      } else if (item.type === 'income') {
        incomeTotal += amount
      } else if (item.type === 'expense') {
        expenseTotal += amount
      }
    }
    const balanceTotal = incomeTotal - expenseTotal
    const requisitesLines = useMemo(() => {
      if (!client) return []
      const rows = []
      if (client.legalName) rows.push(`Наименование: ${client.legalName}`)
      if (client.inn) rows.push(`ИНН: ${client.inn}`)
      if (client.kpp) rows.push(`КПП: ${client.kpp}`)
      if (client.ogrn) rows.push(`ОГРН/ОГРНИП: ${client.ogrn}`)
      if (client.bankName) rows.push(`Банк: ${client.bankName}`)
      if (client.bik) rows.push(`БИК: ${client.bik}`)
      if (client.checkingAccount)
        rows.push(`Расчетный счет: ${client.checkingAccount}`)
      if (client.correspondentAccount)
        rows.push(`Корр. счет: ${client.correspondentAccount}`)
      if (client.legalAddress)
        rows.push(`Юридический адрес: ${client.legalAddress}`)
      return rows
    }, [client])
    const significantDates = useMemo(
      () =>
        (Array.isArray(client?.significantDates)
          ? client.significantDates
          : []
        ).filter((item) => item?.title || item?.date || item?.comment),
      [client]
    )
    const canUseDocuments = getUserTariffAccess(
      loggedUser,
      tariffs
    )?.allowDocuments

    const updateClientDocuments = async (documents) => {
      await clientActions.set({ ...client, documents })
    }

    useEffect(() => {
      if (setTopLeftComponent)
        setTopLeftComponent(() => (
          <CardButtonsComponent
            client={client}
            onEdit={() => modalsFunc.client?.edit?.(clientId)}
          />
        ))
    }, [client, modalsFunc.client, setTopLeftComponent])

    if (clientId && !client && isPending)
      return <Notice role="status">Загружаем клиента…</Notice>
    if (!clientId || !client)
      return <Notice tone="warning">Клиент не найден</Notice>

    const fullName = getPersonFullName(client, { fallback: 'Без имени' })
    const showTransactions = () => modalsFunc.client?.transactions?.(clientId)
    const finance = (
      <SectionBlock
        title="Финансы за всё время"
        action={
          <button
            type="button"
            className={styles.edit}
            disabled={!modalsFunc.client?.transactions}
            onClick={showTransactions}
          >
            Операции <CabinetIcon name="next" size={16} />
          </button>
        }
      >
        <button
          type="button"
          className={details.totals}
          onClick={showTransactions}
          disabled={!modalsFunc.client?.transactions}
        >
          {[
            ['Доходы', incomeTotal],
            ['Расходы', expenseTotal],
            ['Итог', balanceTotal],
          ].map(([label, amount]) => (
            <span key={label}>
              {label}
              <strong>
                {relations ? `${amount.toLocaleString('ru-RU')} ₽` : '—'}
              </strong>
            </span>
          ))}
          {obligationTotal !== 0 && (
            <small>
              Обязательства к получению или оплате ·{' '}
              {obligationTotal.toLocaleString('ru-RU')} ₽
            </small>
          )}
        </button>
      </SectionBlock>
    )
    const clientPhone = formatPhoneWithPlus(client.phone)
    const copyPhone = async () => {
      try {
        await navigator.clipboard.writeText(clientPhone)
        snackbar.success('Номер скопирован')
      } catch {
        snackbar.error('Не удалось скопировать номер')
      }
    }
    const initials = fullName
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('')

    const typeLabel =
      client.clientType && client.clientType !== 'none'
        ? resolveClientTypes(siteSettings).find(
            (item) => item.value === client.clientType
          )?.name
        : null
    return (
      <div
        className={embedded ? `${styles.view} ${styles.embedded}` : styles.view}
      >
        {embedded && (
          <div className={styles.bar}>
            <span>{typeLabel || 'Клиент'}</span>
            <span className={styles.space} />
            {modalsFunc.client?.createEvent && (
              <button
                type="button"
                className={styles.action}
                aria-label={`Добавить ${terms.accusative} или заявку`}
                onClick={() => modalsFunc.client.createEvent(client)}
              >
                <CabinetIcon name="add" size={17} />
                {terms.labelCapitalized}
              </button>
            )}
            {modalsFunc.client?.edit && (
              <button
                type="button"
                className={styles.edit}
                aria-label="Редактировать клиента"
                onClick={() => modalsFunc.client.edit(clientId)}
              >
                <CabinetIcon name="edit" size={17} />
                <span>Изменить</span>
              </button>
            )}
            <CardButtonsComponent
              client={client}
              onEdit={() => modalsFunc.client?.edit?.(clientId)}
            />
          </div>
        )}
        <div className={styles.identity}>
          <div className="flex min-w-0 items-center gap-3">
            <div className={styles.avatar} aria-hidden="true">
              {initials || 'К'}
            </div>
            <div className="min-w-0">
              <h2>{fullName}</h2>
              {clientPhone ? (
                <button
                  type="button"
                  className={details.phone}
                  onClick={copyPhone}
                  title="Скопировать номер телефона"
                  aria-label={`Скопировать номер телефона ${clientPhone}`}
                >
                  {formatRecordPhone(clientPhone)}
                  <CabinetIcon name="copy" size={15} />
                </button>
              ) : (
                <p className={styles.muted}>Телефон не указан</p>
              )}
            </div>
          </div>
          {!embedded && !setTopLeftComponent && (
            <CardButtonsComponent
              client={client}
              onEdit={() => modalsFunc.client?.edit?.(clientId)}
            />
          )}
          <ContactsIconsButtons
            cabinetIcons
            className={styles.contactButtons}
            user={client}
            showChat
            compactButtons
          />
        </div>
        {!history && (
          <>
            {client.messengerPushMuted && (
              <p className={styles.muted}>Уведомления отключены</p>
            )}
            {client.preferredContactChannel === 'avito' && (
              <p className={styles.muted}>Основной канал связи — Авито</p>
            )}
            {client.preferredContactChannel === 'other' &&
              client.preferredContactChannelOther && (
                <p className={styles.muted}>
                  {client.preferredContactChannelOther}
                </p>
              )}
            {client.comment && (
              <p className="whitespace-pre-wrap">{client.comment}</p>
            )}
          </>
        )}
        {relationsError ? (
          <Notice
            tone="warning"
            role="status"
            className="flex flex-wrap items-center gap-2"
          >
            {relations
              ? 'Не удалось обновить связанные данные'
              : 'Не удалось загрузить работы и транзакции'}
            <AppButton
              variant="secondary"
              size="sm"
              disabled={relationsFetching}
              aria-busy={relationsFetching}
              onClick={() => refetchRelations()}
            >
              Повторить
            </AppButton>
          </Notice>
        ) : !relations && relationsFetching ? (
          <Notice role="status">Загружаем работы и транзакции…</Notice>
        ) : null}

        {!relations && !history && finance}
        {relations && (
          <ClientJobs
            finance={finance}
            clientId={clientId}
            events={events}
            transactions={transactions}
            terms={terms}
            modalsFunc={modalsFunc}
            embedded={embedded}
            history={history}
            setHistoryId={setHistoryId}
          />
        )}
        {!history && (
          <div className={details.links}>
            {significantDates.map((item, index) => (
              <ClientInfo
                key={`${item.title || 'date'}-${item.date || index}-${index}`}
                icon="date"
                title={item.title || 'Значимая дата'}
                caption={formatSignificantDate(item.date)}
              >
                <div className="whitespace-pre-wrap">
                  {item.comment || 'Нет комментария'}
                </div>
                {modalsFunc.client?.edit && (
                  <button
                    type="button"
                    className={styles.edit}
                    onClick={() => modalsFunc.client.edit(clientId)}
                  >
                    <CabinetIcon name="edit" size={16} />
                    Редактировать клиента
                  </button>
                )}
              </ClientInfo>
            ))}
            <ClientInfo
              icon="attachment"
              title="Файлы и документы"
              caption={
                client.documents?.length
                  ? `Прикреплено · ${client.documents.length}`
                  : null
              }
            >
              {canUseDocuments ? (
                <DocumentsEditor
                  documents={client.documents ?? []}
                  onChange={updateClientDocuments}
                  entityType="clients"
                  entityId={client._id}
                  entityLabel="клиента"
                  maxVisible={3}
                  noMargin
                />
              ) : (
                <Notice tone="warning">
                  Файлы и документы недоступны на текущем тарифе.
                </Notice>
              )}
            </ClientInfo>
            {requisitesLines.length > 0 && (
              <ClientInfo icon="document" title="Реквизиты">
                <div className="space-y-1">
                  {requisitesLines.map((line) => (
                    <div key={line}>{line}</div>
                  ))}
                </div>
              </ClientInfo>
            )}
            <ClientInfo icon="star" title="Отзывы клиента">
              <ClientReviewsList clientId={clientId} />
            </ClientInfo>
            {modalsFunc.client?.history && (
              <ClientInfo
                icon="history"
                title="История изменений"
                onClick={() => modalsFunc.client.history(clientId)}
              />
            )}
          </div>
        )}
      </div>
    )
  }

  return {
    title: 'Клиент',
    confirmButtonName: 'Закрыть',
    showDecline: false,
    onConfirm: true,
    Children: ClientViewModal,
  }
}

export default clientViewFunc
