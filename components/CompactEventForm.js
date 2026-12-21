import fieldHelp from '@helpers/fieldHelp.json'
import scrollExpandedEventSection from '@helpers/scrollExpandedEventSection.mjs'
import FieldHelp from './FieldHelp'
import { useEffect, useRef, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faXmark } from '@fortawesome/free-solid-svg-icons/faXmark'
import { EVENT_STATUSES } from '@helpers/constants'
import Section from './CompactEventSection'
import AppButton from './AppButton'
import AiBadge from './AiBadge'
import getPersonFullName from '@helpers/getPersonFullName'
import formatAddress from '@helpers/formatAddress'
import { formatEventDateRange } from '@helpers/formatEventDateRange.mjs'

const dateLabel = (value) => {
  if (!value || Number.isNaN(new Date(value).getTime())) return ''
  return new Date(value).toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}
const money = (value) => `${Number(value).toLocaleString('ru-RU')} ₽`
const EMPTY_AI_HIGHLIGHTED_FIELDS = new Set()
const sectionGroup =
  'mb-3 min-w-0 rounded-2xl border border-[var(--cabinet-divider)] bg-[var(--cabinet-surface)] px-3 text-[var(--cabinet-ink)]'

// The legacy and compact layouts receive the same controls and save state.
export default function CompactEventForm({
  fields,
  errors,
  validationAttempt,
  initialTab,
  openDatesInitially = false,
  isClosed,
  isDraft,
  isNew,
  selectedClient,
  services,
  servicesIds,
  onRemoveService,
  eventType,
  eventDate,
  dateEnd,
  address,
  contractSum,
  paidAmount = 0,
  expenseAmount = 0,
  waitDeposit,
  depositExpectedAmount,
  additionalEvents,
  otherContacts,
  documents,
  documentsEnabled = true,
  proposalsEnabled = false,
  proposalsSummary,
  showColleagueTransferControls = true,
  isTransferred = false,
  colleague = null,
  aiHighlightedFields = EMPTY_AI_HIGHLIGHTED_FIELDS,
  statusLabel,
  status,
  onClearDates,
}) {
  const ref = useRef(null)
  const [openContacts] = useState(
    !openDatesInitially &&
      (!initialTab ||
        initialTab === 'Общие' ||
        initialTab === 'Клиент и Контакты')
  )
  useEffect(() => {
    if (!validationAttempt) return
    const frame = requestAnimationFrame(() => {
      const target = ref.current?.querySelector('[data-invalid="true"]')
      const section = target?.querySelector('details')
      if (section) section.open = true
      target?.scrollIntoView?.({ block: 'nearest', behavior: 'auto' })
      const field =
        target?.querySelector('[aria-invalid="true"]:not(:disabled)') ??
        target?.querySelector('summary')
      field?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [validationAttempt])
  const pending = additionalEvents.filter((item) => !item.done)
  const statusDefinition =
    EVENT_STATUSES.find((item) => item.value === status) || EVENT_STATUSES[0]
  const next = [...pending]
    .filter((item) => item.date)
    .sort((a, b) => new Date(a.date) - new Date(b.date))[0]
  const selectedServices = services
    ? servicesIds.map(
        (id) =>
          services.find((item) => item._id === id) || {
            _id: id,
            title: 'Услуга',
          }
      )
    : []
  const servicesSummary = services
    ? selectedServices.map((service) => service.title).join(', ')
    : `Выбрано услуг: ${servicesIds.length}`
  const transferredToName = getPersonFullName(colleague)
  const detailsSummary = isTransferred
    ? transferredToName
      ? `Передано: ${transferredToName}`
      : 'Передано коллеге'
    : showColleagueTransferControls
      ? 'Комментарий, дата заявки, передача коллеге'
      : 'Комментарий, дата заявки'
  const hasAiHighlight = (...fieldNames) =>
    fieldNames.some((fieldName) => aiHighlightedFields.has(fieldName))
  return (
    <div
      ref={ref}
      className="compact-event-form"
      data-new={isNew || undefined}
      onClick={scrollExpandedEventSection}
    >
      {isNew ? (
        <p className="mb-3 text-sm text-[var(--cabinet-muted)]">
          {isDraft
            ? 'Заявку можно сохранить без даты'
            : 'Укажите клиента и дату начала'}
        </p>
      ) : null}
      {fields.hints}
      <fieldset
        disabled={isClosed}
        className="m-0 min-w-0 border-0 p-0 disabled:opacity-60"
      >
        <div
          className={sectionGroup + ' compact-client-block'}
          data-inline={(isNew && openContacts) || undefined}
          data-invalid={Boolean(errors.clientId)}
        >
          <Section
            title="Клиент и прочие контакты"
            icon="user"
            summary={
              openContacts
                ? ''
                : [
                    getPersonFullName(selectedClient, {
                      fallback: 'Клиент не выбран',
                    }),
                    otherContacts.length
                      ? `Прочих контактов: ${otherContacts.length}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')
            }
            initiallyOpen={openContacts}
            noDivider
            wrapSummary
            invalid={Boolean(errors.clientId)}
            aiHighlighted={hasAiHighlight('clientId')}
          >
            {fields.client}
            {fields.contacts}
          </Section>
        </div>
        <div className={sectionGroup}>
          <div data-invalid={Boolean(errors.servicesIds || errors.eventType)}>
            <Section
              title={
                eventType?.trim() ||
                (servicesIds.length
                  ? 'Услуги и тип события'
                  : hasAiHighlight('servicesIds', 'eventType')
                    ? 'Добавить услугу и тип события'
                    : 'Тип и услуги')
              }
              summary={servicesSummary || 'Выбрать тип и услуги'}
              wrapSummary
              icon="work"
              invalid={Boolean(errors.servicesIds || errors.eventType)}
              aiHighlighted={hasAiHighlight('servicesIds', 'eventType')}
            >
              <div className="input-label flex items-center gap-1 px-1 text-xs font-semibold select-none">
                Услуги
                {hasAiHighlight('servicesIds') ? <AiBadge title="Заполнено ИИ" /> : null}
                <FieldHelp text={fieldHelp['event.services']} label="Услуги" />
              </div>
              <div className="flex flex-wrap items-center gap-2 py-2">
                {selectedServices.map((service) => (
                  <button
                    key={service._id}
                    type="button"
                    className="compact-event-service"
                    onClick={() => onRemoveService(service._id)}
                    aria-label={`Убрать услугу «${service.title}»`}
                  >
                    <span className="min-w-0 break-words">{service.title}</span>
                    <FontAwesomeIcon icon={faXmark} />
                  </button>
                ))}
                {fields.services}
              </div>
              {errors.servicesIds ? (
                <p role="alert" className="text-sm text-red-600">
                  {errors.servicesIds}
                </p>
              ) : null}
              {fields.eventType}
            </Section>
          </div>
          <div data-invalid={Boolean(errors.eventDate || errors.dateEnd)}>
            <Section
              title="Дата и время"
              help={fieldHelp['event.dates']}
              initiallyOpen={
                openDatesInitially ||
                Boolean(isNew && !isDraft && openContacts && !eventDate)
              }
              icon="date"
              summary={formatEventDateRange(eventDate, dateEnd)}
              wrapSummary
              invalid={Boolean(errors.eventDate || errors.dateEnd)}
              aiHighlighted={hasAiHighlight('eventDate', 'dateEnd')}
            >
              {fields.dates}
              {(isDraft || status === 'canceled') && (eventDate || dateEnd) ? (
                <AppButton
                  variant="secondary"
                  size="sm"
                  className="mt-3"
                  onClick={onClearDates}
                >
                  {isDraft ? 'Дата пока неизвестна' : 'Убрать даты'}
                </AppButton>
              ) : null}
              {errors.dateEnd ? (
                <p role="alert" className="text-sm text-red-600">
                  {errors.dateEnd}
                </p>
              ) : null}
            </Section>
          </div>
          <Section
            title="Место проведения"
            noDivider
            icon="pin"
            summary={formatAddress(address, 'Добавить адрес')}
            aiHighlighted={hasAiHighlight('address')}
          >
            {fields.address}
          </Section>
        </div>
        <div className={sectionGroup}>
          <Section
            title="Финансы"
            icon="wallet"
            wrapSummary
            summary={[
              isNew && !paidAmount && !waitDeposit && !contractSum
                ? 'Получено 0 ₽'
                : `Оплачено: ${money(paidAmount)}`,
              expenseAmount ? `Затраты: ${money(expenseAmount)}` : '',
              contractSum
                ? `Договорная сумма: ${money(contractSum)}`
                : isNew
                  ? ''
                  : 'Сумма не согласована',
              waitDeposit
                ? `ждём задаток${depositExpectedAmount ? ` ${money(depositExpectedAmount)}` : ''}`
                : '',
            ]
              .filter(Boolean)
              .join(' • ')}
            initiallyOpen={initialTab === 'Финансы'}
            aiHighlighted={hasAiHighlight(
              'contractSum',
              'waitDeposit',
              'depositExpectedAmount',
              'depositDueAt',
              'financeComment',
              'isByContract'
            )}
          >
            {fields.finance}
            {fields.transactions}
          </Section>
          <Section
            title="Задачи и события"
            aiHighlighted={hasAiHighlight('additionalEvents')}
            initiallyOpen={initialTab === 'Задачи и события'}
            noDivider
            help={fieldHelp['event.tasks']}
            icon="clock"
            summary={
              next
                ? [
                    dateLabel(next.date),
                    next.title,
                    pending.length > 1 ? `Ещё ${pending.length - 1}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : pending.length
                  ? `Задач без даты: ${pending.length}`
                  : additionalEvents.length
                    ? `Выполнено: ${additionalEvents.length}`
                    : 'Добавить задачу или событие'
            }
          >
            {fields.reminders}
          </Section>
        </div>
        <div className={sectionGroup}>
          <Section
            title="Файлы и документы"
            help={fieldHelp['documents.event']}
            icon="attachment"
            initiallyOpen={initialTab === 'Файлы и документы'}
            scrollOnOpen={initialTab === 'Файлы и документы'}
            summary={documentsEnabled ? `Документов: ${documents.length}` : 'Недоступно на текущем тарифе'}
          >
            {fields.documents}
          </Section>
          {proposalsEnabled ? (
            <Section
              title="Коммерческие предложения"
              initiallyOpen={initialTab === 'Коммерческие предложения'}
            scrollOnOpen={initialTab === 'Коммерческие предложения'}
              help={fieldHelp['proposal.section']}
              icon="document"
              summary={proposalsSummary || 'Загружаем предложения…'}
            >
              {fields.proposals}
            </Section>
          ) : null}
          {fields.importantNote}
          <div data-invalid={Boolean(errors.colleagueId)}>
            <Section
              title="Другие детали"
              noDivider
              icon="settings"
              summary={detailsSummary}
              wrapSummary
              invalid={Boolean(errors.colleagueId)}
              aiHighlighted={hasAiHighlight('description')}
            >
              {fields.description}
              {fields.other}
            </Section>
          </div>
        </div>
      </fieldset>
      <div className={sectionGroup} data-invalid={Boolean(errors.cancelReason)}>
        <Section
          title={`Статус: ${statusLabel}`}
          help={fieldHelp['event.status']}
          noDivider
          icon={statusDefinition.icon}
          iconClassName={`event-status-picker__option--${statusDefinition.value}`}
          iconStyle={{ color: 'var(--event-status-accent)', opacity: 1 }}
          invalid={Boolean(errors.cancelReason)}
          summary={errors.cancelReason || 'Изменить'}
        >
          {fields.status}
        </Section>
      </div>
      {fields.google}
    </div>
  )
}
