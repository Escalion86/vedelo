/* eslint-disable react-hooks/exhaustive-deps */
'use client'

import fieldHelp from '@helpers/fieldHelp.json'
import {
  canChooseEventForm,
  resolveEventFormVariant,
} from '@helpers/eventFormVariant.mjs'
import {
  CatalogWorkspace,
  CatalogHeading,
  CatalogRow,
  useCatalogSelection,
} from './CatalogWorkspace'
import css from './CatalogWorkspace.module.css'
import IconActionButton from '@components/IconActionButton'
import { faPencilAlt } from '@fortawesome/free-solid-svg-icons/faPencilAlt'

import { useEffect, useRef, useState } from 'react'
import { useAtom, useAtomValue, useStore } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import AppButton from '@components/AppButton'
import ActivityProfileDialog from '@components/ActivityProfileDialog'
import InputDuration from '@components/InputDuration'
import IconCheckBox from '@components/IconCheckBox'
import ComboBox from '@components/ComboBox'
import MutedText from '@components/MutedText'
import LabeledContainer from '@components/LabeledContainer'
import Notice from '@components/Notice'
import { cabinetOwnerKey } from '@components/CabinetStateBoundary'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import loggedUserActiveRoleSelector from '@state/selectors/loggedUserActiveRoleSelector'
import { postData } from '@helpers/CRUD'
import {
  resolveServerSyncDisabled,
  writeServerSyncDisabledToStorage,
} from '@helpers/serverSyncMode'
import {
  belongsToServerSyncOwner,
  getServerSyncQueueSummary,
  getUnassignedServerSyncRows,
  isUnassignedServerSyncItem,
  readServerSyncQueue,
  SERVER_SYNC_FLUSH_NOW_EVENT,
  SERVER_SYNC_QUEUE_CHANGED_EVENT,
  SERVER_SYNC_QUEUE_KEY,
} from '@helpers/serverSyncQueue'
import { useSiteSettingsQuery } from '@helpers/useEntityQueries'
import { SHOW_COLLEAGUE_TRANSFER_FIELDS_KEY } from '@helpers/firstRunWizard.mjs'
import { resolveWorkItemTerminology } from '@helpers/workItemTerminology.mjs'
import {
  canEditActivityProfile,
  getActivityProfile,
} from '@helpers/activityProfile.mjs'
import { getOnboardingPreset } from '@helpers/onboardingPresets.mjs'
import useSnackbar from '@helpers/useSnackbar'
import {
  cabinetStartCookie,
  cabinetStartOptions,
  getCabinetStartCookieName,
  readCabinetStartCookie,
} from '@helpers/cabinetStartPage.mjs'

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

const PRIMARY_ENTITY_TERMINOLOGY_OPTIONS = [
  { value: 'auto', name: 'Авто — по сфере работы' },
  { value: 'events', name: 'Мероприятия' },
  { value: 'orders', name: 'Заказы' },
]

const EVENT_FORM_VARIANT_OPTIONS = [
  { value: 'classic', name: 'Классическая' },
  { value: 'compact', name: 'Компактная' },
]

const canReviewLegacyChanges = (user) =>
  Boolean(user?._id) && user.role === 'dev' && !user.impersonation?.active

const SYNC_DATE_FORMAT = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

const LEGACY_SYNC_DELETE_ERRORS = {
  SERVER_SYNC_ROW_AMBIGUOUS: 'Не удалось однозначно определить изменение. Ничего не удалено.',
  SERVER_SYNC_ROW_CHANGED: 'Запись изменилась или больше не доступна. Ничего не удалено.',
  SERVER_SYNC_LOCK_BUSY: 'Синхронизация уже выполняется. Дождитесь её завершения.',
  SERVER_SYNC_LOCK_UNAVAILABLE: 'Этот браузер не поддерживает безопасное удаление из очереди.',
  SERVER_SYNC_REMOVE_FORBIDDEN: 'Для удаления нужно вернуться в кабинет разработчика.',
}

const SettingsContent = () => {
  const modals = useAtomValue(modalsFuncAtom)
  const { data: siteSettings = {} } = useSiteSettingsQuery()
  const [siteSettingsState, setSiteSettings] = useAtom(siteSettingsAtom)
  const user = useAtomValue(loggedUserAtom)
  const store = useStore()
  const snackbar = useSnackbar()
  const startCookieName = getCabinetStartCookieName(user)
  const [startPreference, setStartPreference] = useState(null)
  const startPage =
    startPreference?.name === startCookieName
      ? startPreference.value
      : 'attention'
  useEffect(() => {
    let value = 'attention'
    try {
      value = readCabinetStartCookie(document.cookie, startCookieName)
    } catch {}
    // Предпочтение браузера читается после гидратации и отдельно для каждого кабинета.
    setStartPreference({ name: startCookieName, value })
  }, [startCookieName])
  const saveStartPage = (value) => {
    if (!startCookieName) return
    try {
      document.cookie = cabinetStartCookie(
        startCookieName,
        value,
        window.location.protocol === 'https:'
      )
      if (
        !document.cookie.split(';').some(
          (part) => part.trim() === `${startCookieName}=${value}`
        )
      ) {
        throw new Error('Cookie не сохранена')
      }
      setStartPreference({ name: startCookieName, value })
    } catch {
      snackbar.error('Не удалось сохранить стартовую страницу в этом браузере')
    }
  }
  const [showActivityEditor, setShowActivityEditor] = useState(false)
  const [darkTheme, setDarkTheme] = useState(false)
  const [defaultEventDuration, setDefaultEventDuration] = useState(60)
  const [queueView, setQueueView] = useState(null)
  const [legacyDeleteError, setLegacyDeleteError] = useState(null)
  const durationTimeoutRef = useRef(null)
  const loggedUserActiveRole = useAtomValue(loggedUserActiveRoleSelector)

  // Keep Jotai atom in sync with React Query for backward compatibility
  useEffect(() => {
    if (siteSettings && Object.keys(siteSettings).length > 0) {
      setSiteSettings(siteSettings)
    }
  }, [siteSettings, setSiteSettings])

  useEffect(() => {
    const storedTheme = localStorage.getItem('theme')
    const isDark = storedTheme === 'dark'
    // Гидратация темы из браузерного хранилища с обновлением DOM.
    setDarkTheme(isDark)
    document.body.classList.toggle('theme-dark', isDark)
  }, [])

  const customSettings = siteSettingsState?.custom ?? {}
  const canEditActivity = canEditActivityProfile({
    user,
    tenantId: user?.tenantId || user?._id,
  })
  const activityProfile = getActivityProfile(siteSettingsState, canEditActivity)
  const workItemTerms = resolveWorkItemTerminology(siteSettingsState)
  const syncOwnerKey = user?._id ? cabinetOwnerKey(user) : null
  const canReviewLegacy = canReviewLegacyChanges(user)
  const serverSyncDisabled = resolveServerSyncDisabled(siteSettingsState)
  const checkBoxColors = darkTheme
    ? { checked: '#f8fafc', unchecked: '#94a3b8' }
    : { checked: '#111827', unchecked: '#9ca3af' }

  const mergeSiteSettingsPatch = (currentSettings, patch) => {
    const current = currentSettings ?? {}
    const next = { ...current, ...patch }
    if (patch?.custom !== undefined) {
      next.custom = {
        ...(current?.custom ?? {}),
        ...(patch.custom ?? {}),
      }
    }
    return next
  }

  const saveSiteSettingsPatch = async (patch, forceServerSync = false) => {
    const merged = mergeSiteSettingsPatch(siteSettingsState, patch)
    setSiteSettings(merged)

    if (serverSyncDisabled && !forceServerSync) return merged

    await postData(
      '/api/site',
      patch,
      (data) => setSiteSettings(data),
      null,
      false,
      null
    )
    return merged
  }

  useEffect(() => {
    const refreshQueueView = () => {
      const queue = readServerSyncQueue()
      const own = getServerSyncQueueSummary(queue.filter((item) =>
        belongsToServerSyncOwner(item, syncOwnerKey)
      ))
      setQueueView({
        ownerKey: syncOwnerKey,
        waiting: own.total - own.synced,
        legacyCount: queue.filter(isUnassignedServerSyncItem).length,
        legacyRows: canReviewLegacy ? getUnassignedServerSyncRows(queue) : [],
      })
    }
    const handleStorage = (event) => {
      if (event.key === SERVER_SYNC_QUEUE_KEY || event.key === null) refreshQueueView()
    }
    refreshQueueView()
    window.addEventListener(SERVER_SYNC_QUEUE_CHANGED_EVENT, refreshQueueView)
    window.addEventListener('storage', handleStorage)
    return () => {
      window.removeEventListener(SERVER_SYNC_QUEUE_CHANGED_EVENT, refreshQueueView)
      window.removeEventListener('storage', handleStorage)
    }
  }, [syncOwnerKey, canReviewLegacy])

  const syncQueue = queueView?.ownerKey === syncOwnerKey ? queueView : null
  const legacyCategories = {
    workItems: workItemTerms.pluralCapitalized,
    clients: 'Клиенты',
    payments: 'Платежи',
    services: 'Услуги',
    settings: 'Настройки',
    unknown: 'Неизвестный раздел',
  }
  const confirmLegacyRemoval = ({ remove }, description) => {
    if (!canReviewLegacy) return
    const canRemove = (currentUser) => canReviewLegacyChanges(currentUser) &&
      cabinetOwnerKey(currentUser) === syncOwnerKey
    setLegacyDeleteError(null)
    modals.add({
      title: 'Удалить локальное изменение?',
      Children: function LegacyRemovalPrompt() {
        const currentUser = useAtomValue(loggedUserAtom)
        return canRemove(currentUser) ? (
          <div className="space-y-2">
            <p>{description}</p>
            <p>Запись исчезнет только из этого браузера. Если изменение не сохранилось на сервере, оно будет потеряно.</p>
          </div>
        ) : <p>Для удаления нужно вернуться в кабинет разработчика.</p>
      },
      confirmButtonName: 'Удалить с устройства',
      confirmButtonVariant: 'danger',
      compactConfirm: true,
      focusDecline: true,
      waitForConfirm: true,
      onConfirm: async () => {
        try {
          await remove(() => canRemove(store.get(loggedUserAtom)))
          snackbar.info('Локальное изменение удалено с этого устройства')
        } catch (error) {
          setLegacyDeleteError({
            ownerKey: syncOwnerKey,
            message: Object.hasOwn(LEGACY_SYNC_DELETE_ERRORS, error?.message)
              ? LEGACY_SYNC_DELETE_ERRORS[error.message]
              : 'Не удалось удалить локальное изменение. Проверьте доступ к хранилищу браузера.',
          })
        }
      },
    })
  }

  const savedDuration = Number(
    customSettings?.defaultEventDurationMinutes ?? 60
  )
  const normalizedDuration =
    Number.isFinite(savedDuration) && savedDuration > 0 ? savedDuration : 60
  const [previousDuration, setPreviousDuration] = useState(null)
  if (previousDuration !== normalizedDuration) {
    setPreviousDuration(normalizedDuration)
    setDefaultEventDuration(normalizedDuration)
  }

  useEffect(() => {
    if (!siteSettingsState?._id) return
    if (!Number.isFinite(defaultEventDuration)) return
    if (defaultEventDuration <= 0) return
    const currentDuration = Number(
      siteSettingsState?.custom?.defaultEventDurationMinutes ?? 60
    )
    if (currentDuration === defaultEventDuration) return
    if (durationTimeoutRef.current) {
      clearTimeout(durationTimeoutRef.current)
    }
    durationTimeoutRef.current = setTimeout(() => {
      saveSiteSettingsPatch({
        custom: {
          defaultEventDurationMinutes: defaultEventDuration,
        },
      })
    }, 400)
    return () => {
      if (durationTimeoutRef.current) {
        clearTimeout(durationTimeoutRef.current)
      }
    }
  }, [defaultEventDuration, siteSettingsState, serverSyncDisabled])

  const selection = useCatalogSelection('work')
  const labels = {
    work: 'Рабочее пространство',
    style: 'Внешний вид',
    sync: 'Синхронизация',
  }
  const timeZone = siteSettingsState?.timeZone ?? 'Asia/Krasnoyarsk'
  const zoneLabel =
    TIME_ZONE_OPTIONS.find((item) => item.value === timeZone)?.name || timeZone
  const list = (
    <div className={css.group}>
      <CatalogRow
        name={labels.work}
        description={`${workItemTerms.pluralCapitalized} · ${zoneLabel}`}
        icon="work"
        active={selection.key === 'work'}
        onClick={() => selection.select('work')}
      />
      <CatalogRow
        name={labels.style}
        description={darkTheme ? 'Тёмная тема' : 'Светлая тема'}
        icon="sun"
        active={selection.key === 'style'}
        onClick={() => selection.select('style')}
      />
      <CatalogRow
        name={labels.sync}
        description={
          serverSyncDisabled ? 'Только на устройстве' : 'Локально и в облаке'
        }
        icon="sync"
        active={selection.key === 'sync'}
        onClick={() => selection.select('sync')}
      />
    </div>
  )
  return (
    <CatalogWorkspace
      selection={selection}
      title={labels[selection.key]}
      list={list}
    >
      <h2 className={css.title}>{labels[selection.key]}</h2>
      {selection.key === 'work' && (
        <>
          <ComboBox
            label="Стартовая страница"
            help="Открывается при новом запуске Ведело в этом браузере. После сворачивания вы вернётесь на прежнюю страницу."
            items={cabinetStartOptions(workItemTerms)}
            value={startPage}
            onChange={saveStartPage}
            disabled={!startCookieName}
            fullWidth
            noMargin
          />
          {canEditActivity && (
            <LabeledContainer label="Сфера деятельности" noMargin>
              <div className="flex w-full flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 text-sm break-words">
                  {activityProfile.otherDescription ||
                    (activityProfile.preset
                      ? getOnboardingPreset(activityProfile.preset).title
                      : 'Не указана')}
                </span>
                <AppButton
                  variant="secondary"
                  onClick={() => setShowActivityEditor(true)}
                >
                  {activityProfile.preset ? 'Изменить сферу' : 'Указать сферу'}
                </AppButton>
              </div>
            </LabeledContainer>
          )}
          {showActivityEditor && canEditActivity && (
            <ActivityProfileDialog
              profile={activityProfile}
              onDismiss={() => setShowActivityEditor(false)}
            />
          )}
          <ComboBox
            label="Как называть основную работу"
            help={fieldHelp['settings.terminology']}
            items={PRIMARY_ENTITY_TERMINOLOGY_OPTIONS}
            value={customSettings?.primaryEntityTerminology ?? 'auto'}
            onChange={(value) =>
              saveSiteSettingsPatch({
                custom: {
                  primaryEntityTerminology: value,
                },
              })
            }
            fullWidth
            noMargin
          />
          <MutedText className="text-gray-500">
            Сейчас в кабинете — «{workItemTerms.pluralCapitalized}». Авторежим
            использует выбранную в мастере сферу работы.
          </MutedText>
          <ComboBox
            label="Часовой пояс"
            help={fieldHelp['settings.timeZone']}
            items={TIME_ZONE_OPTIONS}
            value={siteSettingsState?.timeZone ?? 'Asia/Krasnoyarsk'}
            onChange={(value) => saveSiteSettingsPatch({ timeZone: value })}
            fullWidth
            noMargin
          />
          <InputDuration
            label={`Стандартная длительность ${workItemTerms.genitive}`}
            help={fieldHelp['settings.defaultDuration']}
            min={15}
            max={1440}
            value={defaultEventDuration}
            onChange={setDefaultEventDuration}
            noMargin
          />
          <CatalogHeading>
            Работа с {workItemTerms.pluralInstrumental}
          </CatalogHeading>
          <LabeledContainer label="Типы клиентов" noMargin>
            <div className="flex items-center justify-between gap-3">
              <MutedText>Общий список типов клиентов организации</MutedText>
              <IconActionButton
                icon={faPencilAlt}
                variant="warning"
                title="Редактировать типы клиентов"
                onClick={() => modals.settings.clientTypes()}
              />
            </div>
          </LabeledContainer>
          <LabeledContainer label="Передача заказов коллеге" noMargin>
            <div className="flex flex-col gap-2">
              <IconCheckBox
                checked={
                  customSettings?.[SHOW_COLLEAGUE_TRANSFER_FIELDS_KEY] === true
                }
                onClick={() =>
                  saveSiteSettingsPatch({
                    custom: {
                      [SHOW_COLLEAGUE_TRANSFER_FIELDS_KEY]:
                        customSettings?.[SHOW_COLLEAGUE_TRANSFER_FIELDS_KEY] !==
                        true,
                    },
                  })
                }
                label="Иногда передаю заказ коллеге"
                checkedIconColor={checkBoxColors.checked}
                uncheckedIconColor={checkBoxColors.unchecked}
              />
              <MutedText className="text-gray-500">
                Если включено, в редакторе заявки появятся поля «Передано
                коллеге» и выбор коллеги. Если выключено, эти поля скрыты и
                новые карточки ведутся как ваши собственные заказы.
              </MutedText>
            </div>
          </LabeledContainer>
          <CatalogHeading>Быстрый доступ</CatalogHeading>
          <div className={css.group}>
            <CatalogRow
              name="Мои услуги"
              description="Цены и группы"
              icon="work"
              href="/cabinet/services"
            />
            <CatalogRow
              name="Списки"
              description="Типы клиентов, города и события"
              icon="listing"
              href="/cabinet/lists"
            />
          </div>
          <LabeledContainer label="Начало работы" noMargin>
            <div className="flex w-full flex-col gap-3">
              <MutedText className="text-gray-500">
                Обновите основные данные или попробуйте работу с заявкой на
                учебном примере.
              </MutedText>
              <div className="flex flex-wrap gap-2">
                <AppButton
                  variant="secondary"
                  className="min-h-11 cursor-pointer"
                  onClick={() => modals.user?.firstRunWizard?.()}
                >
                  Открыть мастер настройки
                </AppButton>
                <AppButton
                  variant="secondary"
                  className="min-h-11 cursor-pointer"
                  onClick={() => modals.user?.firstRunTour?.()}
                >
                  Первые шаги в Ведело
                </AppButton>
              </div>
            </div>
          </LabeledContainer>
        </>
      )}
      {selection.key === 'style' && (
        <>
          <div className={css.box}>
            <IconCheckBox
              label="Темная тема"
              checked={darkTheme}
              onClick={() => {
                const nextValue = !darkTheme
                setDarkTheme(nextValue)
                localStorage.setItem('theme', nextValue ? 'dark' : 'light')
                document.body.classList.toggle('theme-dark', nextValue)
              }}
              checkedIconColor={checkBoxColors.checked}
              uncheckedIconColor={checkBoxColors.unchecked}
              noMargin
            />
          </div>
          {canChooseEventForm(user) && (
            <ComboBox
              label={`Форма создания и редактирования ${workItemTerms.genitive}`}
              help={fieldHelp['settings.eventForm']}
              items={EVENT_FORM_VARIANT_OPTIONS}
              value={resolveEventFormVariant(user, siteSettingsState)}
              onChange={(value) =>
                saveSiteSettingsPatch({ custom: { eventFormVariant: value } })
              }
              fullWidth
              noMargin
            />
          )}
        </>
      )}
      {selection.key === 'sync' && (
        <>
          <div className={css.group}>
            <CatalogRow
              icon="sync"
              name="Режим"
              description={
                serverSyncDisabled
                  ? 'Данные остаются в этом браузере'
                  : 'Изменения отправляются на сервер'
              }
            />
            <CatalogRow
              icon="clock"
              name="Ожидают синхронизации"
              description="Текущий кабинет"
              badge={syncQueue?.waiting ?? 0}
            />
            <CatalogRow
              icon="history"
              name="Старые изменения на устройстве"
              badge={syncQueue?.legacyCount ?? 0}
            />
          </div>
          {syncQueue?.legacyCount > 0 && (
            <Notice tone="warning">
              Эти изменения не привязаны к кабинету и не отправляются на сервер.
              Сначала проверьте, сохранились ли данные в кабинете.
            </Notice>
          )}
          {canReviewLegacy && syncQueue?.legacyRows.length > 0 && (
            <>
              <CatalogHeading>Разбор старых изменений</CatalogHeading>
              <ul className={`${css.group} list-none`}>
                {syncQueue.legacyRows.map((row, index) => {
                  const date = row.time === null ? 'Дата неизвестна' : SYNC_DATE_FORMAT.format(row.time)
                  const action = `${row.action} · ${legacyCategories[row.category]}`
                  return (
                    <li key={index} className={`${css.row} flex-wrap`}>
                      <span className={css.copy}>
                        <strong>{action}</strong>
                        <small>{date}</small>
                      </span>
                      <AppButton
                        variant="secondary"
                        size="sm"
                        className="min-h-10 shrink-0 cursor-pointer"
                        aria-label={`Удалить с устройства: ${action}, ${date}`}
                        onClick={() => confirmLegacyRemoval(row, `${action} · ${date}`)}
                      >
                        Удалить с устройства
                      </AppButton>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
          {canReviewLegacy && legacyDeleteError?.ownerKey === syncOwnerKey && (
            <Notice tone="error" role="alert">{legacyDeleteError.message}</Notice>
          )}
          {loggedUserActiveRole?.dev && (
            <LabeledContainer label="Конфиденциальность" noMargin>
              <div className="flex w-full flex-col gap-3">
                <IconCheckBox
                  label="Отключить синхронизацию с сервером"
                  checked={serverSyncDisabled}
                  onClick={async () => {
                    const nextValue = !serverSyncDisabled
                    writeServerSyncDisabledToStorage(nextValue)
                    const patch = {
                      custom: {
                        ...(siteSettingsState?.custom ?? {}),
                        disableServerSync: nextValue,
                      },
                    }
                    if (nextValue) {
                      setSiteSettings(
                        mergeSiteSettingsPatch(siteSettingsState, patch)
                      )
                      return
                    }
                    await saveSiteSettingsPatch(patch, true)
                  }}
                  checkedIconColor={checkBoxColors.checked}
                  uncheckedIconColor={checkBoxColors.unchecked}
                  noMargin
                />
                <MutedText className="text-gray-500">
                  {serverSyncDisabled
                    ? 'Серверная синхронизация отключена: изменения сохраняются только локально на этом устройстве.'
                    : 'Серверная синхронизация включена: изменения сохраняются в облаке и доступны на других устройствах.'}
                </MutedText>
                {!serverSyncDisabled && (
                  <div className="flex flex-wrap justify-end">
                    <AppButton
                      variant="secondary"
                      className="min-h-10"
                      onClick={() => {
                        if (typeof window === 'undefined') return
                        window.dispatchEvent(
                          new CustomEvent(SERVER_SYNC_FLUSH_NOW_EVENT)
                        )
                      }}
                      disabled={!syncQueue?.waiting}
                    >
                      Синхронизировать сейчас
                    </AppButton>
                  </div>
                )}
              </div>
            </LabeledContainer>
          )}
          <CatalogHeading>Копия данных</CatalogHeading>
          <div className={css.group}>
            <CatalogRow
              icon="document"
              name="Импорт и экспорт"
              description="Загрузить или выгрузить таблицу"
              href="/cabinet/import"
            />
            <CatalogRow
              icon="link"
              name="Интеграции"
              href="/cabinet/integrations"
            />
          </div>
        </>
      )}
    </CatalogWorkspace>
  )
}

export default SettingsContent
