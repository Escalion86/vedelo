import { useEffect, useState } from 'react'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import AppButton from '@components/AppButton'
import ClientPicker from '@components/ClientPicker'
import ComboBox from '@components/ComboBox'
import DateTimePicker from '@components/DateTimePicker'
import Input from '@components/Input'
import Textarea from '@components/Textarea'
import Notice from '@components/Notice'
import QuickActionButtons from '@components/QuickActionButtons'
import { useClientsQuery } from '@helpers/useClientsQuery'
import { personalError, usePersonalMutation } from '@helpers/usePersonalItems'
import { reminderOptions, reminderMode, resolveReminder } from '@helpers/personalItems.mjs'
import useSnackbar from '@helpers/useSnackbar'

const PersonalItemForm = ({
  item, kind, initialClient, closeModal, setOnConfirmFunc, setOnShowOnCloseConfirmDialog,
}) => {
  const modals = useAtomValue(modalsFuncAtom)
  const { data: clients = [] } = useClientsQuery()
  const { mutateAsync } = usePersonalMutation()
  const snackbar = useSnackbar()
  const [requestId] = useState(() => crypto.randomUUID?.() ??
    Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'))
  const [localZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
  const [initial] = useState(() => ({
    title: item?.title ?? '',
    description: item?.description ?? '',
    clientId: item?.clientId ?? initialClient?._id ?? null,
    startAt: item?.startAt ?? null,
    endAt: item?.endAt ?? null,
    mode: reminderMode(item),
    custom: item?.remindAt ?? null,
  }))
  const [form, setForm] = useState(initial)
  const [errors, setErrors] = useState({})
  const [error, setError] = useState('')
  const event = kind === 'event'
  const dirty = Object.keys(initial).some((key) => form[key] !== initial[key])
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
      const remindAt = resolveReminder(mode, startAt, custom)
      const invalid = {}
      if (!title.trim()) invalid.title = 'Введите название'
      if (event && !startAt) invalid.startAt = 'Укажите начало события'
      if (endAt && Date.parse(endAt) <= Date.parse(startAt)) {
        invalid.endAt = 'Окончание должно быть позже начала'
      }
      if (mode === 'custom' && !remindAt) invalid.remindAt = 'Укажите время напоминания'
      if (remindAt && remindAt !== item?.remindAt && Date.parse(remindAt) <= Date.now()) {
        invalid.remindAt = 'Выберите время напоминания в будущем'
      }
      setErrors(invalid)
      if (Object.keys(invalid).length) return

      try {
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
  }, [form, item, kind, event, requestId, localZone, mutateAsync, snackbar, closeModal, setOnConfirmFunc])

  const fieldError = (key) => errors[key] ? (
    <p className="text-danger text-sm" role="alert">{errors[key]}</p>
  ) : null

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="card-muted text-sm">Эта запись видна только вам.</p>
      {item?.timeZone && item.timeZone !== localZone ? (
        <p className="card-muted text-sm">Время показано в часовом поясе устройства ({localZone}).</p>
      ) : null}
      <Input label="Название" value={form.title} onChange={(title) => change({ title })}
        required maxLength={200} error={errors.title} fullWidth noMargin />
      {fieldError('title')}
      <QuickActionButtons buttonClassName="min-h-10 rounded" actions={
        ['Сегодня', 'Завтра', 'Послезавтра'].map((label, offset) => {
          const date = new Date()
          date.setDate(date.getDate() + offset)
          const current = form.startAt && new Date(form.startAt)
          if (current) date.setHours(current.getHours(), current.getMinutes(), 0, 0)
          else if (offset > 0) date.setHours(10, 0, 0, 0)
          else if (date.getHours() < 23) date.setHours(date.getHours() + 1, 0, 0, 0)
          else date.setMinutes(59, 0, 0)
          return {
            key: label, label,
            selected: current?.toDateString() === date.toDateString(),
            onClick: () => setStart(date.toISOString()),
          }
        })
      } />
      <DateTimePicker label={event ? 'Начало' : 'Срок'} value={form.startAt}
        required={event} error={errors.startAt} fullWidth noMargin onChange={setStart} />
      {fieldError('startAt')}
      {event ? (
        <DateTimePicker label="Окончание" value={form.endAt} error={errors.endAt}
          onChange={(endAt) => change({ endAt })} fullWidth noMargin />
      ) : null}
      {fieldError('endAt')}
      {(event ? form.endAt : form.startAt) ? (
        <AppButton variant="ghost" size="sm" className="min-h-10 self-start"
          onClick={() => change(event ? { endAt: null } : {
            startAt: null, mode: form.mode === 'custom' ? 'custom' : 'none',
          })}>
          {event ? 'Убрать окончание' : 'Убрать срок'}
        </AppButton>
      ) : null}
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
      <ClientPicker label="Клиент" compact fullWidth showSelectButton
        selectedClientId={form.clientId}
        selectedClient={clients.find((client) => client._id === form.clientId) ??
          (initialClient?._id === form.clientId ? initialClient : null)}
        onClear={() => change({ clientId: null })}
        onSelectClick={() => modals.client.select((clientId) => change({ clientId }))}
        onEditClick={() => modals.client.edit(form.clientId)}
        onViewClick={() => modals.client.view(form.clientId)} />
      <Textarea label="Описание" value={form.description} rows={3} maxLength={5000}
        onChange={(description) => change({ description })} noMargin />
      {error ? <Notice tone="error" role="alert">{error}</Notice> : null}
    </div>
  )
}

export default function openPersonalItem(modals, { item, kind = 'task', initialClient } = {}) {
  const type = item?.kind ?? kind
  modals.add({
    title: type === 'event' ? 'Событие' : 'Задача',
    Children: PersonalItemForm,
    childrenProps: { item, kind: type, initialClient },
    confirmButtonName: 'Сохранить',
    confirmButtonPendingName: 'Сохраняем…',
    declineButtonName: 'Отмена',
    declineButtonBgClassName: 'bg-transparent',
    onDecline: () => {},
  })
}
