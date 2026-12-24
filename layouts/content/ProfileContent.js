import {
  CatalogWorkspace,
  CatalogHeading,
  CatalogRow,
  CatalogAction,
  useCatalogSelection,
} from './CatalogWorkspace'
import css from './CatalogWorkspace.module.css'
import contacts from '@components/ContactFields.module.css'
import ErrorsList from '@components/ErrorsList'
import FormWrapper from '@components/FormWrapper'
import YandexProfileSection from '@components/YandexProfileSection'
import AiDiagnosticsPrivacy from '@components/AiDiagnosticsPrivacy'
import Input from '@components/Input'
import formatRecordPhone from '../cards/RecordPhone'
import InputImages from '@components/InputImages'
import PhoneInput from '@components/PhoneInput'
import compareArrays from '@helpers/compareArrays'
import getPersonFullName from '@helpers/getPersonFullName'
import { buildSingleNamePatch } from '@helpers/personName.mjs'
import { DEFAULT_USER } from '@helpers/constants'
import {
  normalizeEmailInput,
  normalizeInstagramInput,
  normalizeTelegramInput,
  normalizeVkInput,
} from '@helpers/socialInput'
import useErrors from '@helpers/useErrors'
import {
  isValidMaxContact,
  normalizeMaxContactInput,
} from '@helpers/maxContact'
import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import usersAtom from '@state/atoms/usersAtom'
import { useAtom, useAtomValue } from 'jotai'
import { useMemo, useState } from 'react'
import { modalsFuncAtom } from '@state/atoms'
import { signOut } from 'next-auth/react'
import { getServerSyncQueueCount } from '@helpers/serverSyncQueue'
import useSnackbar from '@helpers/useSnackbar'

const normalizePhone = (value) =>
  value ? String(value).replace(/[^\d]/g, '') : ''

const ProfileContent = () => {
  const selection = useCatalogSelection('contacts')
  const [loggedUser, setLoggedUser] = useAtom(loggedUserAtom)
  const users = useAtomValue(usersAtom)
  const setUser = useAtomValue(itemsFuncAtom).user.set
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const snackbar = useSnackbar()
  const [leaving, setLeaving] = useState(false)

  const [fullName, setFullName] = useState(getPersonFullName(DEFAULT_USER))

  const [email, setEmail] = useState(DEFAULT_USER.email)
  const [phone, setPhone] = useState(DEFAULT_USER.phone)
  const [whatsapp, setWhatsapp] = useState(DEFAULT_USER.whatsapp)
  const [telegram, setTelegram] = useState(DEFAULT_USER.telegram)
  const [max, setMax] = useState(DEFAULT_USER.max)
  const [instagram, setInstagram] = useState(DEFAULT_USER.instagram)
  const [vk, setVk] = useState(DEFAULT_USER.vk)
  const [images, setImages] = useState(DEFAULT_USER.images)
  const [isSaving, setIsSaving] = useState(false)

  const [errors, checkErrors, addError, removeError, clearErrors] = useErrors()

  const [previousUser, setPreviousUser] = useState(null)
  if (loggedUser && loggedUser !== previousUser) {
    setPreviousUser(loggedUser)
    setFullName(getPersonFullName(loggedUser))
    setEmail(loggedUser.email ?? DEFAULT_USER.email)
    setPhone(loggedUser.phone ?? DEFAULT_USER.phone)
    setWhatsapp(loggedUser.whatsapp ?? DEFAULT_USER.whatsapp)
    setTelegram(loggedUser.telegram ?? DEFAULT_USER.telegram)
    setMax(loggedUser.max ?? DEFAULT_USER.max)
    setInstagram(loggedUser.instagram ?? DEFAULT_USER.instagram)
    setVk(loggedUser.vk ?? DEFAULT_USER.vk)
    setImages(loggedUser.images ?? DEFAULT_USER.images)
    clearErrors()
  }

  const isFormChanged = useMemo(() => {
    if (!loggedUser) return false
    return (
      getPersonFullName(loggedUser) !== fullName ||
      (loggedUser.email ?? DEFAULT_USER.email) !== email ||
      (loggedUser.phone ?? DEFAULT_USER.phone) !== phone ||
      (loggedUser.whatsapp ?? DEFAULT_USER.whatsapp) !== whatsapp ||
      (loggedUser.telegram ?? DEFAULT_USER.telegram) !== telegram ||
      (loggedUser.max ?? DEFAULT_USER.max) !== max ||
      (loggedUser.instagram ?? DEFAULT_USER.instagram) !== instagram ||
      (loggedUser.vk ?? DEFAULT_USER.vk) !== vk ||
      !compareArrays(loggedUser.images ?? DEFAULT_USER.images, images)
    )
  }, [
    loggedUser,
    fullName,
    email,
    phone,
    whatsapp,
    telegram,
    max,
    instagram,
    vk,
    images,
  ])

  const handleSave = async () => {
    if (!loggedUser || isSaving) return
    if (!fullName.trim()) {
      addError({ firstName: 'Укажите ФИО' })
      return
    }
    const normalizedPhone = normalizePhone(phone)
    if (normalizedPhone) {
      const existedUser = users.find(
        (user) =>
          user._id !== loggedUser._id &&
          normalizePhone(user.phone) === normalizedPhone
      )
      if (existedUser) {
        addError({
          phone: 'Пользователь с таким номером телефона уже существует',
        })
        return
      }
    }

    if (
      checkErrors({
        phone,
        whatsapp,
        email,
      })
    )
      return

    if (!isValidMaxContact(max) || max.length > 512) {
      addError({ max: 'Введите ссылку MAX или номер телефона' })
      return
    }
    setIsSaving(true)
    try {
      const result = await setUser({
        _id: loggedUser._id,
        ...buildSingleNamePatch(fullName),
        email,
        phone,
        whatsapp,
        telegram,
        max: normalizeMaxContactInput(max),
        instagram,
        vk,
        images,
      })
      if (result?._id) setLoggedUser(result)
    } catch {
      addError({
        profile: 'Не удалось сохранить изменения. Повторите попытку.',
      })
    } finally {
      setIsSaving(false)
    }
  }

  if (!loggedUser) {
    return (
      <div className="px-2 text-sm text-gray-600">
        Данные пользователя не найдены.
      </div>
    )
  }

  const leaveAccount = async () => {
    setLeaving(true)
    try {
      await signOut({ callbackUrl: '/login' })
    } catch {
      setLeaving(false)
      snackbar.error('Не удалось выйти. Проверьте подключение и повторите попытку.')
    }
  }
  const requestSignOut = () => {
    if (getServerSyncQueueCount() > 0) {
      modalsFunc.confirm({
        title: 'Выйти из учётной записи?',
        text: 'Часть изменений ещё не отправлена на сервер. Лучше дождаться синхронизации перед выходом.',
        onConfirm: leaveAccount,
      })
    } else if (isFormChanged) {
      modalsFunc.confirm({ onConfirm: leaveAccount })
    } else {
      void leaveAccount()
    }
  }

  const name = getPersonFullName(loggedUser, { fallback: 'Профиль' })
  const list = (
    <>
      <div className={css.group}>
        <CatalogRow
          name={name}
          description={loggedUser.email || formatRecordPhone(loggedUser.phone)}
          avatar={name
            .split(/\s+/)
            .slice(0, 2)
            .map((part) => part[0])
            .join('')
            .toLocaleUpperCase('ru')}
        />
      </div>
      <div className={css.group}>
        <CatalogRow
          name="Контакты"
          description="Фото, ФИО, телефон и мессенджеры"
          icon="phone"
          active={selection.key === 'contacts'}
          onClick={() => selection.select('contacts')}
        />
        <CatalogRow
          name="Безопасность"
          description="Пароль и способы входа"
          icon="lock"
          active={selection.key === 'security'}
          onClick={() => selection.select('security')}
        />
        <CatalogRow
          name="Конфиденциальность ИИ"
          description="Сохранение и удаление диалогов"
          icon="lock"
          active={selection.key === 'ai-privacy'}
          onClick={() => selection.select('ai-privacy')}
        />
      </div>
      <CatalogHeading>Подписка</CatalogHeading>
      <div className={css.group}>
        <CatalogRow
          name="Выбрать тариф"
          icon="medal"
          href="/cabinet/tariff-select"
        />
        <CatalogRow
          name="Баланс и платежи"
          badge={
            loggedUser.balance != null &&
            Number.isFinite(Number(loggedUser.balance))
              ? `${Number(loggedUser.balance).toLocaleString('ru-RU')} ₽`
              : undefined
          }
          icon="wallet"
          href="/cabinet/billing-history"
        />
        <CatalogRow
          name="Пригласить друзей"
          icon="gift"
          href="/cabinet/referrals"
        />
      </div>
      <div className={css.group}>
        <CatalogRow
          name="Общие настройки"
          icon="settings"
          href="/cabinet/settings"
        />
      </div>
      {!loggedUser.impersonation?.active && (
        <CatalogAction
          icon="logout"
          tone="danger"
          disabled={leaving || isSaving}
          onClick={requestSignOut}
        >
          {leaving ? 'Выходим…' : 'Выйти из учётной записи'}
        </CatalogAction>
      )}
    </>
  )
  return (
    <CatalogWorkspace
      selection={selection}
      title={selection.key === 'contacts' ? 'Контакты' : selection.key === 'ai-privacy' ? 'Конфиденциальность ИИ' : 'Безопасность'}
      list={list}
    >
      <div hidden={selection.key !== 'contacts'} className={css.stack}>
        <div className={css.sticky}>
          <CatalogHeading
            action={
              <CatalogAction
                tone="primary"
                icon="check"
                disabled={!isFormChanged || isSaving}
                onClick={handleSave}
              >
                {isSaving ? 'Сохранение…' : 'Сохранить'}
              </CatalogAction>
            }
          >
            Контакты
          </CatalogHeading>
        </div>
        <FormWrapper className="w-full">
          <InputImages
            label="Фотографии"
            directory="users"
            images={images}
            onChange={(nextImages) => {
              removeError('images')
              setImages(nextImages)
            }}
            error={errors.images}
          />
          <Input
            label="ФИО"
            value={fullName}
            onChange={(value) => {
              removeError('firstName')
              setFullName(value)
            }}
            error={errors.firstName}
            showErrorText
            required
            fullWidth
            autoComplete="name"
          />
          <FormWrapper className={contacts.fields}>
            <PhoneInput
              label="Телефон"
              value={phone}
              onChange={setPhone}
              error={errors.phone}
              copyPasteButtons
            />
            <PhoneInput
              label="WhatsApp"
              value={whatsapp}
              onChange={setWhatsapp}
              error={errors.whatsapp}
              copyPasteButtons
            />
            <Input
              prefix="t.me/"
              label="Telegram (никнейм)"
              ariaLabel="Telegram (никнейм)"
              value={telegram}
              onChange={setTelegram}
              copyPasteButtons
              normalizePastedValue={normalizeTelegramInput}
            />
            <Input
              label="MAX"
              ariaLabel="MAX"
              placeholder="Ссылка или телефон"
              value={max}
              onChange={(value) => {
                removeError('max')
                setMax(value)
              }}
              error={errors.max}
              showErrorText
              copyPasteButtons
            />
            <Input
              prefix="instagram.com/"
              label="Instagram"
              ariaLabel="Instagram"
              value={instagram}
              onChange={setInstagram}
              copyPasteButtons
              normalizePastedValue={normalizeInstagramInput}
            />
            <Input
              prefix="vk.com/"
              label="VK"
              ariaLabel="VK"
              value={vk}
              onChange={setVk}
              copyPasteButtons
              normalizePastedValue={normalizeVkInput}
            />
            <Input
              label="Email"
              ariaLabel="Email"
              value={email}
              onChange={setEmail}
              error={errors.email}
              copyPasteButtons
              normalizePastedValue={normalizeEmailInput}
            />
          </FormWrapper>
          <ErrorsList errors={errors} />
        </FormWrapper>
      </div>
      {selection.key === 'ai-privacy' ? <AiDiagnosticsPrivacy
        key={JSON.stringify([loggedUser._id, loggedUser.tenantId, loggedUser.impersonation])}
      /> : null}
      <div hidden={selection.key !== 'security'} className={css.stack}>
        <h2 className={css.title}>Безопасность</h2>
        <div className={css.group}>
          <CatalogRow
            icon="lock"
            name="Установить / сменить пароль"
            onClick={() => modalsFunc.user?.changePassword?.()}
          />
        </div>
        {!loggedUser.impersonation?.active ? (
          <YandexProfileSection
            key={loggedUser._id}
            userId={loggedUser._id}
            confirm={modalsFunc.confirm}
          />
        ) : null}
      </div>
    </CatalogWorkspace>
  )
}

export default ProfileContent
