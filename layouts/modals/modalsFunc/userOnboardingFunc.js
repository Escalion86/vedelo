import { useEffect, useRef, useState } from 'react'
import { useAtom, useAtomValue } from 'jotai'
import { useRouter } from 'next/navigation'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faSun } from '@fortawesome/free-solid-svg-icons/faSun'
import { faMoon } from '@fortawesome/free-solid-svg-icons/faMoon'
import ComboBox from '@components/ComboBox'
import Input from '@components/Input'
import InputDuration from '@components/InputDuration'
import ServicePriceInput from '@components/ServicePriceInput'
import InputImages from '@components/InputImages'
import PhoneInput from '@components/PhoneInput'
import Textarea from '@components/Textarea'
import Notice from '@components/Notice'
import CabinetIcon from '@components/CabinetIcon'
import RegistrationOfferSummary from '@components/RegistrationOfferSummary'
import useCabinetPlan from '@helpers/useCabinetPlan'
import styles from './userOnboarding.module.css'
import ActivityProfileFields from '@components/ActivityProfileFields'
import { FirstRunTourModal } from './firstRunTourFunc'
import { postData } from '@helpers/CRUD'
import { useServicesQuery } from '@helpers/useEntityQueries'
import getPersonFullName from '@helpers/getPersonFullName'
import { buildSingleNamePatch } from '@helpers/personName.mjs'
import { getActivityProfile, validateActivityProfile } from '@helpers/activityProfile.mjs'
import useSaveActivityProfile, { withActivityProfile } from '@helpers/useSaveActivityProfile'
import {
  areOnboardingServicesValid,
  getStarterServicesForPreset,
} from '@helpers/onboardingPresets.mjs'
import {
  FIRST_RUN_STEPS,
  FIRST_RUN_STEP_KEY,
  FIRST_RUN_TOUR_KEY,
  getFirstRunStepIndex,
  buildFirstRunCompletionCustomPatch,
} from '@helpers/firstRunWizard.mjs'
import { reachGoalOnce } from '@helpers/metrikaGoals'
import { normalizeTelegramInput } from '@helpers/socialInput'
import { getNounServices } from '@helpers/getNoun'
import useOnboardingTown from '@helpers/useOnboardingTown'
import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'

const TIME_ZONE_OPTIONS = [
  { value: 'UTC', name: 'UTC' },
  { value: 'Europe/Kaliningrad', name: 'UTC+02 Калининград' },
  { value: 'Europe/Moscow', name: 'UTC+03 Москва' },
  { value: 'Europe/Samara', name: 'UTC+04 Самара' },
  { value: 'Asia/Yekaterinburg', name: 'UTC+05 Екатеринбург' },
  { value: 'Asia/Omsk', name: 'UTC+06 Омск' },
  { value: 'Asia/Krasnoyarsk', name: 'UTC+07 Красноярск' },
  { value: 'Asia/Irkutsk', name: 'UTC+08 Иркутск' },
  { value: 'Asia/Yakutsk', name: 'UTC+09 Якутск' },
  { value: 'Asia/Vladivostok', name: 'UTC+10 Владивосток' },
  { value: 'Asia/Magadan', name: 'UTC+11 Магадан' },
  { value: 'Asia/Kamchatka', name: 'UTC+12 Камчатка' },
]

const titles = [
  'Как вас зовут?',
  'Где вы работаете?',
  'Чем вы занимаетесь?',
  'Что у вас заказывают?',
]
const sections = ['Профиль', 'Город и время', 'Сфера деятельности', 'Услуги']
const descriptions = [
  'Укажите имя и фамилию. Отчество можно добавить по желанию.',
  'Проверьте город и часовой пояс. От них зависит время напоминаний.',
  'Подберём первую услугу и шаблоны договоров.',
  'Для начала хватит одной услуги. Цену и длительность можно указать позже.',
]

const detectTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

export const FirstRunWizardModal = ({
  closeModal,
  setOnConfirmFunc,
  setDisableConfirm,
  setConfirmButtonName,
  setTitle,
  setCloseButtonShow,
  setOnCloseButtonFunc,
}) => {
  const [user, setUser] = useAtom(loggedUserAtom)
  const plan = useCabinetPlan(user)
  const [settings, setSettings] = useAtom(siteSettingsAtom)
  const isRepeatRun = useRef(settings?.custom?.firstRunWizardCompleted === true)
  const wizardRef = useRef(null)
  const closeRef = useRef(closeModal)
  useEffect(() => {
    closeRef.current = closeModal
  }, [closeModal])
  const {
    data: services = [],
    isFetching: servicesLoading,
    isError: servicesLoadFailed,
    refetch: refetchServices,
  } = useServicesQuery()
  const items = useAtomValue(itemsFuncAtom)
  const router = useRouter()
  const saveActivityProfile = useSaveActivityProfile()
  const [activity, setActivity] = useState(() => getActivityProfile(settings))
  const { preset } = activity
  const activityValidation = validateActivityProfile(activity)
  const [stepIndex, setStepIndex] = useState(() => {
    const index = getFirstRunStepIndex(settings?.custom)
    return activityValidation.value ? index : Math.min(index, FIRST_RUN_STEPS.indexOf('specialization'))
  })
  const [phase, setPhase] = useState('setup')
  const [fullName, setFullName] = useState(() => getPersonFullName(user))
  const [phone, setPhone] = useState(user?.phone ?? '')
  const [whatsapp, setWhatsapp] = useState(user?.whatsapp ?? '')
  const [telegram, setTelegram] = useState(user?.telegram ?? '')
  const [images, setImages] = useState(user?.images ?? [])
  const [theme, setTheme] = useState(null)

  useEffect(() => {
    // Тема модалки должна совпадать с уже установленным классом body.
    setTheme(document.body.classList.contains('theme-dark') ? 'dark' : 'light')
  }, [])

  const changeTheme = (value) => {
    setTheme(value)
    document.body.classList.toggle('theme-dark', value === 'dark')
    try {
      window.localStorage.setItem('theme', value)
    } catch {
      // The selected theme still applies for this session when storage is unavailable.
    }
  }
  const { town, changeTown, isDetected } = useOnboardingTown(
    settings?.defaultTown ?? '',
    !user?.impersonation?.active
  )
  const [timeZone, setTimeZone] = useState(() =>
    (settings?.custom?.timeZoneConfirmed || isRepeatRun.current) && settings?.timeZone
      ? settings.timeZone
      : detectTimeZone()
  )
  const timeZoneOptions = TIME_ZONE_OPTIONS.some(
    (item) => item.value === timeZone
  )
    ? TIME_ZONE_OPTIONS
    : [...TIME_ZONE_OPTIONS, { value: timeZone, name: timeZone }]
  const [drafts, setDrafts] = useState(null)
  const [busy, setBusy] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  useEffect(() => {
    setCloseButtonShow?.(isRepeatRun.current && phase === 'setup')
    if (isRepeatRun.current) {
      setOnCloseButtonFunc?.(() => {
        if (!lock.current) closeRef.current()
      })
    }
  }, [phase, setCloseButtonShow, setOnCloseButtonFunc])
  const confirmRef = useRef(null)
  const settingsRef = useRef(settings)
  useEffect(() => {
    settingsRef.current = settings
  }, [settings])
  const step = FIRST_RUN_STEPS[stepIndex]

  // На телефоне клавиатура может уменьшить только видимую часть страницы,
  // оставив высоту 100dvh без изменений. Прокручивается только тело мастера.
  useEffect(() => {
    const body = wizardRef.current?.closest('.cabinet-dialog-body')
    const dialog = body?.closest('.cabinet-dialog')
    const viewport = window.visualViewport
    if (!dialog || !viewport) return
    const reset = () => {
      dialog.style.removeProperty('--wizard-height')
      dialog.style.removeProperty('--wizard-offset')
    }
    const resize = () => {
      if (viewport.scale !== 1 || viewport.height >= window.innerHeight) {
        reset()
        return
      }
      dialog.style.setProperty('--wizard-height', viewport.height + 'px')
      dialog.style.setProperty('--wizard-offset', viewport.offsetTop + 'px')
      const focused = document.activeElement
      if (!body.contains(focused) || !focused.matches('input,textarea,select')) return
      const field = focused.getBoundingClientRect()
      const area = body.getBoundingClientRect()
      if (field.bottom > area.bottom) body.scrollTop += field.bottom - area.bottom + 8
      else if (field.top < area.top) body.scrollTop -= area.top - field.top + 8
    }
    resize()
    viewport.addEventListener('resize', resize)
    viewport.addEventListener('scroll', resize)
    return () => {
      viewport.removeEventListener('resize', resize)
      viewport.removeEventListener('scroll', resize)
      reset()
    }
  }, [phase])

  useEffect(() => {
    const body = wizardRef.current?.closest('.cabinet-dialog-body')
    if (!body) return
    body.scrollTop = 0
    wizardRef.current.focus({ preventScroll: true })
  }, [step, phase])

  useEffect(() => {
    if (
      step !== 'services' ||
      drafts !== null ||
      servicesLoading ||
      servicesLoadFailed
    )
      return
    // Создаём редактируемый снимок после загрузки услуг; UUID не создаются в render.
    setDrafts(
      (services.length > 0
        ? []
        : getStarterServicesForPreset(preset).slice(0, 1)
      ).map((service) => ({
        ...service,
        draftKey: crypto.randomUUID(),
      }))
    )
  }, [step, drafts, services, preset, servicesLoading, servicesLoadFailed])

  const hasExistingServices = services.length > 0

  const saveSettings = async (patch) => {
    const next = await postData('/api/site', patch)
    if (!next)
      throw new Error(
        'Не удалось сохранить настройку. Проверьте соединение и повторите.'
      )
    settingsRef.current = next
    setSettings(next)
    return next
  }
  const saveCustom = (patch) => saveSettings({ custom: patch })
  const leave = async () => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      await saveCustom({ [FIRST_RUN_TOUR_KEY]: 'skipped' })
      closeModal()
      router.push('/cabinet/attention')
    } catch (error) {
      setError(error.message)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const valid =
    step === 'profile'
      ? Boolean(fullName.trim())
      : step === 'environment'
        ? Boolean(town.trim() && timeZone)
        : step === 'specialization'
          ? Boolean(activityValidation.value)
          : hasExistingServices || areOnboardingServicesValid(drafts)

  const saveStep = async () => {
    if (lock.current) return
    setAttempted(true)
    setError('')
    if (!valid) return
    lock.current = true
    setBusy(true)
    try {
      if (step === 'profile') {
        const saved = await items?.user?.set({
          _id: user._id,
          ...buildSingleNamePatch(fullName),
          phone: String(phone || '').replace(/[^\d]/g, ''),
          whatsapp: String(whatsapp || '').replace(/[^\d]/g, '') || null,
          telegram: normalizeTelegramInput(telegram),
          images,
        })
        if (!saved?._id)
          throw new Error('Не удалось сохранить профиль. Повторите попытку.')
        // Сохранение может вернуть только поля профиля. Условия тарифа не
        // отправляем на сервер и не теряем при переходе к следующему шагу.
        setUser((current) =>
          current?._id === saved._id ? { ...current, ...saved } : current
        )
      }
      if (step === 'environment') {
        const city = town.trim()
        await saveSettings({
          defaultTown: city,
          timeZone,
          towns: [...new Set([...(settingsRef.current?.towns ?? []), city])],
          custom: { timeZoneConfirmed: true },
        })
      }
      if (step === 'specialization') {
        const saved = await saveActivityProfile(activityValidation.value)
        settingsRef.current = withActivityProfile(settingsRef.current, saved)
      }
      if (step === 'services') {
        for (const draft of drafts ?? []) {
          const saved = await items?.service?.set(
            {
              _id: draft._id,
              title: draft.title.trim(),
              description: draft.description ?? '',
              price: Number(draft.price),
              duration: Number(draft.duration),
              images: draft.images ?? [],
              groupId: draft.groupId ?? null,
            },
            false,
            true
          )
          if (!saved?._id)
            throw new Error('Не удалось сохранить услугу. Повторите попытку.')
          // Preserve IDs immediately, including retries after a partial save.
          setDrafts((prev) =>
            prev.map((item) =>
              item.draftKey === draft.draftKey
                ? { ...saved, draftKey: item.draftKey }
                : item
            )
          )
        }
        await saveSettings({
          custom: {
            ...buildFirstRunCompletionCustomPatch(),
            [FIRST_RUN_STEP_KEY]: null,
            onboardingStarterServicesCreated:
              settingsRef.current?.custom?.onboardingStarterServicesCreated ===
                true || !hasExistingServices,
          },
        })
        fetch('/api/acquisition/activity', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event: 'onboarding_complete' }),
          keepalive: true,
        }).catch(() => null)
        reachGoalOnce('onboarding_complete')
        setPhase('choice')
      } else {
        await saveCustom({
          [FIRST_RUN_STEP_KEY]: FIRST_RUN_STEPS[stepIndex + 1],
        })
        setStepIndex((value) => value + 1)
      }
      setAttempted(false)
    } catch (error) {
      setError(error.message || 'Не удалось сохранить шаг. Повторите попытку.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    confirmRef.current = phase === 'setup' ? saveStep : leave
  })

  useEffect(() => {
    setOnConfirmFunc(
      phase === 'tour' ? undefined : () => confirmRef.current?.()
    )
  }, [phase, setOnConfirmFunc])
  useEffect(() => {
    setTitle(
      phase === 'setup'
        ? titles[stepIndex]
        : phase === 'choice'
          ? 'Всё готово к работе'
          : 'Первые шаги в Ведело'
    )
    setConfirmButtonName(
      phase === 'choice'
        ? 'Перейти в кабинет'
        : stepIndex === 3
          ? 'Завершить настройку'
          : 'Далее'
    )
    setDisableConfirm(
      busy || (phase === 'setup' && step === 'services' && drafts === null)
    )
  }, [
    phase,
    stepIndex,
    step,
    drafts,
    busy,
    hasExistingServices,
    setTitle,
    setConfirmButtonName,
    setDisableConfirm,
  ])

  const updateDraft = (key, field, value) =>
    setDrafts((prev) =>
      prev.map((item) =>
        item.draftKey === key ? { ...item, [field]: value } : item
      )
    )
  if (phase === 'tour') return <FirstRunTourModal closeModal={closeModal} />
  if (phase === 'choice')
    return (
      <div className={`first-run first-run-setup ${styles.wizard}`}
        ref={wizardRef} tabIndex={-1} role="group" aria-label="Настройка завершена">
        <p className={styles.saved}>
          <CabinetIcon name="check" size={18} />
          Настройки сохранены
        </p>
        {plan.offer && (
          <div className={styles.access}>
            <RegistrationOfferSummary plan={plan} context="finish" />
            <p>Условия доступны в меню «Тариф и баланс».</p>
          </div>
        )}
        <section className={styles.lesson}>
          <h2>Как принять первую заявку</h2>
          <p>На учебном примере вы назначите контакт и отметите задаток. В кабинете учебные записи не появятся.</p>
          <button type="button" disabled={busy} onClick={() => {
            setError('')
            setPhase('tour')
          }}>
            Показать на примере
            <CabinetIcon name="next" size={16} />
          </button>
          <small>Пример можно открыть позже в разделе «Обучение».</small>
        </section>
        {error && (
          <Notice tone="error" role="alert">
            {error}{' '}
            <button
              className="cursor-pointer underline"
              type="button"
              onClick={() => {
                closeModal()
                router.push('/cabinet/attention')
              }}
            >
              Перейти без сохранения результата знакомства
            </button>
          </Notice>
        )}
      </div>
    )
  return (
    <div className={`first-run first-run-setup ${styles.wizard}`}
      ref={wizardRef} tabIndex={-1} role="group" aria-label={titles[stepIndex]}>
      <div className={styles.progress}>
        <div className={styles.track} aria-hidden="true">
          {FIRST_RUN_STEPS.map((id, i) => <span key={id} data-active={i <= stepIndex} />)}
        </div>
        <span aria-live="polite">
          Шаг {stepIndex + 1} из {FIRST_RUN_STEPS.length} · {sections[stepIndex]}
        </span>
        {stepIndex > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setStepIndex((value) => value - 1)
              setAttempted(false)
              setError('')
            }}
          >
            Назад
          </button>
        )}
      </div>
      {step === 'profile' && !isRepeatRun.current && (
        <RegistrationOfferSummary plan={plan} context="profile" />
      )}
      {!(step === 'services' && hasExistingServices) && (
        <p className={styles.description}>{descriptions[stepIndex]}</p>
      )}
      <fieldset disabled={busy} className={styles.fields}>
        {step === 'profile' && (
          <>
            <Input
              label="ФИО"
              placeholder="Например, Анна Иванова"
              value={fullName}
              onChange={setFullName}
              required
              fullWidth
              noMargin
              autoComplete="name"
              error={attempted && !fullName.trim() ? 'Укажите ФИО' : null}
              showErrorText
            />
            <details className={styles.more}>
              <summary>Фото и контакты <CabinetIcon name="down" size={17} /></summary>
              <div className="mt-3 flex flex-col gap-3">
                <InputImages
                  label="Фото профиля"
                  directory="users"
                  images={images}
                  onChange={setImages}
                  maxImages={1}
                  fullWidth
                />
                <PhoneInput
                  label="Телефон"
                  value={phone}
                  onChange={setPhone}
                  noMargin
                />
                <PhoneInput
                  label="WhatsApp"
                  value={whatsapp}
                  onChange={setWhatsapp}
                  noMargin
                />
                <Input
                  label="Telegram"
                  prefix="@"
                  value={telegram}
                  onChange={(value) =>
                    setTelegram(normalizeTelegramInput(value))
                  }
                  noMargin
                />
              </div>
            </details>
          </>
        )}
        {step === 'environment' && (
          <>
            <Input
              label="Основной город"
              value={town}
              onChange={changeTown}
              required
              fullWidth
              noMargin
              error={attempted && !town.trim() ? 'Укажите город' : null}
              showErrorText
            />
            {isDetected && (
              <p className={styles.detected}>
                Город определён автоматически. Его можно изменить.
              </p>
            )}
            <ComboBox
              label="Часовой пояс"
              items={timeZoneOptions}
              value={timeZone}
              onChange={setTimeZone}
              required
              fullWidth
              noMargin
              error={attempted && !timeZone ? 'Выберите часовой пояс' : null}
            />
            <div role="group" aria-label="Тема оформления" className={styles.theme}>
              <p>Тема оформления</p>
              <div>
                {[
                  { value: 'light', label: 'Светлая', icon: faSun },
                  { value: 'dark', label: 'Тёмная', icon: faMoon },
                ].map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={theme === item.value}
                    onClick={() => changeTheme(item.value)}
                  >
                    <FontAwesomeIcon
                      icon={item.icon}
                      className="h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
        {step === 'specialization' && (
          <ActivityProfileFields
            compact
            value={activity}
            attempted={attempted}
            onChange={(next) => {
              if (next.preset !== preset && !drafts?.some((draft) => draft._id))
                setDrafts(null)
              setActivity(next)
            }}
          />
        )}
        {step === 'services' && (
          <>
            {drafts === null && (
              <p role="status">
                {servicesLoadFailed
                  ? 'Не удалось загрузить услуги.'
                  : 'Загружаем услуги…'}
              </p>
            )}
            {servicesLoadFailed && (
              <button
                type="button"
                className="first-run-link"
                onClick={() => refetchServices()}
              >
                Повторить загрузку
              </button>
            )}
            {hasExistingServices && drafts !== null && (
              <Notice tone="info">
                У вас уже есть {getNounServices(services.length)}. Можно завершить настройку.
              </Notice>
            )}
            {drafts?.map((draft, index) => (
              <section
                className={styles.service}
                key={draft.draftKey}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">
                    Услуга {index + 1}
                  </span>
                  {!draft._id && drafts.length > 1 && (
                    <button
                      type="button"
                      className="first-run-link"
                      onClick={() =>
                        setDrafts((prev) =>
                          prev.filter(
                            (item) => item.draftKey !== draft.draftKey
                          )
                        )
                      }
                    >
                      Убрать
                    </button>
                  )}
                </div>
                <Input
                  label="Название услуги"
                  value={draft.title}
                  onChange={(value) =>
                    updateDraft(draft.draftKey, 'title', value)
                  }
                  required
                  fullWidth
                  noMargin
                  showErrorText
                  error={
                    attempted && !String(draft.title ?? '').trim()
                      ? 'Укажите название услуги'
                      : null
                  }
                />
                <details className={styles.more}>
                  <summary>
                    Цена и подробности <CabinetIcon name="down" size={17} />
                  </summary>
                  <div className="mt-3 flex flex-col gap-3">
                    <ServicePriceInput
                      label="Цена"
                      value={draft.price}
                      onChange={(value) =>
                        updateDraft(draft.draftKey, 'price', value)
                      }
                      noMargin
                    />
                    <InputDuration
                      label="Продолжительность"
                      value={draft.duration}
                      onChange={(value) =>
                        updateDraft(draft.draftKey, 'duration', value)
                      }
                      min={0}
                      noMargin
                    />
                    {index === 0 && (
                      <p className={styles.hint}>Удерживайте стрелку для повтора.</p>
                    )}
                    <Textarea
                      label="Описание"
                      value={draft.description ?? ''}
                      onChange={(value) =>
                        updateDraft(draft.draftKey, 'description', value)
                      }
                      rows={2}
                      noMargin
                    />
                  </div>
                </details>
              </section>
            ))}
            {drafts !== null && !hasExistingServices && (
              <button
                type="button"
                className={styles.add}
                onClick={() =>
                  setDrafts((prev) => [
                    ...prev,
                    {
                      draftKey: crypto.randomUUID(),
                      title: '',
                      description: '',
                      price: 0,
                      duration: 0,
                    },
                  ])
                }
              >
                <CabinetIcon name="plus" size={17} /> Добавить ещё услугу
              </button>
            )}
            {attempted && !valid && (
              <Notice tone="warning">
                Укажите название каждой услуги. Цена и продолжительность должны
                быть неотрицательными числами.
              </Notice>
            )}
          </>
        )}
      </fieldset>
      {error && (
        <Notice tone="error" role="alert">
          {error}
        </Notice>
      )}
    </div>
  )
}

export default function userOnboardingFunc() {
  return {
    title: 'Первичная настройка',
    closeButtonShow: false,
    closeButtonName: 'Вернуться в кабинет',
    declineButtonShow: false,
    crossShow: false,
    Children: FirstRunWizardModal,
  }
}
