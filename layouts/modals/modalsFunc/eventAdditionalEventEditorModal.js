import fieldHelp from '@helpers/fieldHelp.json'
import formatDateTime from '@helpers/formatDateTime'
import { getEventTitle } from '@helpers/upcomingEventsOverview'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { useEffect, useState } from 'react'
import { useAtomValue } from 'jotai'
import { useQuery } from '@tanstack/react-query'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import { isGoogleTasksDeveloper } from '@helpers/googleTasksBeta.mjs'
import { getAdditionalEventEnd } from '@helpers/additionalEvents'
import GoogleAdditionalSyncFields from '@components/GoogleAdditionalSyncFields'
import DateTimePicker from '@components/DateTimePicker'
import QuickActionButtons from '@components/QuickActionButtons'
import ComboBox from '@components/ComboBox'
import Input from '@components/Input'
import Textarea from '@components/Textarea'
import IconCheckBox from '@components/IconCheckBox'
import Notice from '@components/Notice'
import styles from './AdditionalEvent.module.css'

function ParentSummary({ event, clientName }) {
  const terms = useWorkItemTerminology()
  const label = event.status === 'draft' ? 'Заявка' : terms.labelCapitalized
  const date = formatDateTime(event.eventDate) || 'Без даты'
  return (
    <div role="group" aria-label="Связанная запись"
      className="min-w-0 rounded-lg bg-(--cabinet-paper) px-3 py-2 text-sm text-(--cabinet-ink) [overflow-wrap:anywhere]">
      <div className="font-semibold">{label} · {getEventTitle(event, event.number ? `№ ${event.number}` : 'Без названия')}</div>
      <div className="text-xs text-(--cabinet-muted)">{[date, clientName].filter(Boolean).join(' · ')}</div>
    </div>
  )
}

const buildDefaultAdditionalEvent = () => ({
  kind: 'task',
  title: '',
  description: '',
  date: new Date().toISOString(),
  done: false,
  doneAt: null,
  googleCalendarEventId: '',
})

const openEventAdditionalEventEditorModal = ({
  modalsFunc,
  index = null,
  sourceItem,
  parentEvent,
  clientName,
  onConfirm,
  title,
  confirmButtonName = 'Сохранить',
  declineButtonName = 'Отмена',
  introText,
  requireScheduled = false,
}) => {
  if (!modalsFunc?.add) return

  const initialSource = sourceItem
    ? { ...sourceItem }
    : buildDefaultAdditionalEvent()
  const initialKind = initialSource?.kind === 'event' ? 'event' : 'task'
  const stateRef = {
    current: {
      _id: initialSource?._id,
      kind: initialKind,
      googleSyncMode: initialSource?.googleSyncMode,
      googleDurationMinutes: initialSource?.googleDurationMinutes ?? 30,
      title: initialSource?.title ?? '',
      description: initialSource?.description ?? '',
      date: initialSource?.date ?? null,
      dateEnd:
        initialKind === 'event'
          ? getAdditionalEventEnd(initialSource)?.toISOString() ?? null
          : null,
      done: initialSource?.kind === 'event' ? false : Boolean(initialSource?.done),
      doneAt: initialSource?.kind === 'event' ? null : initialSource?.doneAt ?? null,
      googleCalendarEventId: initialSource?.googleCalendarEventId ?? '',
    },
  }

  const AdditionalEventModal = ({ setOnConfirmFunc, closeModal, setDisableConfirm, setTitle }) => {
    const user = useAtomValue(loggedUserAtom)
    const developer = isGoogleTasksDeveloper(user)
    const { data: google, isLoading: googleLoading } = useQuery({
      queryKey: ['google-tasks-beta-status'], enabled: developer, staleTime: 30000,
      queryFn: async () => {
        const response = await fetch('/api/google-calendar/status')
        const result = await response.json()
        if (!result.success) throw new Error('Не удалось загрузить настройки Google')
        return result.data
      },
    })
    const showGoogle = developer && google?.connected && google?.tasksBeta?.enabled && google?.allowCalendarSync
    const [syncMode, setSyncMode] = useState(stateRef.current.googleSyncMode)
    const effectiveMode = syncMode || (index === null && !initialSource?._id && showGoogle ? google.tasksBeta.defaultMode : 'event')
    const [kind, setKind] = useState(stateRef.current.kind)
    const [localTitle, setLocalTitle] = useState(stateRef.current.title)
    const [description, setDescription] = useState(stateRef.current.description)
    const [date, setDate] = useState(stateRef.current.date)
    const [dateEnd, setDateEnd] = useState(stateRef.current.dateEnd)
    const [done, setDone] = useState(stateRef.current.done)
    const [saveError, setSaveError] = useState('')
    const rangeError =
      kind === 'event' && date && dateEnd &&
      Number.isFinite(Date.parse(date)) && Number.isFinite(Date.parse(dateEnd)) &&
      Date.parse(dateEnd) <= Date.parse(date)
        ? 'Окончание должно быть позже начала'
        : ''
    useEffect(() => {
      setDisableConfirm?.(Boolean(developer && googleLoading) || Boolean(rangeError))
    }, [developer, googleLoading, rangeError, setDisableConfirm])

    useEffect(() => {
      if (title || !setTitle) return
      setTitle(
        `${index !== null ? 'Редактирование' : 'Создание'} ${
          kind === 'event' ? 'события' : 'задачи'
        }`
      )
    }, [kind, setTitle])

    const changeKind = (nextKind) => {
      const next = nextKind === 'event' ? 'event' : 'task'
      setKind(next)
      if (next === 'event') {
        setDone(false)
        setDateEnd((current) =>
          current ||
          getAdditionalEventEnd({
            date,
            dateEnd: null,
            googleDurationMinutes: stateRef.current.googleDurationMinutes,
          })?.toISOString() ||
          null
        )
        stateRef.current = {
          ...stateRef.current,
          kind: next,
          done: false,
          doneAt: null,
        }
      } else {
        stateRef.current = {
          ...stateRef.current,
          kind: next,
        }
      }
    }

    useEffect(() => {
      if (!requireScheduled) return
      setOnConfirmFunc(async () => {
        if (
          !localTitle.trim() || !date ||
          Number.isNaN(new Date(date).getTime()) || (kind !== 'event' && done)
        ) {
          setSaveError('Укажите название и дату.')
          return
        }
        if (
          kind === 'event' && dateEnd &&
          Date.parse(dateEnd) <= Date.parse(date)
        ) {
          setSaveError('Окончание должно быть позже начала.')
          return
        }
        setSaveError('')
        try {
          await onConfirm({
            ...stateRef.current,
            title: localTitle.trim(),
            description: description.trim(),
            date,
            done: false,
            doneAt: null,
          })
          closeModal()
        } catch (error) {
          setSaveError(error?.message || 'Не удалось сохранить задачу.')
        }
      })
    }, [closeModal, date, dateEnd, description, done, kind, localTitle, setOnConfirmFunc])

    const parseDateSafe = (value) => {
      if (!value) return null
      const parsed = new Date(value)
      return Number.isNaN(parsed.getTime()) ? null : parsed
    }
    const getBaseDate = () => parseDateSafe(date) || new Date()
    const selectedDate = parseDateSafe(date)
    const isPresetDateSelected = (days) => {
      const target = new Date()
      target.setDate(target.getDate() + days)
      return Boolean(selectedDate && selectedDate.toDateString() === target.toDateString())
    }
    const isPresetTimeSelected = (hours, minutes) =>
      Boolean(selectedDate && selectedDate.getHours() === hours && selectedDate.getMinutes() === minutes)
    const applyPresetTime = (hours, minutes) => {
      const next = getBaseDate()
      next.setHours(hours, minutes, 0, 0)
      changeDate(next.toISOString())
    }
    const applyPresetDateFromToday = (days) => {
      const base = getBaseDate()
      const next = new Date()
      next.setDate(next.getDate() + days)
      next.setHours(base.getHours(), base.getMinutes(), 0, 0)
      changeDate(next.toISOString())
    }
    const changeDate = (value) => {
      const next = value ?? null
      setDate(next)
      if (kind !== 'event' || !next) return
      setDateEnd((current) => {
        const currentMs = Date.parse(current)
        const previousMs = Date.parse(date)
        const nextMs = Date.parse(next)
        if (
          Number.isFinite(currentMs) &&
          Number.isFinite(previousMs) &&
          Number.isFinite(nextMs)
        ) {
          return new Date(currentMs + nextMs - previousMs).toISOString()
        }
        return (
          current ||
          getAdditionalEventEnd({
            date: next,
            dateEnd: null,
            googleDurationMinutes: stateRef.current.googleDurationMinutes,
          })?.toISOString() ||
          null
        )
      })
    }

    useEffect(() => {
      stateRef.current = {
        ...stateRef.current,
        kind,
        googleSyncMode: effectiveMode,
        title: localTitle,
        description,
        date,
        dateEnd: kind === 'event' ? dateEnd : null,
        done: kind === 'event' ? false : done,
        doneAt: kind === 'event' ? null : done ? stateRef.current.doneAt ?? new Date().toISOString() : null,
      }
    }, [date, dateEnd, description, done, kind, localTitle, effectiveMode])

    return (
      <div className={styles.editor}>
        {parentEvent && <ParentSummary event={parentEvent} clientName={clientName} />}
        {saveError || rangeError ? (
          <Notice tone="error" role="alert">{saveError || rangeError}</Notice>
        ) : null}
        {introText ? (
          <Notice tone="info" className="rounded-md text-xs">
            {introText}
          </Notice>
        ) : null}
        <ComboBox
          label="Тип"
          items={[
            { value: 'task', name: 'Задача' },
            { value: 'event', name: 'Событие' },
          ]}
          value={kind}
          onChange={changeKind}
          fullWidth
          noMargin
        />
        <div className={styles.field}>
          <Input label="Заголовок" value={localTitle} onChange={setLocalTitle}
            placeholder="Например, отправить смету" noMargin fullWidth />
          <QuickActionButtons
            wrapperClassName={styles.presets + ' ' + styles.titles}
            buttonClassName={styles.preset}
            actions={['Узнать что решили', 'Встреча', 'Жду задаток'].map(label => ({
              key: label, label, selected: localTitle === label, onClick: () => setLocalTitle(label),
            }))}
          />
        </div>
        <div className={styles.field}>
          <DateTimePicker value={date ?? null} onChange={changeDate}
            label="Дата и время" noMargin fullWidth />
          <QuickActionButtons
            wrapperClassName={styles.presets + ' ' + styles.days}
            buttonClassName={styles.preset}
            actions={[[1, 'Завтра'], [2, 'Послезавтра'], [3, 'Через 3 дня'], [7, 'Через неделю']].map(([days, label]) => ({
              key: days, label, selected: isPresetDateSelected(days), onClick: () => applyPresetDateFromToday(days),
            }))}
          />
          <QuickActionButtons
            wrapperClassName={styles.presets}
            buttonClassName={styles.preset}
            actions={[11, 12, 18, 19].map(hour => ({
              key: hour, label: hour + ':00', selected: isPresetTimeSelected(hour, 0), onClick: () => applyPresetTime(hour, 0),
            }))}
          />
        </div>
        {kind === 'event' ? (
          <DateTimePicker
            value={dateEnd}
            onChange={(value) => setDateEnd(value ?? null)}
            label="Дата и время окончания"
            error={rangeError || undefined}
            fullWidth
            noMargin
          />
        ) : null}
        <Textarea
          label="Описание"
          value={description}
          onChange={setDescription}
          rows={3}
          noMargin
        />
        {showGoogle ? <GoogleAdditionalSyncFields mode={effectiveMode} onModeChange={setSyncMode}
          paused={!google.enabled} authorized={google.tasksBeta.authorized} /> : null}
        {kind !== 'event' && (
          <IconCheckBox
            checked={done}
            onClick={() => setDone((prev) => !prev)}
            label="Сделано"
            help={fieldHelp['event.taskDone']}
            wrapperClassName={styles.completed}
            checkedIconColor="var(--cabinet-primary)"
            uncheckedIconColor="var(--cabinet-muted)"
            noMargin
          />
        )}
      </div>
    )
  }

  modalsFunc.add({
    contentClassName: 'cabinet-task-detail',
    title:
      title ??
      `${index !== null ? 'Редактирование' : 'Создание'} ${
        initialSource?.kind === 'event' ? 'события' : 'задачи'
      }`,
    confirmButtonName,
    declineButtonName,
    showDecline: true,
    onConfirm: async () => {
      const nextItem = {
        _id: stateRef.current._id,
        kind: stateRef.current.kind,
        googleSyncMode: stateRef.current.googleSyncMode,
        googleDurationMinutes: stateRef.current.googleDurationMinutes,
        title: stateRef.current.title?.trim() ?? '',
        description: stateRef.current.description?.trim() ?? '',
        date: stateRef.current.date ?? null,
        dateEnd:
          stateRef.current.kind === 'event'
            ? stateRef.current.dateEnd ?? null
            : null,
        done: stateRef.current.kind === 'event' ? false : Boolean(stateRef.current.done),
        doneAt:
          stateRef.current.kind !== 'event' && stateRef.current.done
            ? stateRef.current.doneAt ?? new Date().toISOString()
            : null,
        googleCalendarEventId: stateRef.current.googleCalendarEventId ?? '',
      }
      if (typeof onConfirm === 'function') {
        await onConfirm(nextItem)
      }
    },
    Children: AdditionalEventModal,
  })
}

export default openEventAdditionalEventEditorModal
