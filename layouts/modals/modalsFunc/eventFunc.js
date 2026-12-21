import fieldHelp from '@helpers/fieldHelp.json'
import { formatMoney } from '@helpers/formatMoney'
import { normalizeTransactionCategory } from '@helpers/transactionCategory.mjs'
import { transactionDeletePrompt, transactionsForEvent } from '@helpers/transactionAllocations.mjs'
import useSnackbar from '@helpers/useSnackbar'
import { paymentSummary } from '@helpers/paymentSummary.mjs'
import { IMPORTANT_NOTE_MAX_LENGTH } from '@helpers/eventImportantNote.mjs'
import CabinetIcon from '@components/CabinetIcon'
import CompactEventForm from '@components/CompactEventForm'
import { EVENT_STATUSES } from '@helpers/constants'
import DateTimePicker from '@components/DateTimePicker'
import AiFieldHighlight from '@components/AiFieldHighlight'
import AiBadge from '@components/AiBadge'
import AiEventPlanSummary from '@components/AiEventPlanSummary'
import dayjs from 'dayjs'
import { additionalEventReviewKey, saveAiEventReview } from '@helpers/aiEventEditor.mjs'
import { apiJson } from '@helpers/apiClient'
import { useQueryClient } from '@tanstack/react-query'
import ErrorsList from '@components/ErrorsList'
import FormWrapper from '@components/FormWrapper'
import IconCheckBox from '@components/IconCheckBox'
import AddIconButton from '@components/AddIconButton'
import IconActionButton from '@components/IconActionButton'
import Notice from '@components/Notice'
import MutedText from '@components/MutedText'
import LoadingSpinner from '@components/LoadingSpinner'
import AppButton from '@components/AppButton'
import Textarea from '@components/Textarea'
import { faCircleCheck, faTrashAlt } from '@fortawesome/free-solid-svg-icons'
import { faPencilAlt } from '@fortawesome/free-solid-svg-icons/faPencilAlt'
import ClientPicker from '@components/ClientPicker'
import ColleaguePicker from '@components/ColleaguePicker'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  DEFAULT_ADDRESS,
  DEFAULT_EVENT,
  TRANSACTION_CATEGORIES,
  TRANSACTION_TYPES,
} from '@helpers/constants'
import TabContext from '@components/Tabs/TabContext'
import TabPanel from '@components/Tabs/TabPanel'
import EventStatusPicker from '@components/ValuePicker/EventStatusPicker'
import tariffsAtom from '@state/atoms/tariffsAtom'
import { postData } from '@helpers/CRUD'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import useErrors from '@helpers/useErrors'
import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
import { modalsFuncAtom } from '@state/atoms'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAtom, useAtomValue } from 'jotai'
import Input from '@components/Input'
import ComboBox from '@components/ComboBox'
import SelectActions from '@components/SelectActions'
import AddressPoolPicker from '@components/AddressPoolPicker'
import InputWrapper from '@components/InputWrapper'
import LabeledContainer from '@components/LabeledContainer'
import OtherContactsPicker from '@components/OtherContactsPicker'
import DocumentsEditor from '@components/DocumentsEditor'
import EventProposalsSummary from '@components/EventProposalsSummary'
import EventProposalsSection from '@components/EventProposalsSection'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import { resolveEventFormVariant } from '@helpers/eventFormVariant.mjs'
import {
  isAdditionalEventDone,
  isAdditionalEventEvent,
} from '@helpers/additionalEvents'
import ServiceMultiSelect from '@components/ServiceMultiSelect'
import ActionIconButton from '@components/ActionIconButton'
import selectEventServicesFunc from './selectEventServicesFunc'
import serviceFunc from './serviceFunc'
import listItemNameFunc from './listItemNameFunc'
import openEventAdditionalEventEditorModal from './eventAdditionalEventEditorModal'
import getPersonFullName from '@helpers/getPersonFullName'
import {
  getEventCloseSuggestionState,
  shouldSuggestEventClosingOnDismiss,
} from '@helpers/eventCloseSuggestion'
import { shouldShowEventConflictWarning } from '@helpers/eventConflictWarning'
import { getEventTransactionAction } from '@helpers/eventTransactionAction'
import {
  useDeleteTransactionMutation,
  useEventTransactionsQuery,
  useTransactionsQuery,
} from '@helpers/useTransactionsQuery'
import { useClientsQuery } from '@helpers/useClientsQuery'
import useEventServices from '@helpers/useEventServices'
import { useEventQuery, useEventsQuery } from '@helpers/useEventsQuery'
import {
  getCloseBlockedByObligationsMessage,
  getTransactionDateLabel,
  OBLIGATION_PAYMENT_METHOD,
} from '@helpers/transactionObligation'
import { normalizeDocumentTemplatesFromSettings } from '@helpers/documentTemplates'
import {
  mergeLegacyEventDocuments,
  normalizeEventDocuments,
} from '@helpers/eventDocuments'
import { shouldShowColleagueTransferControls } from '@helpers/firstRunWizard.mjs'
import { canUseProposalBuilder } from '@helpers/proposalAccess'
import { resolveWorkItemTerminology } from '@helpers/workItemTerminology.mjs'

const normalizeAddressValue = (rawAddress) => {
  const normalized = { ...DEFAULT_ADDRESS }

  if (!rawAddress) return normalized

  if (typeof rawAddress === 'string') {
    return { ...normalized, comment: rawAddress }
  }

  if (typeof rawAddress !== 'object') return normalized

  Object.keys(DEFAULT_ADDRESS).forEach((key) => {
    if (
      key in rawAddress &&
      rawAddress[key] !== undefined &&
      rawAddress[key] !== null
    ) {
      normalized[key] = rawAddress[key]
    }
  })

  return normalized
}

const getChangedPastDate = (value, previousValue, today) => {
  if (!value) return null
  const date = dayjs(value)
  if (!date.isBefore(today, 'day')) return null
  if (previousValue && date.isSame(dayjs(previousValue), 'day')) return null
  return date.format('DD.MM.YYYY')
}

const normalizeOtherContacts = (contacts) => {
  if (!Array.isArray(contacts)) return []
  return contacts
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      return {
        clientId: item.clientId ?? null,
        comment: typeof item.comment === 'string' ? item.comment : '',
      }
    })
    .filter(Boolean)
}

const normalizeAdditionalEvents = (items) => {
  if (!Array.isArray(items)) return []
  return items
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const kind = item.kind === 'event' ? 'event' : 'task'
      const done = kind === 'task' && Boolean(item.done)
      return {
        _id: item._id,
        kind,
        googleSyncMode: item.googleSyncMode,
        googleDurationMinutes: item.googleDurationMinutes,
        title: typeof item.title === 'string' ? item.title : '',
        description:
          typeof item.description === 'string' ? item.description : '',
        date: item.date ?? null,
        done,
        doneAt: done ? item.doneAt ?? null : null,
        googleCalendarEventId:
          typeof item.googleCalendarEventId === 'string'
            ? item.googleCalendarEventId
            : '',
      }
    })
    .filter(Boolean)
}

const requiresStartDate = (status) => status !== 'draft' && status !== 'canceled'

const getSuggestedDecisionAdditionalEventDate = (eventDateValue) => {
  const now = new Date()
  const suggested = new Date(now)
  suggested.setDate(suggested.getDate() + 3)
  suggested.setSeconds(0, 0)

  if (!eventDateValue) return suggested.toISOString()
  const eventDate = new Date(eventDateValue)
  if (Number.isNaN(eventDate.getTime())) return suggested.toISOString()

  const latestAllowed = new Date(eventDate)
  latestAllowed.setDate(latestAllowed.getDate() - 1)
  latestAllowed.setSeconds(0, 0)

  return (
    suggested.getTime() > latestAllowed.getTime() ? latestAllowed : suggested
  ).toISOString()
}

function ImportantNoteEditor({ value, onChange, locked }) {
  const [opened, setOpened] = useState(false)
  const editor = useRef(null)
  const moveFocus = useRef(false)
  const expanded = opened || Boolean(value)
  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    editor.current?.querySelector(expanded ? 'textarea' : 'button')?.focus()
  }, [expanded])

  if (locked && !value) return null
  const pin = <CabinetIcon name="pushpin" size={16} />
  const action = 'inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-(--cabinet-accent) hover:bg-(--cabinet-selected) focus-visible:outline-2 focus-visible:outline-(--cabinet-accent)'
  return (
    <div ref={editor} className="min-w-0 py-1">
      {expanded ? (
        <>
          <Textarea
            label={<span className="flex items-center gap-1.5 text-(--cabinet-accent)">{pin}Важно</span>}
            ariaLabel="Важно"
            inputClassName="min-w-0 resize-y"
            value={value}
            onChange={(text) => {
              setOpened(true)
              onChange(text)
            }}
            maxLength={IMPORTANT_NOTE_MAX_LENGTH}
            fullWidth
            smallMargin
          />
          {!locked && (
            <div className="flex items-center justify-between gap-2">
              <span className="px-1 text-xs tabular-nums text-(--cabinet-muted)">
                {value.length} / {IMPORTANT_NOTE_MAX_LENGTH}
              </span>
              <button
                type="button"
                className={action}
                aria-label="Убрать важное"
                onClick={() => {
                  moveFocus.current = true
                  setOpened(false)
                  onChange('')
                }}
              >
                Убрать
              </button>
            </div>
          )}
        </>
      ) : (
        <button
          type="button"
          className={action}
          onClick={() => {
            moveFocus.current = true
            setOpened(true)
          }}
        >
          {pin}Добавить важное
        </button>
      )}
    </div>
  )
}

const eventFunc = (
  eventId,
  clone = false,
  initialStatus = null,
  options = {}
) => {
  const initialTab = options?.initialTab || 'Общие'
  const EventModal = ({
    closeModal,
    setOnConfirmFunc,
    setOnDeclineFunc,
    setOnCloseButtonFunc,
    setOnShowOnCloseConfirmDialog,
    setDisableConfirm,
    setComponentInFooter,
    setConfirmButtonName,
    setTitle,
    setDeclineButtonShow,
    setCloseButtonShow,
  }) => {
    const { data: eventFromQuery } = useEventQuery(eventId)
    const event = eventId
      ? (options.aiPlan ? options.initialEvent : eventFromQuery)
      : (options?.initialEvent ?? null)
    const queryClient = useQueryClient()
    const [aiSaveStarted, setAiSaveStarted] = useState(false)
    const [aiSaveError, setAiSaveError] = useState('')
  const [aiCompleted, setAiCompleted] = useState(options.aiPlan?.completed)
    const aiSaveState = useRef({})
    const aiPreviewBaseline = useRef(null)
    const hasInitialEvent = Boolean(options?.initialEvent)
    const itemsFunc = useAtomValue(itemsFuncAtom)
    const setEvent = itemsFunc?.event?.set
    const { data: clients = [] } = useClientsQuery()
    const loggedUser = useAtomValue(loggedUserAtom)
    const [validationAttempt, setValidationAttempt] = useState(0)
    const [siteSettings, setSiteSettings] = useAtom(siteSettingsAtom)
    const useCompactForm = resolveEventFormVariant(loggedUser, siteSettings) === 'compact'
    const workItemTerms = resolveWorkItemTerminology(siteSettings)
    const colleagues = useMemo(
      () => clients.filter((client) => client.clientType === 'colleague'),
      [clients]
    )
    const modalsFunc = useAtomValue(modalsFuncAtom)
    const snackbar = useSnackbar()
    const { data: cachedTransactions = [] } = useTransactionsQuery(undefined, {
      enabled: false,
    })
    const tariffs = useAtomValue(tariffsAtom)
    const { services, servicesStatus } = useEventServices(siteSettings)
    const { data: eventsPayload } = useEventsQuery({
      scope: 'all',
      enabled: false,
    })
    const events = useMemo(
      () => eventsPayload?.data ?? [],
      [eventsPayload?.data]
    )
    const deleteTransactionMutation = useDeleteTransactionMutation()
    const closeModalRef = useRef(closeModal)
    const checkedAfterPayment = useRef(null)
    const [aiHighlightedFields, setAiHighlightedFields] = useState(
      () =>
        new Set(
          !clone && Array.isArray(options?.aiFilledFields)
            ? options.aiFilledFields
            : []
        )
    )
    const importAiMetadataLoadedRef = useRef(false)
    const [aiWarnings, setAiWarnings] = useState(() =>
      !clone && Array.isArray(options?.aiWarnings)
        ? options.aiWarnings.filter(
            (warning) => typeof warning === 'string' && warning.trim()
          )
        : []
    )
    useEffect(() => {
      if (
        options.aiPlan ||
        options.aiWarnings?.length ||
        importAiMetadataLoadedRef.current ||
        !eventId ||
        (!event?.importedFromCalendar && !event?.importedFromFile) ||
        (event?.importedFromFile
          ? event.fileImportChecked
          : event?.calendarImportChecked)
      ) {
        return
      }
      importAiMetadataLoadedRef.current = true
      const importedFields = event.importedFromFile
        ? event.fileImportAiFields
        : event.calendarImportAiFields
      const importedWarnings = event.importedFromFile
        ? event.fileImportWarnings
        : event.calendarImportWarnings
      if (Array.isArray(importedFields)) {
        setAiHighlightedFields(new Set(importedFields))
      }
      if (Array.isArray(importedWarnings)) {
        setAiWarnings(
          importedWarnings.filter(
            (warning) => typeof warning === 'string' && warning.trim()
          )
        )
      }
    }, [event])
    const clearAiFields = useCallback((...fields) => {
      setAiHighlightedFields((current) => {
        if (!fields.some((field) => current.has(field))) return current
        const next = new Set(current)
        fields.forEach((field) => next.delete(field))
        return next
      })
    }, [])

    const initialIsTransferred =
      event?.isTransferred ??
      (event?.colleagueId ? true : (DEFAULT_EVENT.isTransferred ?? false))

    const initialStatusValue = clone
      ? 'active'
      : (event?.status ?? initialStatus ?? DEFAULT_EVENT.status)
    const [status, setStatus] = useState(initialStatusValue)
    const [cancelReason, setCancelReason] = useState(
      clone ? '' : (event?.cancelReason ?? '')
    )
    const normalizedCancelReason = cancelReason.trim()
    const cancelReasons = useMemo(
      () => Array.from(new Set(
        (Array.isArray(siteSettings?.custom?.cancelReasons)
          ? siteSettings.custom.cancelReasons
          : [])
          .filter((reason) => typeof reason === 'string')
          .map((reason) => reason.trim())
          .filter(Boolean)
      )),
      [siteSettings?.custom?.cancelReasons]
    )
    const [persistedEventId, setPersistedEventId] = useState(event?._id ?? null)
    const isDraft = status === 'draft'
    const showColleagueTransferControls =
      shouldShowColleagueTransferControls(siteSettings)

    const presetClientId = eventId ? null : options.initialClient?._id
    const initialClientId = event?.clientId ?? presetClientId ?? DEFAULT_EVENT.clientId
    const [clientId, setClientId] = useState(initialClientId)
    const calendarPreset = !eventId && !clone && !hasInitialEvent &&
      typeof options.initialEventDate === 'string' && Number.isFinite(Date.parse(options.initialEventDate))
    const initialEventDate = calendarPreset
      ? options.initialEventDate
      : event?.eventDate ?? DEFAULT_EVENT.eventDate
    const initialDateEnd = calendarPreset && typeof options.initialDateEnd === 'string' &&
      Date.parse(options.initialDateEnd) > Date.parse(initialEventDate)
      ? options.initialDateEnd
      : event?.dateEnd ?? DEFAULT_EVENT.dateEnd ?? null
    const [eventDate, setEventDate] = useState(initialEventDate)
    const [dateEnd, setDateEnd] = useState(initialDateEnd)
    const [dateEndTouched, setDateEndTouched] = useState(false)
    const [documents, setDocuments] = useState(() =>
      mergeLegacyEventDocuments(
        clone ? DEFAULT_EVENT : (event ?? DEFAULT_EVENT)
      )
    )
    const [address, setAddress] = useState(() => {
      const normalized = normalizeAddressValue(event?.address)

      if (!normalized.town && siteSettings?.defaultTown && !eventId) {
        normalized.town = siteSettings.defaultTown
      }
      return normalized
    })

    const [contractSum, setContractSum] = useState(
      event?.contractSum ?? DEFAULT_EVENT.contractSum ?? 0
    )
    const [waitDeposit, setWaitDeposit] = useState(
      clone ? false : (event?.waitDeposit ?? DEFAULT_EVENT.waitDeposit ?? false)
    )
    const [depositDueAt, setDepositDueAt] = useState(
      clone ? null : (event?.depositDueAt ?? DEFAULT_EVENT.depositDueAt ?? null)
    )
    const [depositExpectedAmount, setDepositExpectedAmount] = useState(
      clone
        ? null
        : (event?.depositExpectedAmount ??
            DEFAULT_EVENT.depositExpectedAmount ??
            null)
    )
    const [isByContract, setIsByContract] = useState(
      event?.isByContract ?? DEFAULT_EVENT.isByContract ?? false
    )
    const [isTransferred, setIsTransferred] = useState(initialIsTransferred)
    const [colleagueId, setColleagueId] = useState(
      event?.colleagueId ?? DEFAULT_EVENT.colleagueId ?? null
    )
    const [description, setDescription] = useState(
      event?.description ?? event?.comment ?? DEFAULT_EVENT.description ?? ''
    )
    // Уточнённые данные заказа могут прийти после открытия формы из списка.
    // Пустая строка — явное удаление, undefined — поле ещё не редактировали.
    const [noteDraft, setNoteDraft] = useState()
    const storedNote = event?.importantNote ?? (eventId ? eventFromQuery?.importantNote : undefined)
    const initialNote = typeof storedNote === 'string' ? storedNote.trim() : ''
    const importantNote = noteDraft ?? initialNote
    const [eventType, setEventType] = useState(
      event?.eventType ?? DEFAULT_EVENT.eventType ?? ''
    )
    useEffect(() => {
      const renameType = ({ detail }) => setEventType(current =>
        detail.find(item => item.from === current)?.to || current)
      window.addEventListener('vedelo:event-types-renamed', renameType)
      return () => window.removeEventListener('vedelo:event-types-renamed', renameType)
    }, [])
    const [financeComment, setFinanceComment] = useState(
      event?.financeComment ?? DEFAULT_EVENT.financeComment ?? ''
    )
    const [requestCreatedAt, setRequestCreatedAt] = useState(() => {
      if (!eventId || clone) return new Date().toISOString()
      return (
        event?.requestCreatedAt ?? event?.createdAt ?? new Date().toISOString()
      )
    })
    const [additionalEvents, setAdditionalEvents] = useState(() =>
      clone
        ? []
        : normalizeAdditionalEvents(
            event?.additionalEvents ?? DEFAULT_EVENT.additionalEvents ?? []
          )
    )
    // Ссылки на исходные нормализованные строки не меняются при добавлении,
    // удалении соседей и раскрытии. Правка заменяет только свой объект.
    const [aiAdditionalEventSources, setAiAdditionalEventSources] = useState(() => new Set(
      aiHighlightedFields.has('additionalEvents')
        ? additionalEvents.filter((_, index) =>
            !options.aiPlan || options.aiAdditionalEventIndexes?.includes(index))
        : []
    ))
    const visibleAiFields = useMemo(() => {
      const fields = new Set(aiHighlightedFields)
      if (!additionalEvents.some(item => aiAdditionalEventSources.has(item)))
        fields.delete('additionalEvents')
      return fields
    }, [aiHighlightedFields, additionalEvents, aiAdditionalEventSources])
    const hasAiHighlightedFields = visibleAiFields.size > 0
    const isAiFieldHighlighted = useCallback(
      (field) => visibleAiFields.has(field),
      [visibleAiFields]
    )
    const [showDoneAdditionalEvents, setShowDoneAdditionalEvents] =
      useState(false)
    const [calendarImportChecked, setCalendarImportChecked] = useState(
      event?.calendarImportChecked ??
        (eventId ? (DEFAULT_EVENT.calendarImportChecked ?? false) : true)
    )
    const [fileImportChecked, setFileImportChecked] = useState(
      event?.fileImportChecked ?? false
    )
    const [servicesIds, setServicesIds] = useState(() => {
      const current = event?.servicesIds ?? DEFAULT_EVENT.servicesIds ?? []
      const serviceId = options.addServiceId
      return typeof serviceId === 'string' && serviceId && !current.includes(serviceId) &&
        status !== 'closed' && status !== 'canceled' ? [...current, serviceId] : current
    })
    const storedContacts = event?.otherContacts ?? (eventId ? eventFromQuery?.otherContacts : undefined)
    const initialContacts = useMemo(
      () => normalizeOtherContacts(storedContacts ?? DEFAULT_EVENT.otherContacts),
      [storedContacts]
    )
    const [contactsDraft, setContactsDraft] = useState()
    const otherContacts = contactsDraft ?? initialContacts
    const googleCalendarResponse = event?.googleCalendarResponse ?? null
    const googleCalendarResponseText = useMemo(() => {
      if (!googleCalendarResponse) return ''
      if (typeof googleCalendarResponse === 'string')
        return googleCalendarResponse
      try {
        return JSON.stringify(googleCalendarResponse, null, 2)
      } catch {
        return String(googleCalendarResponse)
      }
    }, [googleCalendarResponse])

    const importedFromCalendar =
      event?.importedFromCalendar ?? DEFAULT_EVENT.importedFromCalendar

    const [errors, , addError, removeError, clearErrors] = useErrors()
    const addErrorRef = useRef(addError)
    const clearErrorsRef = useRef(clearErrors)

    useEffect(() => {
      addErrorRef.current = addError
      clearErrorsRef.current = clearErrors
      closeModalRef.current = closeModal
    }, [addError, clearErrors, closeModal])

    const initialEventValues = useMemo(() => {
      return {
        clientId: initialClientId,
        eventDate: initialEventDate,
        address: (() => {
          const normalized = normalizeAddressValue(event?.address)
          if (
            !normalized.town &&
            siteSettings?.defaultTown &&
            !eventId &&
            !event?.address?.town
          ) {
            normalized.town = siteSettings.defaultTown
          }
          return normalized
        })(),
        contractSum: event?.contractSum ?? DEFAULT_EVENT.contractSum,
        waitDeposit: event?.waitDeposit ?? DEFAULT_EVENT.waitDeposit,
        depositDueAt: event?.depositDueAt ?? DEFAULT_EVENT.depositDueAt,
        depositExpectedAmount:
          event?.depositExpectedAmount ?? DEFAULT_EVENT.depositExpectedAmount,
        isByContract: event?.isByContract ?? DEFAULT_EVENT.isByContract,
        description:
          event?.description ?? event?.comment ?? DEFAULT_EVENT.description,
        eventType: event?.eventType ?? DEFAULT_EVENT.eventType,
        financeComment: event?.financeComment ?? DEFAULT_EVENT.financeComment,
        dateEnd: initialDateEnd,
        documents: mergeLegacyEventDocuments(
          clone ? DEFAULT_EVENT : (event ?? DEFAULT_EVENT)
        ),
        calendarImportChecked:
          event?.calendarImportChecked ??
          (eventId ? DEFAULT_EVENT.calendarImportChecked : true),
        fileImportChecked: event?.fileImportChecked ?? false,
        servicesIds: event?.servicesIds ?? DEFAULT_EVENT.servicesIds ?? [],
        otherContacts: initialContacts,
        colleagueId: event?.colleagueId ?? DEFAULT_EVENT.colleagueId,
        isTransferred: initialIsTransferred,
        status: initialStatusValue,
        cancelReason: clone ? '' : (event?.cancelReason ?? ''),
        requestCreatedAt:
          event?.requestCreatedAt ?? event?.createdAt ?? requestCreatedAt,
        additionalEvents: clone
          ? []
          : normalizeAdditionalEvents(
              event?.additionalEvents ?? DEFAULT_EVENT.additionalEvents ?? []
            ),
      }
    }, [
      event,
      initialClientId,
      initialContacts,
      initialEventDate,
      initialDateEnd,
      initialIsTransferred,
      initialStatusValue,
      requestCreatedAt,
      siteSettings?.defaultTown,
    ])

    const initialAddressSignature = useMemo(
      () => JSON.stringify(initialEventValues.address ?? {}),
      [initialEventValues.address]
    )

    const addressSignature = useMemo(
      () => JSON.stringify(address ?? {}),
      [address]
    )

    const isFormChanged = useMemo(
      () =>
        Boolean(options.aiPlan) ||
        (!eventId && hasInitialEvent) ||
        initialEventValues.clientId !== clientId ||
        initialEventValues.eventDate !== eventDate ||
        initialEventValues.dateEnd !== dateEnd ||
        initialAddressSignature !== addressSignature ||
        initialEventValues.contractSum !== contractSum ||
        initialEventValues.waitDeposit !== waitDeposit ||
        initialEventValues.depositDueAt !== depositDueAt ||
        initialEventValues.depositExpectedAmount !== depositExpectedAmount ||
        initialEventValues.isByContract !== isByContract ||
        initialEventValues.isTransferred !== isTransferred ||
        initialEventValues.colleagueId !== colleagueId ||
        initialEventValues.description !== description ||
        importantNote.trim() !== initialNote ||
        initialEventValues.eventType !== eventType ||
        initialEventValues.financeComment !== financeComment ||
        initialEventValues.status !== status ||
        initialEventValues.cancelReason !== (status === 'canceled' ? normalizedCancelReason : '') ||
        initialEventValues.requestCreatedAt !== requestCreatedAt ||
        JSON.stringify(initialEventValues.additionalEvents ?? []) !==
          JSON.stringify(additionalEvents) ||
        JSON.stringify(initialEventValues.documents ?? []) !==
          JSON.stringify(documents) ||
        initialEventValues.calendarImportChecked !== calendarImportChecked ||
        initialEventValues.fileImportChecked !== fileImportChecked ||
        JSON.stringify(initialEventValues.servicesIds ?? []) !==
          JSON.stringify(servicesIds) ||
        JSON.stringify(initialEventValues.otherContacts ?? []) !==
          JSON.stringify(otherContacts),
      [
        clientId,
        eventDate,
        dateEnd,
        initialAddressSignature,
        addressSignature,
        contractSum,
        waitDeposit,
        depositDueAt,
        depositExpectedAmount,
        isByContract,
        isTransferred,
        colleagueId,
        description,
        importantNote,
        initialNote,
        eventType,
        financeComment,
        documents,
        calendarImportChecked,
        fileImportChecked,
        servicesIds,
        otherContacts,
        initialEventValues,
        status,
        requestCreatedAt,
        additionalEvents,
        hasInitialEvent,
        normalizedCancelReason,
      ]
    )

    useEffect(() => {
      setAddress(initialEventValues.address)
    }, [initialEventValues.address])

    useEffect(() => {
      if (clone) return
      if (!event?._id) return
      setPersistedEventId(event._id)
    }, [event?._id])

    const sourceEventId = clone
      ? null
      : (persistedEventId ?? event?._id ?? null)
    const { data: transactions = cachedTransactions } = useEventTransactionsQuery(sourceEventId)

    useEffect(() => {
      const editing = !clone && Boolean(sourceEventId)
      setTitle?.(
        useCompactForm
          ? editing
            ? isDraft ? 'Изменить заявку' : `Изменить ${workItemTerms.accusative}`
            : isDraft ? 'Новая заявка' : workItemTerms.newLabel
          : editing ? `Редактирование ${workItemTerms.genitive}` : 'Создание рабочей карточки'
      )
      setConfirmButtonName?.(
        aiSaveStarted ? 'Повторить / сверить' : editing
          ? 'Сохранить'
          : useCompactForm
            ? isDraft ? 'Создать заявку' : `Создать ${workItemTerms.accusative}`
            : 'Создать'
      )
      setDeclineButtonShow?.(!useCompactForm)
      setCloseButtonShow?.(!useCompactForm)
    }, [
      setConfirmButtonName,
      aiSaveStarted,
      setTitle,
      setDeclineButtonShow,
      setCloseButtonShow,
      sourceEventId,
      workItemTerms.genitive,
      workItemTerms.accusative,
      workItemTerms.newLabel,
      useCompactForm,
      isDraft,
    ])

    const eventTransactions = useMemo(
      () =>
        transactionsForEvent(transactions, sourceEventId)
          .sort(
            (a, b) =>
              new Date(b.date ?? 0).getTime() - new Date(a.date ?? 0).getTime()
          ),
      [sourceEventId, transactions]
    )

    const paymentTotals = useMemo(() => paymentSummary(eventTransactions), [eventTransactions])
    const incomeTransactions = useMemo(
      () => eventTransactions.filter((item) => item.type === 'income'),
      [eventTransactions]
    )
    const expenseTransactions = useMemo(
      () => eventTransactions.filter((item) => item.type === 'expense'),
      [eventTransactions]
    )
    const hasDepositTransaction = useMemo(
      () =>
        incomeTransactions.some(
          (item) =>
            ['deposit', 'advance'].includes(String(item?.category ?? '')) &&
            item.paymentMethod !== OBLIGATION_PAYMENT_METHOD &&
            Number(item?.amount ?? 0) > 0
        ),
      [incomeTransactions]
    )
    const closeState = useMemo(
      () =>
        getEventCloseSuggestionState(
          {
            status,
            contractSum,
            isByContract,
            eventDate,
            dateEnd,
          },
          eventTransactions
        ),
      [contractSum, dateEnd, eventDate, eventTransactions, isByContract, status]
    )
    const canClose = closeState.canClose
    const isEventFinished = closeState.isEventFinished
    const canSetClosedStatus = !isDraft && isEventFinished && canClose
    const isClosed = status === 'closed'
    const formLockedClassName = isClosed ? 'pointer-events-none opacity-65' : ''
    const closeStatusDisabledReason = !isEventFinished
      ? `Закрыть можно только после завершения ${workItemTerms.genitive}`
      : closeState.hasObligations
        ? getCloseBlockedByObligationsMessage()
        : !canClose
          ? 'Закрыть можно только после всех поступлений и обязательных налогов'
          : ''

    const missingFields = useMemo(() => {
      const fields = []
      if (!clientId) fields.push('Клиент')
      if (status === 'canceled' && !normalizedCancelReason) fields.push('Причина отмены')
      if (requiresStartDate(status) && !eventDate) fields.push('Дата начала')
      if (showColleagueTransferControls && isTransferred && !colleagueId) {
        fields.push('Коллега')
      }
      return fields
    }, [
      clientId,
      eventDate,
      isTransferred,
      colleagueId,
      showColleagueTransferControls,
      status,
      normalizedCancelReason,
    ])
    const requiredMissing = missingFields.length > 0

    const dateRangeError = useMemo(() => {
      if (!eventDate || !dateEnd) return ''
      const startDate = new Date(eventDate)
      const endDate = new Date(dateEnd)
      if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()))
        return ''
      return startDate.getTime() > endDate.getTime()
        ? 'Дата начала не может быть позже даты завершения'
        : ''
    }, [eventDate, dateEnd])

    // UX-13: счётчики незаполненных/ошибочных полей по вкладкам формы
    const tabErrorCounts = useMemo(() => {
      const generalCount =
        (requiresStartDate(status) && !eventDate ? 1 : 0) +
        (showColleagueTransferControls && isTransferred && !colleagueId
          ? 1
          : 0) +
        (dateRangeError ? 1 : 0)
      const clientCount = clientId ? 0 : 1
      return { general: generalCount, client: clientCount }
    }, [
      clientId,
      colleagueId,
      dateRangeError,
      eventDate,
      status,
      isTransferred,
      showColleagueTransferControls,
    ])

    const defaultDurationMinutes = useMemo(() => {
      const minutes = Number(
        siteSettings?.custom?.defaultEventDurationMinutes ?? 60
      )
      return Number.isFinite(minutes) && minutes > 0 ? minutes : 60
    }, [siteSettings?.custom?.defaultEventDurationMinutes])
    const tariffAccess = useMemo(
      () => getUserTariffAccess(loggedUser, tariffs),
      [loggedUser, tariffs]
    )
    const canUseDocuments = Boolean(tariffAccess?.allowDocuments)
    const canUseProposals = canUseProposalBuilder(tariffAccess)
    const [agreedProposal, setAgreedProposal] = useState(
      event?.agreedProposal || null
    )
    const handleProposalApplied = useCallback(
      ({
        contractSum: appliedContractSum,
        servicesIds: appliedServicesIds,
        agreedProposal: appliedProposal,
      }) => {
        setContractSum(appliedContractSum)
        setServicesIds(appliedServicesIds)
        setAgreedProposal(appliedProposal)
      },
      []
    )

    const getTransactionsForEvent = useCallback(
      (targetEventId) => transactionsForEvent(transactions, targetEventId),
      [transactions]
    )

    const shouldSuggestClosingAfterSave = useCallback(
      (savedEvent) => {
        if (!savedEvent?._id) return false
        if (checkedAfterPayment.current === savedEvent._id) return false
        const savedEventTransactions = getTransactionsForEvent(savedEvent._id)
        return getEventCloseSuggestionState(
          {
            status: savedEvent?.status,
            contractSum: savedEvent?.contractSum,
            isByContract: savedEvent?.isByContract,
            eventDate: savedEvent?.eventDate,
            dateEnd: savedEvent?.dateEnd,
          },
          savedEventTransactions
        ).shouldSuggestClosing
      },
      [getTransactionsForEvent]
    )

    const getPersistedEventForCloseSuggestion = useCallback(() => {
      if (!sourceEventId) return null
      return (
        (events ?? []).find(
          (item) => String(item?._id) === String(sourceEventId)
        ) ??
        event ??
        null
      )
    }, [event, events, sourceEventId])

    const shouldSuggestClosingOnDismiss = useCallback(() => {
      const persistedEvent = getPersistedEventForCloseSuggestion()
      if (!persistedEvent?._id) return false
      if (checkedAfterPayment.current === persistedEvent._id) return false

      return shouldSuggestEventClosingOnDismiss(
        persistedEvent,
        getTransactionsForEvent(persistedEvent._id),
        new Date(),
        { clone }
      )
    }, [getPersistedEventForCloseSuggestion, getTransactionsForEvent])

    const buildEventSaveContext = useCallback(() => {
      const normalizedContractSum =
        typeof contractSum === 'number' && !Number.isNaN(contractSum)
          ? contractSum
          : 0
      // При сохранении сервер повторно проверяет принадлежность storageKey.
      const normalizedDocuments = normalizeEventDocuments(documents, {
        trustStorageKey: true,
      })
      const normalizedOtherContacts = normalizeOtherContacts(otherContacts)
        .map((item) => ({
          clientId: item.clientId ?? null,
          comment: item.comment?.trim() ?? '',
        }))
        .filter((item) => item.clientId)
      const normalizedAdditionalEvents = normalizeAdditionalEvents(
        additionalEvents
      )
        .map((item) => {
          const kind = item.kind === 'event' ? 'event' : 'task'
          const done = kind === 'task' && Boolean(item.done)
          return {
            _id: item._id,
            kind,
            googleSyncMode: item.googleSyncMode,
            googleDurationMinutes: item.googleDurationMinutes,
            title: item.title?.trim() ?? '',
            description: item.description?.trim() ?? '',
            date: item.date ?? null,
            done,
            doneAt: done ? (item.doneAt ?? new Date().toISOString()) : null,
            googleCalendarEventId: item.googleCalendarEventId?.trim() ?? '',
          }
        })
        .filter((item) => item.title || item.description || item.date)
      const effectiveIsTransferred = showColleagueTransferControls
        ? isTransferred
        : Boolean(initialEventValues.isTransferred)
      const effectiveColleagueId = showColleagueTransferControls
        ? isTransferred
          ? colleagueId
          : null
        : (initialEventValues.colleagueId ?? null)

      const payload = {
        _id: sourceEventId ?? null,
        clientId,
        status,
        cancelReason: status === 'canceled' ? normalizedCancelReason : '',
        requestCreatedAt: requestCreatedAt ?? new Date().toISOString(),
        additionalEvents: normalizedAdditionalEvents,
        isTransferred: effectiveIsTransferred,
        colleagueId: effectiveIsTransferred ? effectiveColleagueId : null,
        eventDate,
        dateEnd,
        address: normalizeAddressValue(address),
        contractSum: normalizedContractSum,
        waitDeposit: hasDepositTransaction ? false : Boolean(waitDeposit),
        depositDueAt:
          hasDepositTransaction || !waitDeposit ? null : depositDueAt,
        depositExpectedAmount:
          hasDepositTransaction || !waitDeposit
            ? null
            : (depositExpectedAmount ?? null),
        isByContract,
        description: description?.trim() ?? '',
        ...(!sourceEventId || storedNote !== undefined || noteDraft !== undefined
          ? { importantNote: importantNote.trim() }
          : {}),
        eventType: eventType?.trim() ?? '',
        financeComment: financeComment?.trim() ?? '',
        calendarImportChecked,
        servicesIds,
        ...(!sourceEventId || storedContacts !== undefined || contactsDraft !== undefined
          ? { otherContacts: normalizedOtherContacts }
          : {}),
        ...(event?.importedFromFile && !clone ? { fileImportChecked } : {}),
      }

      if (canUseDocuments) {
        payload.documents = normalizedDocuments
      }

      return {
        payload,
        isCreatingDraftRequest:
          !payload?._id && !clone && payload.status === 'draft',
        hasAdditionalEvents: (payload?.additionalEvents?.length ?? 0) > 0,
      }
    }, [
      additionalEvents,
      address,
      calendarImportChecked,
      canUseDocuments,
      fileImportChecked,
      event?.importedFromFile,
      clientId,
      colleagueId,
      contractSum,
      dateEnd,
      depositDueAt,
      depositExpectedAmount,
      description,
      importantNote,
      noteDraft,
      storedNote,
      documents,
      eventDate,
      eventType,
      financeComment,
      hasDepositTransaction,
      initialEventValues,
      isByContract,
      isTransferred,
      otherContacts,
      contactsDraft,
      storedContacts,
      requestCreatedAt,
      servicesIds,
      showColleagueTransferControls,
      sourceEventId,
      status,
      waitDeposit,
      normalizedCancelReason,
    ])

    const currentSavePayloadKey = useMemo(
      () => JSON.stringify(buildEventSaveContext().payload),
      [buildEventSaveContext]
    )
    if (options.aiPlan && !aiPreviewBaseline.current)
      aiPreviewBaseline.current = JSON.parse(currentSavePayloadKey)
    const [lastSavedPayloadKey, setLastSavedPayloadKey] = useState(null)
    const lastSavedDates = useRef(null)

    useEffect(() => {
      if (lastSavedPayloadKey !== null) return
      if (!sourceEventId) return
      setLastSavedPayloadKey(currentSavePayloadKey)
    }, [currentSavePayloadKey, lastSavedPayloadKey, sourceEventId])

    const saveEvent = useCallback(
      async (statusOverride = null) => {
        const { payload, isCreatingDraftRequest, hasAdditionalEvents } =
          buildEventSaveContext()
        const savePayload = statusOverride
          ? {
              ...payload,
              status: statusOverride,
              cancelReason: statusOverride === 'canceled' ? payload.cancelReason : '',
            }
          : payload
        let savedEvent
        if (options.aiPlan) {
          setAiSaveStarted(true)
          setAiSaveError('')
          savedEvent = await saveAiEventReview({
            plan: options.aiPlan, state: aiSaveState.current,
          onProgress: setAiCompleted,
            baseline: aiPreviewBaseline.current, current: savePayload, setEvent,
            request: apiJson,
            refresh: () => Promise.all(['event', 'events', 'client', 'clients', 'clientRelations', 'transactions', 'statistics', 'histories'].map(
              (key) => queryClient.invalidateQueries({ queryKey: [key] })
            )),
          })
        } else savedEvent = await setEvent(savePayload, clone)
        const nextEventId = savedEvent?._id ?? payload?._id ?? null
        if (!nextEventId) {
          throw new Error(`Не удалось создать ${workItemTerms.accusative}`)
        }
        setAiHighlightedFields(new Set())
        if (nextEventId) {
          setPersistedEventId(nextEventId)
        }
        lastSavedDates.current = {
          eventDate: savePayload.eventDate,
          dateEnd: savePayload.dateEnd,
        }
        setLastSavedPayloadKey(
          JSON.stringify(
            savePayload?._id || !nextEventId
              ? savePayload
              : { ...savePayload, _id: nextEventId }
          )
        )
        if (statusOverride) setStatus(statusOverride)
        if (typeof options?.onSaved === 'function') {
          await options.onSaved(savedEvent)
        }

        if (
          savedEvent?._id &&
          savePayload.cancelReason &&
          !cancelReasons.includes(savePayload.cancelReason)
        ) {
          await postData('/api/site', {
            custom: {
              ...(siteSettings?.custom ?? {}),
              cancelReasons: [...cancelReasons, savePayload.cancelReason],
            },
          }, (data) => setSiteSettings(data), null, false, null)
        }

        return {
          savedEvent,
          payload: savePayload,
          isCreatingDraftRequest: statusOverride
            ? false
            : isCreatingDraftRequest,
          hasAdditionalEvents,
        }
      },
      [buildEventSaveContext, setEvent, workItemTerms.accusative, queryClient, cancelReasons, siteSettings?.custom, setSiteSettings]
    )

    const openAdditionalEventModal = useCallback(
      (index = null, options = {}) => {
        const sourceItem = options?.sourceItem
          ? { ...options.sourceItem }
          : index !== null
            ? additionalEvents[index]
            : {
                kind: 'task',
                title: '',
                description: '',
                date: new Date().toISOString(),
                done: false,
                googleCalendarEventId: '',
              }
        openEventAdditionalEventEditorModal({
          modalsFunc,
          index,
          sourceItem,
          title: options?.title,
          confirmButtonName: options?.confirmButtonName ?? 'Сохранить',
          declineButtonName: options?.declineButtonName ?? 'Отмена',
          introText: options?.introText,
          onConfirm: async (nextItem) => {
            if (typeof options?.onConfirm === 'function') {
              await options.onConfirm(nextItem)
              return
            }
            if (index !== null) {
              const previous = additionalEvents[index]
              const updated = { ...previous, ...nextItem }
              if (aiAdditionalEventSources.has(previous) &&
                  additionalEventReviewKey(previous) === additionalEventReviewKey(updated)) {
                setAiAdditionalEventSources(current => new Set([...current, updated]))
              }
              setAdditionalEvents((prev) =>
                prev.map((item, idx) =>
                  idx === index ? updated : item
                )
              )
              return
            }
            setAdditionalEvents((prev) => [...prev, nextItem])
          },
        })
      },
      [additionalEvents, modalsFunc, aiAdditionalEventSources]
    )

    const openCloseSuggestionModal = useCallback(
      (targetEventId) => {
        if (!targetEventId) return false

        modalsFunc.add({
          title: `Закрыть ${workItemTerms.accusative}?`,
          text: `Работа завершена, оплата получена полностью. Закрыть ${workItemTerms.accusative}?`,
          confirmButtonName: `Закрыть ${workItemTerms.accusative}`,
          confirmButtonPendingName: `Закрываем ${workItemTerms.accusative}...`,
          declineButtonName: 'Оставить открытым',
          showDecline: true,
          waitForConfirm: true,
          onConfirm: async () => {
            await setEvent({ _id: targetEventId, status: 'closed' }, false)
            closeModalRef.current()
          },
          onDecline: () => {
            closeModalRef.current()
          },
        })

        return true
      },
      [
        modalsFunc,
        setEvent,
        workItemTerms.accusative,
      ]
    )

    const handleSaveSuccess = useCallback(
      async ({
        savedEvent,
        payload,
        isCreatingDraftRequest,
        hasAdditionalEvents,
      }) => {
        const isDraftFollowUpPromptNeeded =
          isCreatingDraftRequest && !hasAdditionalEvents && savedEvent?._id

        if (isDraftFollowUpPromptNeeded) {
          const suggestedDate = getSuggestedDecisionAdditionalEventDate(
            savedEvent?.eventDate ?? payload?.eventDate
          )
          const suggestedLabel = new Date(suggestedDate).toLocaleString(
            'ru-RU',
            {
              day: '2-digit',
              month: '2-digit',
              year: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            }
          )
          openAdditionalEventModal(null, {
            title: 'Добавить задачу',
            introText: `Рекомендуется добавить напоминание "Что решили клиенты" на ${suggestedLabel}. Вы можете изменить детали ниже.`,
            sourceItem: {
              kind: 'task',
              title: 'Что решили клиенты',
              description: '',
              date: suggestedDate,
              done: false,
              googleCalendarEventId: '',
            },
            confirmButtonName: 'Добавить',
            declineButtonName: 'Позже',
            onConfirm: async (nextItem) => {
              const currentEvent = (events ?? []).find(
                (item) => String(item?._id) === String(savedEvent._id)
              )
              const currentAdditionalEvents = Array.isArray(
                currentEvent?.additionalEvents
              )
                ? currentEvent.additionalEvents
                : Array.isArray(savedEvent?.additionalEvents)
                  ? savedEvent.additionalEvents
                  : []

              await setEvent(
                {
                  _id: savedEvent._id,
                  additionalEvents: [...currentAdditionalEvents, nextItem],
                },
                false,
                true
              )
            },
          })
          closeModalRef.current()
          return
        }

        if (shouldSuggestClosingAfterSave(savedEvent)) {
          openCloseSuggestionModal(savedEvent._id)
          return
        }

        if (
          !isCreatingDraftRequest ||
          hasAdditionalEvents ||
          !savedEvent?._id
        ) {
          closeModalRef.current()
        }
      },
      [
        events,
        openCloseSuggestionModal,
        openAdditionalEventModal,
        setEvent,
        shouldSuggestClosingAfterSave,
      ]
    )

    const validateEventForm = useCallback(
      (targetStatus = status) => {
        setValidationAttempt((value) => value + 1)
        clearErrorsRef.current()
        let hasError = false

        if (targetStatus === 'canceled' && !normalizedCancelReason) {
          addErrorRef.current({ cancelReason: 'Укажите причину отмены' })
          hasError = true
        }

        if (!clientId) {
          addErrorRef.current({ clientId: 'Выберите клиента' })
          hasError = true
        }
        if (requiresStartDate(targetStatus) && !eventDate) {
          addErrorRef.current({
            eventDate: `Укажите дату ${workItemTerms.genitive}`,
          })
          hasError = true
        }
        if (showColleagueTransferControls && isTransferred && !colleagueId) {
          addErrorRef.current({ colleagueId: 'Выберите коллегу' })
          hasError = true
        }
        if (dateRangeError) {
          addErrorRef.current({ dateEnd: dateRangeError })
          hasError = true
        }

        return !hasError
      },
      [
        status,
        clientId,
        colleagueId,
        dateRangeError,
        eventDate,
        isTransferred,
        showColleagueTransferControls,
        workItemTerms.genitive,
        normalizedCancelReason,
      ]
    )

    const addMinutesToDate = (value, minutes) => {
      if (!value) return null
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return null
      date.setMinutes(date.getMinutes() + minutes)
      return date.toISOString()
    }

    const shiftEndByStartChange = (
      prevStartValue,
      nextStartValue,
      endValue
    ) => {
      if (!prevStartValue || !nextStartValue || !endValue) return null
      const prevStart = new Date(prevStartValue)
      const nextStart = new Date(nextStartValue)
      const prevEnd = new Date(endValue)
      if (
        Number.isNaN(prevStart.getTime()) ||
        Number.isNaN(nextStart.getTime()) ||
        Number.isNaN(prevEnd.getTime())
      ) {
        return null
      }

      const durationMs = prevEnd.getTime() - prevStart.getTime()
      if (durationMs <= 0) {
        return new Date(
          nextStart.getTime() + defaultDurationMinutes * 60 * 1000
        ).toISOString()
      }

      return new Date(nextStart.getTime() + durationMs).toISOString()
    }

    useEffect(() => {
      if (dateEndTouched) return
      if (!eventDate) return
      if (!dateEnd) {
        setDateEnd(addMinutesToDate(eventDate, defaultDurationMinutes))
      }
    }, [dateEnd, dateEndTouched, defaultDurationMinutes, eventDate])

    const buildRange = useCallback(
      (startValue, endValue) => {
        if (!startValue) return null
        const start = new Date(startValue)
        if (Number.isNaN(start.getTime())) return null
        let end = endValue ? new Date(endValue) : null
        if (!end || Number.isNaN(end.getTime()) || end <= start) {
          end = new Date(start.getTime() + defaultDurationMinutes * 60 * 1000)
        }
        return { start, end }
      },
      [defaultDurationMinutes]
    )

    const getConflictsCount = useCallback(() => {
      const targetRange = buildRange(eventDate, dateEnd)
      if (!targetRange) return 0
      let count = 0

      ;(events ?? []).forEach((item) => {
        if (!item) return
        if (eventId && String(item._id) === String(eventId)) return
        if (item.status === 'canceled') return
        const range = buildRange(item.eventDate, item.dateEnd)
        if (!range) return
        const overlaps =
          targetRange.start < range.end && range.start < targetRange.end
        if (overlaps) count += 1
      })

      return count
    }, [buildRange, dateEnd, eventDate, events])
    const onClickConfirm = () => {
      const proceedSave = async () => {
        try {
          const saveResult = await saveEvent()
          await handleSaveSuccess(saveResult)
        } catch (error) {
          if (!options.aiPlan) throw error
          setAiSaveError(error.message || 'Не удалось сохранить изменения')
        }
      }

      if (validateEventForm()) {
        const conflictsCount = getConflictsCount()
        const shouldShowConflictWarning = shouldShowEventConflictWarning({
          eventId,
          initialEventDate: initialEventValues.eventDate,
          initialDateEnd: initialEventValues.dateEnd,
          eventDate,
          dateEnd,
          conflictsCount,
        })
        const previousDates =
          lastSavedDates.current ??
          (sourceEventId ? (options.originalEventDates ?? initialEventValues) : null)
        const today = dayjs()
        const pastStart =
          !aiSaveStarted && getChangedPastDate(eventDate, previousDates?.eventDate, today)
        // The form can fill in a default end time when opening older records.
        const checkEndDate =
          dateEndTouched ||
          (!previousDates && initialEventValues.dateEnd) ||
          options.aiPlan?.eventPatch?.dateEnd
        const pastEnd =
          !aiSaveStarted && !pastStart && checkEndDate &&
          getChangedPastDate(dateEnd, previousDates?.dateEnd, today)
        const pastDateMessage = pastStart
          ? `Дата начала ${pastStart} уже прошла.`
          : pastEnd && `Дата окончания ${pastEnd} уже прошла.`

        if (pastDateMessage || shouldShowConflictWarning) {
          const conflictMessage = `В выбранном периоде есть ${workItemTerms.plural} (${conflictsCount}).`
          modalsFunc.add({
            title: pastDateMessage ? 'Дата уже прошла' : 'Пересечение по времени',
            text: pastDateMessage ? (
              <div className="space-y-2">
                <Notice tone="warning" role="status">
                  {pastDateMessage} Проверьте день, месяц и год.
                </Notice>
                {shouldShowConflictWarning && <p>{conflictMessage}</p>}
              </div>
            ) : `Внимание! ${conflictMessage} Все равно сохранить?`,
            confirmButtonName: 'Всё равно сохранить',
            declineButtonName: 'Вернуться',
            declineButtonBgClassName: 'secondary',
            onConfirm: proceedSave,
          })
          return
        }
        return proceedSave()
      }
    }

    const onClickConfirmRef = useRef(onClickConfirm)
    onClickConfirmRef.current = onClickConfirm

    const handleDismissRequest = useCallback(() => {
      if (shouldSuggestClosingOnDismiss()) {
        const persistedEvent = getPersistedEventForCloseSuggestion()
        if (openCloseSuggestionModal(persistedEvent?._id)) return
      }

      closeModalRef.current()
    }, [
      getPersistedEventForCloseSuggestion,
      openCloseSuggestionModal,
      shouldSuggestClosingOnDismiss,
    ])

    const handleDismissRequestRef = useRef(handleDismissRequest)
    handleDismissRequestRef.current = handleDismissRequest

    useEffect(() => {
      setOnShowOnCloseConfirmDialog(isFormChanged)
      setDisableConfirm(status === 'canceled' && !normalizedCancelReason)
      setOnConfirmFunc(
        isFormChanged || useCompactForm || presetClientId
          ? () => onClickConfirmRef.current()
          : null
      )
      setOnDeclineFunc(
        isFormChanged ? () => handleDismissRequestRef.current() : null
      )
      if (setOnCloseButtonFunc) {
        setOnCloseButtonFunc(
          isFormChanged ? null : () => handleDismissRequestRef.current()
        )
      }
    }, [
      isFormChanged,
      useCompactForm,
      presetClientId,
      setDisableConfirm,
      setOnConfirmFunc,
      setOnCloseButtonFunc,
      setOnDeclineFunc,
      setOnShowOnCloseConfirmDialog,
      status,
      normalizedCancelReason,
    ])

    useEffect(() => {
      if (!setComponentInFooter) return
      if (
        (useCompactForm && !validationAttempt) ||
        (!requiredMissing && !dateRangeError)
      ) {
        setComponentInFooter(null)
        return
      }
      setComponentInFooter(
        <div className="flex flex-col gap-1 text-sm text-(--cabinet-danger)">
          {requiredMissing && (
            <div>Заполните поля: {missingFields.join(', ')}</div>
          )}
          {dateRangeError && <div>{dateRangeError}</div>}
        </div>
      )
    }, [
      dateRangeError,
      missingFields,
      requiredMissing,
      setComponentInFooter,
      useCompactForm,
      validationAttempt,
    ])

    const selectedClient = useMemo(() => {
      if (!clientId) return null
      const clientFromList = clients.find(
        (client) => String(client._id) === String(clientId)
      )
      if (clientFromList) return options.aiPlan?.clientPatch?._id === String(clientId)
        ? { ...clientFromList, ...options.aiPlan.clientPatch }
        : clientFromList
      return String(options?.initialClient?._id) === String(clientId)
        ? options.initialClient
        : null
    }, [clientId, clients])
    const hasDoneAdditionalEvents = useMemo(
      () => (additionalEvents ?? []).some((item) => isAdditionalEventDone(item)),
      [additionalEvents]
    )
    const filteredAdditionalEvents = useMemo(
      () =>
        (additionalEvents ?? [])
          .map((item, index) => ({ item, index }))
          .filter(({ item }) =>
            showDoneAdditionalEvents ? true : !isAdditionalEventDone(item)
          ),
      [additionalEvents, showDoneAdditionalEvents]
    )
    const documentTemplates = useMemo(
      () => normalizeDocumentTemplatesFromSettings(siteSettings?.custom ?? {}),
      [siteSettings?.custom]
    )
    const eventTypeOptions = useMemo(() => {
      const rawEventTypes = Array.isArray(siteSettings?.custom?.eventTypes)
        ? siteSettings.custom.eventTypes
        : []
      const eventTypesSet = new Set(
        rawEventTypes
          .map((item) => (typeof item === 'string' ? item.trim() : ''))
          .filter(Boolean)
      )
      if (eventType && typeof eventType === 'string')
        eventTypesSet.add(eventType.trim())
      return Array.from(eventTypesSet).sort((a, b) => a.localeCompare(b, 'ru'))
    }, [eventType, siteSettings?.custom?.eventTypes])

    const townOptions = useMemo(() => {
      const townsSet = new Set(
        (siteSettings?.towns ?? [])
          .map((town) => (typeof town === 'string' ? town.trim() : ''))
          .filter(Boolean)
      )
      if (address?.town && typeof address.town === 'string')
        townsSet.add(address.town.trim())

      return Array.from(townsSet).sort((a, b) => a.localeCompare(b, 'ru'))
    }, [address?.town, siteSettings?.towns])

    const handleCreateTown = async (town) => {
      const normalizedTown = typeof town === 'string' ? town.trim() : ''
      if (!normalizedTown) return
      const nextTowns = Array.from(
        new Set([...(siteSettings?.towns ?? []), normalizedTown])
      )
      await postData(
        '/api/site',
        { towns: nextTowns },
        (data) => setSiteSettings(data),
        null,
        false,
        loggedUser?._id
      )
    }

    const saveEventType = async (normalizedEventType) => {
      const currentEventTypes = Array.isArray(siteSettings?.custom?.eventTypes)
        ? siteSettings.custom.eventTypes
        : []
      const nextEventTypes = Array.from(
        new Set([...currentEventTypes, normalizedEventType])
      )
      await postData(
        '/api/site',
        {
          custom: {
            ...(siteSettings?.custom ?? {}),
            eventTypes: nextEventTypes,
          },
        },
        (data) => setSiteSettings(data),
        () => { throw new Error('Не удалось сохранить тип. Попробуйте ещё раз.') },
        false,
        loggedUser?._id
      )
      clearAiFields('eventType')
      removeError('eventType')
      setEventType(normalizedEventType)
    }
    const handleCreateEventType = () =>
      modalsFunc.add(listItemNameFunc({
        title: `Новый тип ${workItemTerms.genitive}`,
        maxLength: 200,
        onSave: saveEventType,
      }))

    const [financeError, setFinanceError] = useState('')
    const [financeLoading, setFinanceLoading] = useState(false)

    const handleDeleteTransaction = async (id) => {
      const payment = transactions.find((item) => item._id === id)
      if (!payment) return
      modalsFunc.confirm({
        title: 'Удаление транзакции',
        text: transactionDeletePrompt(payment),
        onConfirm: async () => {
          setFinanceError('')
          setFinanceLoading(true)
          try {
            await deleteTransactionMutation.mutateAsync(payment)
            checkedAfterPayment.current = null
            snackbar.success('Транзакция удалена')
          } catch (error) {
            setFinanceError(error?.payload?.error || 'Не удалось удалить транзакцию')
          }
          setFinanceLoading(false)
        },
      })
    }

    const changeClient = (id) => {
      clearAiFields('clientId')
      setClientId(id)
      if (id) removeError('clientId')
    }

    const openServiceCreateModal = () => {
      modalsFunc.add(
        serviceFunc(null, true, (createdService) => {
          if (!createdService?._id) return
          clearAiFields('servicesIds')
          setServicesIds((prev) =>
            prev.includes(createdService._id)
              ? prev
              : [...prev, createdService._id]
          )
          removeError('servicesIds')
        })
      )
    }

    const openServiceEditModal = (serviceId) => {
      if (!serviceId) return
      modalsFunc.add(serviceFunc(serviceId))
    }

    const selectedColleague = useMemo(
      () =>
        colleagueId && colleagues.length
          ? colleagues.find((colleague) => colleague._id === colleagueId)
          : null,
      [colleagueId, colleagues]
    )

    const handleOtherContactChange = (index, patch) => {
      setContactsDraft((prev) =>
        (prev ?? initialContacts).map((item, idx) =>
          idx === index ? { ...item, ...patch } : item
        )
      )
    }

    const handleOtherContactRemove = (index) => {
      setContactsDraft((prev) =>
        (prev ?? initialContacts).filter((_, idx) => idx !== index)
      )
    }

    const handleOtherContactAdd = (contact) => {
      setContactsDraft((prev) => [...(prev ?? initialContacts), contact])
    }

    const handleAdditionalEventRemove = (index) => {
      setAdditionalEvents((prev) => prev.filter((_, idx) => idx !== index))
    }

    const handleAdditionalEventAdd = () => {
      openAdditionalEventModal(null)
    }

    const handleAdditionalEventEdit = (index) => {
      openAdditionalEventModal(index)
    }

    const handleAdditionalEventToggleDone = (index) => {
      setAdditionalEvents((prev) =>
        prev.map((item, idx) =>
          idx === index && !isAdditionalEventEvent(item)
            ? {
                ...item,
                done: !item?.done,
                doneAt: !item?.done ? new Date().toISOString() : null,
              }
            : item
        )
      )
    }

    const performTransactionAction = async (
      transactionAction,
      transactionId,
      onSaved,
      initialTransaction
    ) => {
      try {
        setFinanceError('')

        let targetEventId = transactionAction.eventId ?? sourceEventId
        let targetContractSum = contractSum

        if (transactionAction.type === 'autosave') {
          setFinanceLoading(true)
          const { savedEvent } = await saveEvent(
            transactionAction.promoteDraft ? 'active' : null
          )
          targetEventId = savedEvent?._id ?? targetEventId
          targetContractSum = savedEvent?.contractSum ?? targetContractSum
        }

        if (!targetEventId) {
          setFinanceError(`Сначала сохраните ${workItemTerms.accusative}`)
          return
        }

        const afterPayment = {
          onPaymentSaved: (payment) => {
            onSaved?.(payment)
            // Сохраняем отказ от закрытия и при последующем выходе из карточки.
            checkedAfterPayment.current = payment?.allocations?.some(
              (part) => part.eventId === targetEventId
            ) ? targetEventId : null
          },
          onCurrentClosed: () => closeModalRef.current(),
        }
        if (transactionId)
          modalsFunc.transaction?.edit(targetEventId, transactionId, {
            ...afterPayment,
            contractSum: targetContractSum,
            initialTransaction: initialTransaction ?? transactions.find((item) => item._id === transactionId),
          })
        else {
          const initialValues =
            waitDeposit && !hasDepositTransaction
              ? {
                  type: 'income',
                  category: 'deposit',
                  amount: depositExpectedAmount ?? '',
                }
              : undefined
          modalsFunc.transaction?.add(targetEventId, {
            ...afterPayment,
            contractSum: targetContractSum,
            initialValues,
          })
        }
      } catch (error) {
        setFinanceError(
          error?.message ||
            `Не удалось сохранить ${workItemTerms.accusative} перед добавлением транзакции`
        )
      } finally {
        setFinanceLoading(false)
      }
    }

    const openTransactionModal = (transactionId, onSaved, initialTransaction) => {
      const requiresAutosaveForTransactions =
        !sourceEventId || lastSavedPayloadKey !== currentSavePayloadKey
      const transactionAction = getEventTransactionAction({
        clone,
        status,
        sourceEventId,
        isFormChanged: requiresAutosaveForTransactions,
      })

      if (transactionAction.type === 'blocked') {
        setFinanceError(transactionAction.error)
        return
      }

      const confirmTransactionAction = () => {
        if (
          transactionAction.type === 'autosave' &&
          !validateEventForm(transactionAction.promoteDraft ? 'active' : status)
        ) {
          setFinanceError(
            `Заполните обязательные поля ${workItemTerms.genitive} перед добавлением транзакции`
          )
          return
        }
        return performTransactionAction(transactionAction, transactionId, onSaved, initialTransaction)
      }

      if (transactionAction.promoteDraft) {
        modalsFunc.add({
          title: 'Добавить транзакцию к заявке?',
          text: `Чтобы добавить транзакцию, статус ${workItemTerms.genitive} будет изменён на «Подтверждено» перед открытием формы.${sourceEventId ? '' : ' Карточка будет сохранена.'} Продолжить?`,
          confirmButtonName: 'Подтвердить и добавить',
          closeButtonName: 'Отмена',
          waitForConfirm: true,
          onConfirm: confirmTransactionAction,
        })
        return
      }

      if (transactionAction.type === 'autosave' && !validateEventForm()) {
        setFinanceError(
          `Заполните обязательные поля ${workItemTerms.genitive} перед добавлением транзакции`
        )
        return
      }

      if (transactionAction.type === 'autosave' && !sourceEventId) {
        modalsFunc.add({
          title: `Создать ${workItemTerms.accusative} для транзакции?`,
          text: `Чтобы привязать транзакцию, будет создана карточка ${workItemTerms.genitive}. После закрытия транзакции вы вернётесь к её редактированию.`,
          confirmButtonName: 'Создать и продолжить',
          closeButtonName: 'Отмена',
          waitForConfirm: true,
          onConfirm: confirmTransactionAction,
        })
        return
      }

      confirmTransactionAction()
    }

    const openServicesSelection = () =>
      modalsFunc.add(
        selectEventServicesFunc(servicesIds, (ids) => {
          clearAiFields('servicesIds')
          setServicesIds(ids)
          removeError('servicesIds')
        })
      )

    const clearDates = () => {
      clearAiFields('eventDate', 'dateEnd')
      setEventDate(null)
      setDateEnd(null)
      removeError('eventDate')
      removeError('dateEnd')
    }

    const fields = {
      hints: (
        <>
          {!clientId && options.initialClientDraft ? (
            <Notice tone="info" className="mb-3">
              <p>ИИ предложил нового клиента. Проверьте данные перед сохранением или выберите существующего клиента.</p>
              <AppButton variant="secondary" size="sm" onClick={() => modalsFunc.client.add((newClient) => {
                setClientId(newClient._id)
                removeError('clientId')
              }, { initialClientDraft: options.initialClientDraft })}>Проверить нового клиента</AppButton>
            </Notice>
          ) : null}
          {hasAiHighlightedFields ? (
            <p className="ai-filled-hint mb-3 text-sm text-[var(--cabinet-muted)]">
              Проверьте поля с меткой «ИИ». После правки метка исчезнет.
            </p>
          ) : null}
          {(options.aiWarnings?.length || !calendarImportChecked ||
            (event?.importedFromFile && !fileImportChecked)) &&
          aiWarnings.length > 0 ? (
            <Notice tone="warning" className="ai-draft-warning mb-3">
              <div className="font-medium">
                ИИ не смог определить всё однозначно:
              </div>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {aiWarnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </Notice>
          ) : null}
        </>
      ),
      status: (
        <>
          <div className="event-status-picker">
            <EventStatusPicker
              status={status}
              onChange={setStatus}
              label={useCompactForm ? '' : `Статус ${workItemTerms.genitive}`}
              activeDescription={workItemTerms.mode === 'events' ? 'Мероприятие подтверждено' : 'Заказ подтверждён'}
              help={fieldHelp['event.status']}
              disabledValues={canSetClosedStatus || isClosed ? [] : ['closed']}
              disabledReasons={{ closed: closeStatusDisabledReason }}
            />
            {status === 'canceled' ? (
              <Input
                label="Причина отмены"
                value={cancelReason}
                onChange={setCancelReason}
                dataList={{ name: 'event-editor-cancel-reasons', list: cancelReasons }}
                required
                fullWidth
                noMargin
                error={errors.cancelReason}
              />
            ) : null}
            {status === 'canceled' && !eventDate && !dateEnd ? (
              <MutedText className="mt-1 text-sm">
                После сохранения ищите заявку в разделе «Прошедшие» по фильтру «Отменённые».
              </MutedText>
            ) : null}
            {status !== 'closed' &&
            !canSetClosedStatus &&
            (!useCompactForm || sourceEventId) ? (
              <Notice tone="warning" className="mt-2 text-xs">
                {closeStatusDisabledReason}
              </Notice>
            ) : null}
            {isClosed ? (
              <Notice tone="error" className="mt-2 text-xs">
                Чтобы изменить поля {workItemTerms.genitive}, сначала смените статус «Закрыто».
              </Notice>
            ) : null}
          </div>
        </>
      ),
      services: (
        <>
          <AiFieldHighlight labelled active={isAiFieldHighlighted('servicesIds')}>
            {servicesStatus || (useCompactForm ? (
              servicesIds.length ? (
                <AddIconButton
                  title="Выбрать услуги"
                  size="sm"
                  onClick={openServicesSelection}
                />
              ) : (
                <ActionIconButton
                  variant="success"
                  size="sm"
                  className="px-3 text-sm"
                  onClick={openServicesSelection}
                >
                  Выбрать услуги
                </ActionIconButton>
              )
            ) : (
              <ServiceMultiSelect
                help={fieldHelp['event.services']}
                services={services}
                value={servicesIds}
                onChange={(value) => {
                  clearAiFields('servicesIds')
                  setServicesIds(value)
                }}
                onCreate={openServiceCreateModal}
                onEdit={openServiceEditModal}
                error={errors.servicesIds}
                onClearError={() => removeError('servicesIds')}
              />
            ))}
          </AiFieldHighlight>
        </>
      ),
      eventType: (
        <>
          <AiFieldHighlight labelled active={isAiFieldHighlighted('eventType')}>
            <div className="mt-4">
              <ComboBox
                label={`Тип ${workItemTerms.genitive}`}
                help={fieldHelp['event.type']}
                items={eventTypeOptions}
                value={eventType}
                onChange={(value) => {
                  clearAiFields('eventType')
                  removeError('eventType')
                  setEventType(value ?? '')
                }}
                placeholder={`Выберите тип ${workItemTerms.genitive}`}
                fullWidth
                noMargin
                className="min-w-38 flex-1"
                error={errors.eventType}
                postfix={
                  <SelectActions label={`Тип ${workItemTerms.genitive}`}>
                    <IconActionButton
                      icon={faPencilAlt}
                      variant="warning"
                      size="sm"
                      title={`Редактировать типы ${workItemTerms.pluralGenitive}`}
                      onClick={() => modalsFunc.settings.eventTypes()}
                    />
                    <AddIconButton
                      onClick={handleCreateEventType}
                      title={`Добавить тип ${workItemTerms.genitive}`}
                      size="sm"
                    />
                  </SelectActions>
                }
              />
            </div>
          </AiFieldHighlight>
        </>
      ),
      dates: (
        <>
          <div className={useCompactForm ? 'compact-order-dates' : 'flex flex-wrap items-center gap-x-1'}>
            <AiFieldHighlight labelled active={isAiFieldHighlighted('eventDate')}>
              <DateTimePicker
                value={eventDate}
                onChange={(value) => {
                  clearAiFields('eventDate', 'dateEnd')
                  removeError(errors.dateEnd ? 'dateEnd' : 'eventDate')
                  const nextStart = value ?? null
                  setDateEnd(
                    (prevEnd) =>
                      shiftEndByStartChange(eventDate, nextStart, prevEnd) ??
                      prevEnd
                  )
                  setEventDate(nextStart)
                }}
                label={useCompactForm ? 'Начало' : 'Дата начала'}
                required={useCompactForm && requiresStartDate(status)}
                fullWidth={useCompactForm}
                noMargin={useCompactForm}
                help={useCompactForm ? undefined : fieldHelp['event.dates']}
                error={errors.eventDate}
              />
            </AiFieldHighlight>
            <AiFieldHighlight labelled active={isAiFieldHighlighted('dateEnd')}>
              <DateTimePicker
                value={dateEnd}
                onChange={(value) => {
                  clearAiFields('dateEnd')
                  removeError('dateEnd')
                  setDateEndTouched(true)
                  setDateEnd(value ?? null)
                }}
                label={useCompactForm ? 'Окончание' : 'Дата окончания'}
                fullWidth={useCompactForm}
                noMargin={useCompactForm}
                help={useCompactForm ? undefined : fieldHelp['event.dates']}
              />
            </AiFieldHighlight>
          </div>
        </>
      ),
      address: (
        <>
          <AiFieldHighlight labelled={!useCompactForm} active={isAiFieldHighlighted('address')}>
            <AddressPoolPicker
              address={address}
              onChange={(value) => {
                clearAiFields('address')
                setAddress(value)
              }}
              label={useCompactForm ? '' : 'Локация'}
              required={false}
              errors={errors}
              townOptions={townOptions}
              onCreateTown={handleCreateTown}
            />
          </AiFieldHighlight>
        </>
      ),
      importantNote: (
        <ImportantNoteEditor
          value={importantNote}
          onChange={setNoteDraft}
          locked={isClosed}
        />
      ),
      description: (
        <>
          <AiFieldHighlight labelled active={isAiFieldHighlighted('description')}>
            <Textarea
              label="Комментарий"
              ariaLabel="Комментарий"
              help={fieldHelp['event.description']}
              onChange={(value) => {
                clearAiFields('description')
                setDescription(value)
              }}
              value={description}
              rows={3}
            />
          </AiFieldHighlight>
        </>
      ),
      other: (
        <>
          {showColleagueTransferControls && (
            <>
              <IconCheckBox
                checked={isTransferred}
                onClick={() => {
                  setIsTransferred((prev) => !prev)
                  removeError('colleagueId')
                }}
                label="Передано коллеге"
                help={fieldHelp['event.transfer']}
                interactive
              />
              {isTransferred && (
                <ColleaguePicker
                  selectedColleague={selectedColleague}
                  selectedColleagueId={colleagueId}
                  onChange={(id) => {
                    setColleagueId(id)
                    if (id) removeError('colleagueId')
                  }}
                  disabled={isClosed}
                  required={isTransferred}
                  error={errors.colleagueId}
                />
              )}
            </>
          )}
          {event?.importedFromFile && !clone ? (
            <div className="space-y-2">
              <IconCheckBox
                checked={fileImportChecked}
                onClick={() => setFileImportChecked((value) => !value)}
                label="Импорт из файла проверен"
                help={fieldHelp['event.importChecked']}
                interactive
              />
              <details className="text-sm">
                <summary className="cursor-pointer">
                  Источник: {event.fileImportName || 'файл'}
                </summary>
                <pre className="mt-2 text-xs break-words whitespace-pre-wrap">
                  {event.fileImportSource}
                </pre>
              </details>
            </div>
          ) : (
            !calendarImportChecked && (
              <IconCheckBox
                checked={calendarImportChecked}
                help={fieldHelp['event.importChecked']}
                onClick={() => setCalendarImportChecked(true)}
                label={
                  importedFromCalendar
                    ? 'Импорт из календаря проверен'
                    : `Проверка ${workItemTerms.genitive} завершена`
                }
                interactive
              />
            )
          )}
          <DateTimePicker
            value={requestCreatedAt}
            onChange={(value) => setRequestCreatedAt(value ?? null)}
            label="Дата заявки"
            help={fieldHelp['event.requestDate']}
          />
        </>
      ),
      client: (
        <AiFieldHighlight labelled active={isAiFieldHighlighted('clientId')}>
          <ClientPicker
            compactOrder={useCompactForm}
            selectedClient={selectedClient}
            selectedClientId={clientId}
            onChange={changeClient}
            placeholder={useCompactForm ? 'Имя или телефон' : 'Не выбрано'}
            showPhone={!useCompactForm}
            help={fieldHelp['event.client']}
            disabled={isClosed}
            required
            error={errors.clientId}
          />
          {errors.clientId ? (
            <p role="alert" className="text-danger text-sm">{errors.clientId}</p>
          ) : null}
        </AiFieldHighlight>
      ),
      contacts: (
        <>
          <OtherContactsPicker
            compactOrder={useCompactForm}
            clientId={clientId}
            contacts={otherContacts}
            clients={clients}
            onChangeContact={handleOtherContactChange}
            disabled={isClosed || Boolean(eventId && !event && !eventFromQuery)}
            onRemoveContact={handleOtherContactRemove}
            onAddContact={handleOtherContactAdd}
          />
        </>
      ),
      reminders: (
        <>
          <LabeledContainer
            label={useCompactForm ? undefined : 'Задачи и события'}
            labelSuffix={isAiFieldHighlighted('additionalEvents') ? <AiBadge title="Предложено ИИ" /> : null}
            help={fieldHelp['event.tasks']}
          >
            <div className="flex w-full flex-col gap-2">
              <div className="flex w-full justify-end">
                <AddIconButton
                  onClick={() => handleAdditionalEventAdd()}
                  title="Добавить задачу/событие"
                  label="Добавить задачу/событие"
                  size="sm"
                  className="px-3"
                />
              </div>
              {hasDoneAdditionalEvents ? (
                <IconCheckBox
                  checked={showDoneAdditionalEvents}
                  onClick={() => setShowDoneAdditionalEvents((prev) => !prev)}
                  label="Показывать выполненные"
                  interactive
                  noMargin
                />
              ) : null}

              {additionalEvents.length ===
              0 ? null : filteredAdditionalEvents.length === 0 ? (
                <div className="text-sm text-gray-500">
                  Нет событий для выбранного фильтра
                </div>
              ) : (
                <div className="grid w-full grid-cols-1 gap-2">
                  {filteredAdditionalEvents.map(({ item, index }) => {
                    const isEvent = isAdditionalEventEvent(item)
                    const done = !isEvent && Boolean(item?.done)
                    return (
                    <div
                      key={`additional-event-${index}`}
                      data-ai-filled={isAiFieldHighlighted('additionalEvents') && aiAdditionalEventSources.has(item) ? 'true' : undefined}
                      className={`w-full rounded-xl border p-2 ${
                        done
                          ? 'border-[var(--cabinet-divider)] bg-[var(--cabinet-success-soft)]'
                          : 'border-[var(--cabinet-divider)] bg-[var(--cabinet-paper)]'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        {!isEvent && (
                          <button
                            type="button"
                            onClick={() => handleAdditionalEventToggleDone(index)}
                            title={
                              done
                                ? 'Отметить как не выполнено'
                                : 'Отметить как выполнено'
                            }
                            aria-label={
                              done
                                ? 'Отметить как не выполнено'
                                : 'Отметить как выполнено'
                            }
                            aria-pressed={done}
                            className={`inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border transition ${
                              done
                                ? 'border-[var(--cabinet-success)] text-[var(--cabinet-success)]'
                                : 'border-[var(--cabinet-divider)] text-[var(--cabinet-muted)] hover:text-[var(--cabinet-success)]'
                            }`}
                          >
                            <FontAwesomeIcon icon={faCircleCheck} />
                          </button>
                        )}
                        <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div
                              className={`text-sm font-semibold [overflow-wrap:anywhere] ${
                                done
                                  ? 'text-[var(--cabinet-success)]'
                                  : 'text-[var(--cabinet-ink)]'
                              }`}
                            >
                              <span>{isEvent ? 'Событие' : 'Задача'} · </span>
                              {done ? '✓ ' : ''}
                              {item?.title || (isEvent ? `Событие #${index + 1}` : `Задача #${index + 1}`)}
                              {isAiFieldHighlighted('additionalEvents') && aiAdditionalEventSources.has(item) ? <AiBadge title="Предложено ИИ" /> : null}
                            </div>
                            <div className="text-xs text-gray-600">
                              {item?.date
                                ? new Date(item.date).toLocaleString('ru-RU', {
                                    day: '2-digit',
                                    month: '2-digit',
                                    year: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })
                                : 'Дата не указана'}
                            </div>
                            {item?.description ? (
                              <div className="text-xs text-gray-700">
                                {item.description}
                              </div>
                            ) : null}
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                            <IconActionButton
                              icon={faPencilAlt}
                              onClick={() => handleAdditionalEventEdit(index)}
                              title={isEvent ? 'Редактировать событие' : 'Редактировать задачу'}
                              variant="warning"
                              size="xs"
                              className="min-h-8 min-w-8"
                            />
                            <IconActionButton
                              icon={faTrashAlt}
                              onClick={() => handleAdditionalEventRemove(index)}
                              title={isEvent ? 'Удалить событие' : 'Удалить задачу'}
                              variant="danger"
                              size="xs"
                              className="min-h-8 min-w-8"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                    )
                  })}
                </div>
              )}
            </div>
          </LabeledContainer>
        </>
      ),
      finance: (
        <>
          <AiFieldHighlight labelled active={isAiFieldHighlighted('contractSum')}>
            <Input
              label="Договорная сумма"
              help={fieldHelp['event.contractSum']}
              type="number"
              value={contractSum}
              onChange={(value) => {
                clearAiFields('contractSum')
                setContractSum(value)
              }}
              min={0}
              step={1000}
              postfix="₽"
              fullWidth
              className="min-w-0 max-w-80"
              noMargin
            />
          </AiFieldHighlight>
          {!hasDepositTransaction ? (
            <div className="mt-3 flex flex-col gap-2">
              <AiFieldHighlight inline active={isAiFieldHighlighted('waitDeposit')}>
                <IconCheckBox
                  checked={waitDeposit}
                  onClick={() => {
                    clearAiFields('waitDeposit', 'depositExpectedAmount')
                    setWaitDeposit((prev) => {
                      const next = !prev
                      if (!next) {
                        setDepositDueAt(null)
                        setDepositExpectedAmount(null)
                      } else if (!depositDueAt) {
                        setDepositDueAt(
                          new Date(
                            Date.now() + 24 * 60 * 60 * 1000
                          ).toISOString()
                        )
                      }
                      return next
                    })
                  }}
                  label="Ждем задаток"
                  help={fieldHelp['event.waitDeposit']}
                  interactive
                  noMargin
                />
              </AiFieldHighlight>
              {waitDeposit ? (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-3">
                  <AiFieldHighlight
                    labelled
                    active={isAiFieldHighlighted('depositExpectedAmount')}
                    className="w-full min-w-0 max-w-80"
                  >
                    <Input
                      label="Сумма задатка"
                      help={fieldHelp['event.depositAmount']}
                      type="number"
                      value={depositExpectedAmount}
                      onChange={(value) => {
                        clearAiFields('depositExpectedAmount')
                        setDepositExpectedAmount(value)
                      }}
                      min={0}
                      step={1000}
                      postfix="₽"
                      noMargin
                      fullWidth
                    />
                  </AiFieldHighlight>
                  <AiFieldHighlight
                    labelled
                    active={isAiFieldHighlighted('depositDueAt')}
                  >
                    <DateTimePicker
                      value={depositDueAt}
                      onChange={(value) => {
                        clearAiFields('depositDueAt')
                        setDepositDueAt(value ?? null)
                      }}
                      label="Дата ожидания задатка"
                      help={fieldHelp['event.depositDueAt']}
                      noMargin
                    />
                  </AiFieldHighlight>
                </div>
              ) : null}
            </div>
          ) : null}
          <AiFieldHighlight labelled active={isAiFieldHighlighted('financeComment')}>
            <Textarea
              label="Комментарий по финансам"
              help={fieldHelp['event.financeComment']}
              value={financeComment}
              onChange={(value) => {
                clearAiFields('financeComment')
                setFinanceComment(value)
              }}
              rows={2}
              wrapperClassName="mt-2"
              noMargin
            />
          </AiFieldHighlight>
          <AiFieldHighlight
            inline
            active={isAiFieldHighlighted('isByContract')}
            className="mt-3"
          >
            <IconCheckBox
              checked={isByContract}
              onClick={() => {
                clearAiFields('isByContract')
                setIsByContract((prev) => !prev)
              }}
              label="По договору"
              help={fieldHelp['event.byContract']}
              interactive
              noMargin
            />
          </AiFieldHighlight>
        </>
      ),
      documents: (
        <>
          {canUseDocuments ? (
            <div className="mt-3">
              <LabeledContainer
                label={useCompactForm ? undefined : 'Файлы и документы'}
                help={fieldHelp['documents.event']}
                noMargin
              >
                <DocumentsEditor
                  showHeading={false}
                  proposalsEnabled={canUseProposals}
                  documents={documents}
                  onChange={setDocuments}
                  entityType="events"
                  entityId={sourceEventId}
                  entityLabel={workItemTerms.accusative}
                  documentTemplates={documentTemplates}
                  payments={eventTransactions}
                  onOpenPayment={sourceEventId && !isClosed && !clone ? openTransactionModal : undefined}
                  hasAgreedProposal={Boolean(agreedProposal)}
                  noMargin
                />
              </LabeledContainer>
            </div>
          ) : (
            <Notice tone="warning" className="mt-2 text-sm">
              Файлы и документы недоступны на текущем тарифе.
            </Notice>
          )}
        </>
      ),
      proposals: (
        <>
          {canUseProposals ? (
            <div className="mt-3">
              <LabeledContainer
                label={useCompactForm ? undefined : <span>Коммерческие предложения <span className="text-xs font-normal"><EventProposalsSummary eventId={persistedEventId} /></span></span>}
                help={fieldHelp['proposal.section']}
                noMargin
              >
                {persistedEventId ? (
                  <EventProposalsSection
                    eventId={persistedEventId}
                    onApplied={handleProposalApplied}
                  />
                ) : (
                  <Notice tone="info" className="rounded-md">
                    Сохраните {workItemTerms.accusative} и снова откройте форму,
                    чтобы создать коммерческое предложение.
                  </Notice>
                )}
              </LabeledContainer>
            </div>
          ) : null}
        </>
      ),
      transactions: (
        <>
          {closeState.hasObligations ? (
            <Notice tone="warning" role="alert" className="rounded-md">
              {getCloseBlockedByObligationsMessage()}
            </Notice>
          ) : null}
          <LabeledContainer
            label="Транзакции"
            noMargin
            className="mt-3"
            contentClassName="flex flex-col gap-2"
          >
            {financeError ? (
              <Notice tone="error" role="alert" className="rounded-md">
                {financeError}
              </Notice>
            ) : null}

            {eventTransactions.length === 0 ? null : (
              <div className="divide-y divide-(--cabinet-divider) rounded-xl bg-(--cabinet-paper)">
                  <div className="px-3 py-2 text-sm font-semibold text-(--cabinet-ink)">
                    Поступления
                  </div>
                  {incomeTransactions.length === 0 ? (
                    <div className="px-3 pb-3 text-sm text-gray-500">
                      Поступлений нет
                    </div>
                  ) : (
                    incomeTransactions.map((transaction) => (
                      <div
                        key={transaction._id}
                        className="laptop:flex-row laptop:items-center laptop:justify-between flex flex-col gap-2 px-3 py-3"
                      >
                        <div className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-1 text-sm break-words">
                          <span className="font-semibold text-(--cabinet-ink)">
                            {formatMoney(transaction.amount)}
                            {transaction.allocatedFromAmount != null && (
                              <> из платежа на {formatMoney(transaction.allocatedFromAmount)}</>
                            )}
                          </span>
                          <span className="text-(--cabinet-success)">
                            {TRANSACTION_TYPES.find(
                              (item) => item.value === transaction.type
                            )?.name ?? transaction.type}
                          </span>
                          {transaction.category && (
                            <span className="text-(--cabinet-muted)">
                              {
                                TRANSACTION_CATEGORIES.find(
                                  (item) => item.value === normalizeTransactionCategory(transaction.category)
                                )?.name
                              }
                            </span>
                          )}
                          {transaction.paymentMethod ===
                          OBLIGATION_PAYMENT_METHOD ? (
                            <span className="rounded-full bg-(--cabinet-selected) px-2 py-0.5 text-xs font-medium text-(--cabinet-accent)">
                              Обязательство
                            </span>
                          ) : null}
                          <span className="text-(--cabinet-muted)">
                            {getTransactionDateLabel(transaction.paymentMethod)}
                            {': '}
                            {transaction.date
                              ? new Date(transaction.date).toLocaleString(
                                  'ru-RU',
                                  {
                                    day: '2-digit',
                                    month: '2-digit',
                                    year: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  }
                                )
                              : ''}
                          </span>
                          {transaction.comment && (
                            <span className="text-gray-700">
                              {transaction.comment}
                            </span>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <IconActionButton
                            icon={faPencilAlt}
                            onClick={() =>
                              openTransactionModal(transaction._id)
                            }
                            disabled={financeLoading}
                            title="Редактировать транзакцию"
                            variant="warning"
                            size="sm"
                          />
                          <IconActionButton
                            icon={faTrashAlt}
                            onClick={() =>
                              handleDeleteTransaction(transaction._id)
                            }
                            disabled={financeLoading}
                            title="Удалить транзакцию"
                            variant="danger"
                            size="sm"
                          />
                        </div>
                      </div>
                    ))
                  )}
                  <div className="px-3 py-2 text-sm font-semibold text-(--cabinet-ink)">
                    Расходы
                  </div>
                  {expenseTransactions.length === 0 ? (
                    <div className="px-3 pb-3 text-sm text-gray-500">
                      Расходов нет
                    </div>
                  ) : (
                    expenseTransactions.map((transaction) => (
                      <div
                        key={transaction._id}
                        className="laptop:flex-row laptop:items-center laptop:justify-between flex flex-col gap-2 px-3 py-3"
                      >
                        <div className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-1 text-sm break-words">
                          <span className="font-semibold text-(--cabinet-ink)">
                            {formatMoney(transaction.amount)}
                          </span>
                          <span className="text-(--cabinet-danger)">
                            {TRANSACTION_TYPES.find(
                              (item) => item.value === transaction.type
                            )?.name ?? transaction.type}
                          </span>
                          {transaction.category && (
                            <span className="text-(--cabinet-muted)">
                              {
                                TRANSACTION_CATEGORIES.find(
                                  (item) => item.value === normalizeTransactionCategory(transaction.category)
                                )?.name
                              }
                            </span>
                          )}
                          {transaction.paymentMethod ===
                          OBLIGATION_PAYMENT_METHOD ? (
                            <span className="rounded-full bg-(--cabinet-selected) px-2 py-0.5 text-xs font-medium text-(--cabinet-accent)">
                              Обязательство
                            </span>
                          ) : null}
                          <span className="text-(--cabinet-muted)">
                            {getTransactionDateLabel(transaction.paymentMethod)}
                            {': '}
                            {transaction.date
                              ? new Date(transaction.date).toLocaleString(
                                  'ru-RU',
                                  {
                                    day: '2-digit',
                                    month: '2-digit',
                                    year: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  }
                                )
                              : ''}
                          </span>
                          {transaction.comment && (
                            <span className="text-gray-700">
                              {transaction.comment}
                            </span>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <IconActionButton
                            icon={faPencilAlt}
                            onClick={() =>
                              openTransactionModal(transaction._id)
                            }
                            disabled={financeLoading}
                            title="Редактировать транзакцию"
                            variant="warning"
                            size="sm"
                          />
                          <IconActionButton
                            icon={faTrashAlt}
                            onClick={() =>
                              handleDeleteTransaction(transaction._id)
                            }
                            disabled={financeLoading}
                            title="Удалить транзакцию"
                            variant="danger"
                            size="sm"
                          />
                        </div>
                      </div>
                    ))
                  )}
              </div>
            )}
            <div className="flex w-full justify-end">
              <AddIconButton
                onClick={() => openTransactionModal()}
                disabled={clone || financeLoading}
                title="Добавить транзакцию"
                label="Добавить транзакцию"
                size="sm"
                className="px-3 disabled:cursor-not-allowed disabled:opacity-60"
              />
            </div>
          </LabeledContainer>
        </>
      ),
      google: (
        <>
          {googleCalendarResponseText ? (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm">
                Ответ Google Calendar
              </summary>
              <pre className="max-h-72 overflow-auto text-xs break-words whitespace-pre-wrap">
                {googleCalendarResponseText}
              </pre>
            </details>
          ) : null}
        </>
      ),
    }
    if (useCompactForm)
      return (
        <fieldset disabled={aiSaveStarted} className="m-0 min-w-0 border-0 p-0">
          <AiEventPlanSummary plan={options.aiPlan} error={aiSaveError} started={aiSaveStarted} completed={aiCompleted} />
          <CompactEventForm
            fields={fields}
            errors={errors}
            validationAttempt={validationAttempt}
            initialTab={initialTab}
            openDatesInitially={Boolean(options.focusDates)}
            isClosed={isClosed}
            isDraft={isDraft}
            isNew={!sourceEventId}
            selectedClient={selectedClient}
            services={services}
            servicesIds={servicesIds}
            onRemoveService={(id) => {
              clearAiFields('servicesIds')
              setServicesIds((ids) => ids.filter((value) => value !== id))
            }}
            eventType={eventType}
            eventDate={eventDate}
            dateEnd={dateEnd}
            address={address}
            contractSum={contractSum}
            paidAmount={sourceEventId ? paymentTotals.paid : 0}
            expenseAmount={sourceEventId ? paymentTotals.expense : 0}
            waitDeposit={waitDeposit}
            depositExpectedAmount={depositExpectedAmount}
            additionalEvents={additionalEvents}
            otherContacts={otherContacts}
            showColleagueTransferControls={showColleagueTransferControls}
            isTransferred={isTransferred}
            colleague={selectedColleague}
            documentsEnabled={canUseDocuments}
            proposalsEnabled={canUseProposals}
            proposalsSummary={<EventProposalsSummary eventId={persistedEventId} />}
            documents={documents}
            aiHighlightedFields={visibleAiFields}
            statusLabel={
              EVENT_STATUSES.find((item) => item.value === status)?.name ||
              status
            }
            status={status}
            onClearDates={clearDates}
          />
        </fieldset>
      )
    return (
      <fieldset disabled={aiSaveStarted} className="m-0 min-w-0 border-0 p-0">
        <AiEventPlanSummary plan={options.aiPlan} error={aiSaveError} started={aiSaveStarted} completed={aiCompleted} />
        <TabContext
          value={initialTab}
          variant="fullWidth"
          scrollButtons={false}
          allowScrollButtonsMobile={false}
        >
          <TabPanel tabName="Общие" tabBadge={tabErrorCounts.general}>
            <FormWrapper>
              {fields.hints}
              {fields.status}
              <fieldset disabled={isClosed} className={`min-w-0 ${formLockedClassName}`}>
                {fields.services}
                {fields.eventType}
                {fields.dates}
                {status === 'canceled' && (eventDate || dateEnd) ? (
                  <AppButton variant="secondary" size="sm" onClick={clearDates}>Убрать даты</AppButton>
                ) : null}
                {fields.address}
                {fields.importantNote}
                {fields.description}
                {fields.other}
                <ErrorsList errors={errors} />
              </fieldset>
            </FormWrapper>
          </TabPanel>

          <TabPanel
            tabName="Клиент и Контакты"
            tabBadge={tabErrorCounts.client}
          >
            <FormWrapper>
              <fieldset disabled={isClosed} className={`min-w-0 ${formLockedClassName}`}>
                {fields.client}
                {fields.contacts}
                {fields.reminders}
              </fieldset>
            </FormWrapper>
          </TabPanel>

          <TabPanel tabName="Финансы и Документы">
            <fieldset disabled={isClosed} className={`flex min-w-0 flex-col gap-2 ${formLockedClassName}`}>
              {fields.finance}
              {fields.documents}
              {fields.proposals}
              {fields.transactions}
            </fieldset>
          </TabPanel>
          {googleCalendarResponseText ? (
            <TabPanel tabName="Ответ Google Calendar">
              <div className="flex items-center justify-between gap-3">
                <div className="text-sm font-semibold text-gray-800">
                  Ответ Google Calendar
                </div>
                <button
                  type="button"
                  className="h-9 cursor-pointer rounded-lg border border-gray-300 px-3 text-xs font-semibold text-gray-700 hover:bg-(--cabinet-selected)"
                  onClick={() => {
                    if (!navigator?.clipboard) return
                    navigator.clipboard.writeText(googleCalendarResponseText)
                  }}
                >
                  Скопировать
                </button>
              </div>
              <pre className="max-h-72 w-full overflow-auto rounded border border-gray-200 bg-gray-50 p-3 text-xs whitespace-pre-wrap text-gray-800">
                {googleCalendarResponseText}
              </pre>
            </TabPanel>
          ) : null}
        </TabContext>
      </fieldset>
    )
  }

  const LoadedEventModal = (props) => {
    const query = useEventQuery(eventId)
    if (eventId && query.isPending)
      return <LoadingSpinner text="Загружаем данные…" />
    if (eventId && !query.data)
      return (
        <Notice tone="error">
          <p>Не удалось загрузить данные для редактирования.</p>
          <AppButton variant="secondary" onClick={() => query.refetch()}>
            Повторить
          </AppButton>
        </Notice>
      )
    // Состояние полей создаётся только после получения сохранённой карточки.
    return <EventModal {...props} />
  }

  return {
    title: `${eventId && !clone ? 'Редактирование' : 'Создание'} рабочей карточки`,
    confirmButtonName: eventId && !clone ? 'Применить' : 'Создать',
    Children: LoadedEventModal,
  }
}

export default eventFunc
