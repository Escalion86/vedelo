import { useEffect, useMemo, useState } from 'react'
import AppButton from '@components/AppButton'
import ClientPicker from '@components/ClientPicker'
import ComboBox from '@components/ComboBox'
import DateTimePicker from '@components/DateTimePicker'
import Input from '@components/Input'
import Textarea from '@components/Textarea'
import Notice from '@components/Notice'
import { useClientsQuery } from '@helpers/useClientsQuery'
import { personalError, useAgendaEvents, usePersonalItems, usePersonalMutation } from '@helpers/usePersonalItems'
import { reminderOptions, reminderMode, resolveReminder } from '@helpers/personalItems.mjs'
import useSnackbar from '@helpers/useSnackbar'
import { useAtomValue } from 'jotai'
import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
import getPersonFullName from '@helpers/getPersonFullName'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { dayStart, dayKey, prettyDay, clock } from '@layouts/content/WorkAgendaData.mjs'
import s from './personalItemForm.module.css'

function suggestedTime(day) {
  const now = new Date()
  const date = new Date(day + 'T10:00')
  if (date < now && +dayStart(date) === +dayStart(now)) {
    if (now.getHours() < 23) date.setHours(now.getHours() + 1)
    else date.setHours(23, 59)
  }
  return date.toISOString()
}

function Shortcuts({ value, change, clearable }) {
  const now = new Date()
  const current = value && new Date(value)
  return <div className={s.shortcuts} role="group" aria-label="Быстрый выбор даты">
    {['Сегодня', 'Завтра', 'Через 2 дня'].map((label, offset) => {
      const day = dayStart(now, offset)
      if (current) day.setHours(current.getHours(), current.getMinutes())
      return <button key={label} type="button" aria-pressed={!!current && +dayStart(current) === +dayStart(day)}
        onClick={() => change(current ? day.toISOString() : suggestedTime(dayKey(day)))}>{label}</button>
    })}
    {clearable && <button type="button" aria-pressed={!value} onClick={() => change(null)}>Без срока</button>}
  </div>
}

function Collision({ start, end, exclude }) {
  const enabled = !!(start && end && Date.parse(end) > Date.parse(start))
  const events = useAgendaEvents(enabled)
  const personal = usePersonalItems(enabled)
  if (!enabled) return null
  const overlaps = (a, b) => Date.parse(a) < Date.parse(end) && Date.parse(b) > Date.parse(start) && Date.parse(b) > Date.parse(a)
  const other = events.data?.data?.find(row => row.status !== 'canceled' && overlaps(row.eventDate, row.dateEnd))
  const meeting = personal.data?.find(row => row._id !== exclude && !row.deletedAt && row.kind === 'event' &&
    row.status !== 'completed' && overlaps(row.startAt, row.endAt))
  if (!other && !meeting) return null
  const name = other ? other.eventType || 'другая запись' : meeting.title
  const from = other ? other.eventDate : meeting.startAt
  const until = other ? other.dateEnd : meeting.endAt
  return <Notice tone="warning" role="status">Пересечение с записью «{name}» · {prettyDay(from)}, {clock(from)}–{clock(until)}</Notice>
}

function MoveForm({ row, onMove, setOnConfirmFunc, setOnShowOnCloseConfirmDialog, closeModal }) {
  const [initial] = useState(() => row.date || suggestedTime(dayKey(new Date())))
  const [value, setValue] = useState(initial)
  const [error, setError] = useState('')
  const end = row.end && value && new Date(Date.parse(value) + Date.parse(row.end) - Date.parse(initial)).toISOString()
  useEffect(() => { setOnShowOnCloseConfirmDialog(value !== initial) }, [value, initial, setOnShowOnCloseConfirmDialog])
  useEffect(() => {
    setOnConfirmFunc(async () => {
      if (!Number.isFinite(Date.parse(value))) return setError('Укажите дату и время')
      setError('')
      try { await onMove(new Date(value)); closeModal() }
      catch (reason) { setError(reason.message || 'Не удалось перенести запись') }
    })
  }, [value, onMove, setOnConfirmFunc, closeModal])
  return <div className={s.form}>
    <div className={s.summary}><b>{row.title}</b><span>{row.name || (row.personal ? 'Личное' : row.event?.eventType)}
      {row.date && ' · ' + prettyDay(row.date) + ', ' + clock(row.date)}</span></div>
    <DateTimePicker label="Дата и время" value={value} required fullWidth noMargin onChange={setValue} />
    <Shortcuts value={value} change={setValue} />
    {end && <span className={s.help}>Окончание · {prettyDay(end)}, {clock(end)}</span>}
    {end && <Collision start={value} end={end} exclude={row.personal?._id} />}
    {error && <Notice tone="error" role="alert">{error}</Notice>}
  </div>
}

export function openAgendaMove(modals, row, onMove) {
  modals.add({
    title: row.date ? 'Перенести' : 'Назначить срок',
    Children: MoveForm, childrenProps: { row, onMove },
    confirmButtonName: 'Сохранить', confirmButtonPendingName: 'Сохраняем…',
    declineButtonName: 'Отмена', declineButtonBgClassName: 'bg-transparent', onDecline: () => {},
  })
}

const PersonalItemForm = ({
  item, kind, initialClient, initialStartAt, initialDraft, closeModal, setOnConfirmFunc, setOnShowOnCloseConfirmDialog,
}) => {
  const { data: clients = [] } = useClientsQuery()
  const actions = useAtomValue(itemsFuncAtom)
  const terms = useWorkItemTerminology()
  const linkable = !item && kind === 'task' && !initialClient
  const work = useAgendaEvents(linkable)
  const { mutateAsync } = usePersonalMutation()
  const snackbar = useSnackbar()
  const [requestId] = useState(() => crypto.randomUUID?.() ??
    Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'))
  const [localZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
  const source = item ?? initialDraft
  const [initial] = useState(() => ({
    title: source?.title ?? '',
    description: source?.description ?? '',
    clientId: item?.clientId ?? initialClient?._id ?? null,
    workId: 'personal',
    startAt: source ? source.startAt ?? null : initialStartAt || null,
    endAt: source ? source.endAt ?? null : kind === 'event' && initialStartAt
      ? new Date(Date.parse(initialStartAt) + 3600000).toISOString() : null,
    mode: reminderMode(source),
    custom: source?.remindAt ?? null,
  }))
  const [form, setForm] = useState(initial)
  const [errors, setErrors] = useState({})
  const [error, setError] = useState('')
  const event = kind === 'event'
  const linked = form.workId !== 'personal'
  const choices = useMemo(() => {
    if (!linkable) return []
    const names = new Map(clients.map(client => [client._id, getPersonFullName(client)]))
    return (work.data?.data ?? []).filter(entry => ['draft', 'active'].includes(entry.status)).map(entry => ({
      value: entry._id, name: [names.get(entry.clientId), entry.eventType || terms.labelCapitalized,
        entry.eventDate ? prettyDay(entry.eventDate) + ', ' + clock(entry.eventDate) : 'Без даты'].filter(Boolean).join(' · '),
    })).sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  }, [clients, work.data, linkable, terms.labelCapitalized])
  const dirty = Boolean(initialDraft) || Object.keys(initial).some((key) => form[key] !== initial[key])
  const change = (patch) => {
    setForm((value) => ({ ...value, ...patch }))
    setErrors({})
    setError('')
  }
  const setStart = (startAt) => {
    const shift = form.startAt && startAt && form.endAt
      ? Date.parse(startAt) - Date.parse(form.startAt) : null
    change({
      startAt,
      ...(shift !== null && { endAt: new Date(Date.parse(form.endAt) + shift).toISOString() }),
      ...(!startAt && form.mode !== 'custom' && { mode: 'none' }),
    })
  }

  useEffect(() => {
    setOnShowOnCloseConfirmDialog(dirty)
  }, [dirty, setOnShowOnCloseConfirmDialog])

  useEffect(() => {
    setOnConfirmFunc(async () => {
      const { title, description, startAt, endAt, clientId, mode, custom } = form
      const remindAt = linked ? null : resolveReminder(mode, startAt, custom)
      const invalid = {}
      if (!title.trim()) invalid.title = 'Введите название'
      if (event && !startAt) invalid.startAt = 'Укажите начало события'
      if (endAt && Date.parse(endAt) <= Date.parse(startAt)) {
        invalid.endAt = 'Окончание должно быть позже начала'
      }
      if (!linked && mode === 'custom' && !remindAt) invalid.remindAt = 'Укажите время напоминания'
      if (remindAt && remindAt !== item?.remindAt && Date.parse(remindAt) <= Date.now()) {
        invalid.remindAt = 'Выберите время напоминания в будущем'
      }
      setErrors(invalid)
      if (Object.keys(invalid).length) return

      try {
        if (linked) {
          const entry = work.data?.data?.find(row => row._id === form.workId)
          if (work.isError || !entry || !['active', 'draft'].includes(entry.status)) {
            setError('Связанная запись недоступна. Выберите другую.')
            return
          }
          const additionalEvents = [...(entry.additionalEvents || []), {
            title: title.trim(), description: description.trim(), date: startAt, done: false,
          }]
          const updated = await actions?.event?.set({ _id: entry._id, additionalEvents }, false, true)
          if (!updated?._id) {
            setError('Не удалось сохранить задачу. Обновите список и проверьте данные.')
            return
          }
          snackbar.success('Задача сохранена')
          closeModal()
          return
        }
        const saved = await mutateAsync({
          item,
          fields: {
            ...(!item && { requestId }),
            kind, title: title.trim(), description: description.trim(), clientId,
            startAt, endAt, remindAt,
            timeZone: startAt === item?.startAt && remindAt === item?.remindAt
              ? item?.timeZone || localZone : localZone,
          },
        })
        if (saved.deletedAt) {
          setError('Запись уже удалена. Чтобы создать новую, откройте форму заново.')
          return
        }
        snackbar.success(event ? 'Событие сохранено' : 'Задача сохранена')
        closeModal()
      } catch (reason) {
        setError(!item && reason.status === 409 && !reason.payload?.data?.deletedAt
          ? 'Первая версия уже сохранена. Откройте её в разделе «Задачи и события» и внесите изменения.'
          : personalError(reason))
      }
    })
  }, [form, item, kind, event, linked, work.data, work.isError, actions, requestId, localZone, mutateAsync, snackbar, closeModal, setOnConfirmFunc])

  const fieldError = (key) => errors[key] ? (
    <p className="text-danger text-sm" role="alert">{errors[key]}</p>
  ) : null

  return (
    <div className={s.form}>
      {item?.timeZone && item.timeZone !== localZone ? (
        <p className="card-muted text-sm">Время показано в часовом поясе устройства ({localZone}).</p>
      ) : null}
      <Input label={event ? 'Название события' : 'Что сделать'} value={form.title}
        placeholder={event ? 'Например, встреча в студии' : 'Например, отправить смету'} onChange={(title) => change({ title })}
        required maxLength={200} error={errors.title} fullWidth noMargin />
      {fieldError('title')}
      <DateTimePicker label={event ? 'Начало' : 'Дата и время'} value={form.startAt}
        required={event} error={errors.startAt} fullWidth noMargin onChange={setStart} />
      {fieldError('startAt')}
      <Shortcuts value={form.startAt} change={setStart} clearable={!event} />
      {event ? (
        <DateTimePicker label="Окончание" value={form.endAt} error={errors.endAt}
          onChange={(endAt) => change({ endAt })} fullWidth noMargin />
      ) : null}
      {fieldError('endAt')}
      {event && form.endAt && <>
        <AppButton variant="ghost" size="sm" className="min-h-10 self-start" onClick={() => change({ endAt: null })}>
          Убрать окончание
        </AppButton>
        <Collision start={form.startAt} end={form.endAt} exclude={item?._id} />
      </>}
      {linkable && <ComboBox label={'Связь с ' + terms.instrumental} fullWidth noMargin
        items={[{ value: 'personal', name: 'Личное' }, ...choices]} value={form.workId}
        disabled={!!form.clientId || form.mode !== 'none'} onChange={workId => change({ workId })} />}
      {linkable && work.isError && <Notice tone="error" role="alert">Не удалось загрузить {terms.pluralAccusative}.{' '}
        <AppButton size="sm" variant="secondary" onClick={() => work.refetch()}>Повторить</AppButton>
      </Notice>}
      <p className={s.help}>{linked ? 'Задача будет видна в карточке ' + terms.genitive + '. Контакты берутся из карточки.'
        : linkable && (form.clientId || form.mode !== 'none')
          ? 'Чтобы выбрать ' + terms.accusative + ', уберите личное напоминание и клиента.'
          : 'Эта запись видна только вам.'}</p>
      {!linked && <>
      <ComboBox label="Напоминание" fullWidth noMargin
        help="Для получения напоминаний включите уведомления на своём устройстве."
        items={reminderOptions.filter(({ value }) => form.startAt || ['none', 'custom'].includes(value))}
        value={form.mode} onChange={(mode) => change({ mode })} />
      {form.mode === 'custom' ? (
        <DateTimePicker label="Когда напомнить" value={form.custom}
          onChange={(custom) => change({ custom })} error={errors.remindAt}
          required fullWidth noMargin />
      ) : null}
      {fieldError('remindAt')}
      <ClientPicker label="Клиент"
        selectedClientId={form.clientId}
        selectedClient={clients.find((client) => client._id === form.clientId) ??
          (initialClient?._id === form.clientId ? initialClient : null)}
        onChange={(clientId) => change({ clientId })} />
      </>}
      <Textarea label="Описание" value={form.description} rows={3} maxLength={5000}
        onChange={(description) => change({ description })} noMargin />
      {error ? <Notice tone="error" role="alert">{error}</Notice> : null}
    </div>
  )
}

export default function openPersonalItem(modals, { item, kind = 'task', initialClient, initialStartAt, initialDate, initialDraft } = {}) {
  const type = item?.kind ?? kind
  const start = Number.isFinite(Date.parse(initialStartAt)) ? new Date(initialStartAt).toISOString()
    : initialDate ? suggestedTime(initialDate) : null
  modals.add({
    title: item ? type === 'event' ? 'Изменить событие' : 'Изменить задачу'
      : type === 'event' ? 'Новое событие' : 'Новая задача',
    Children: PersonalItemForm,
    childrenProps: { item, kind: type, initialClient, initialStartAt: start, initialDraft },
    confirmButtonName: 'Сохранить',
    confirmButtonPendingName: 'Сохраняем…',
    declineButtonName: 'Отмена',
    declineButtonBgClassName: 'bg-transparent',
    onDecline: () => {},
  })
}
