import fieldHelp from '@helpers/fieldHelp.json'
import {
  isValidAvitoContactUrl,
  normalizeAvitoContactUrl,
} from '@helpers/avitoContact.mjs'
import FieldHelp from '@components/FieldHelp'
import AppButton from '@components/AppButton'
import ErrorsList from '@components/ErrorsList'
import DateInput from '@components/DateInput'
import FormWrapper from '@components/FormWrapper'
import CheckBox from '@components/CheckBox'
import DocumentsEditor from '@components/DocumentsEditor'
import Input from '@components/Input'
import InputWrapper from '@components/InputWrapper'
import CabinetIcon from '@components/CabinetIcon'
import Notice from '@components/Notice'
import PhoneInput from '@components/PhoneInput'
import contacts from '@components/ContactFields.module.css'
import Textarea from '@components/Textarea'
import { DEFAULT_CLIENT } from '@helpers/constants'
import ClientTypeField from '@components/ClientTypeField'
import { getCustomValue } from '@helpers/customSettings'
import getPersonFullName from '@helpers/getPersonFullName'
import {
  isValidMaxContact,
  normalizeMaxContactInput,
} from '@helpers/maxContact'
import { faChevronDown } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  normalizeInstagramInput,
  normalizeTelegramInput,
  normalizeTelegramPhoneInput,
  normalizeVkInput,
} from '@helpers/socialInput'
import useErrors from '@helpers/useErrors'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
import { modalsFuncAtom } from '@state/atoms'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import useRadistAccess from '@helpers/useRadistAccess'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAtomValue } from 'jotai'
import { useClientQuery, useClientsQuery } from '@helpers/useClientsQuery'

const ClientSection = ({ title, icon, count, invalid, children, help }) => {
  const section = useRef(null)
  useEffect(() => {
    if (invalid && section.current) section.current.open = true
  }, [invalid])
  return (
    <details
      ref={section}
      className="group mt-3 rounded-2xl border border-[var(--cabinet-divider)] bg-[var(--cabinet-surface)]"
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-2xl px-3 py-2 text-sm font-semibold text-[var(--cabinet-ink)] hover:bg-[var(--cabinet-paper)] focus-visible:outline-2 focus-visible:outline-[var(--cabinet-primary)]">
        <CabinetIcon
          name={icon}
          size={18}
          className="shrink-0 text-[var(--cabinet-accent)]"
        />
        <span className="min-w-0 flex-1">{title}</span>
        {count > 0 && (
          <span className="text-[var(--cabinet-muted)]">{count}</span>
        )}
        <CabinetIcon name="down" size={16} className="group-open:rotate-180" />
      </summary>
      <div className="border-t border-[var(--cabinet-divider)] px-3 pt-1 pb-3">
        {help && (
          <div className="flex justify-end">
            <FieldHelp text={help} label={title} />
          </div>
        )}
        {children}
      </div>
    </details>
  )
}

const CONTACT_CHANNELS = [
  { value: '', name: 'Не выбран' },
  { value: 'phone', name: 'Телефон' },
  { value: 'telegram', name: 'Telegram' },
  { value: 'whatsapp', name: 'WhatsApp' },
  { value: 'max', name: 'MAX' },
  { value: 'avito', name: 'Avito (beta)' },
  { value: 'vk', name: 'VK' },
  { value: 'other', name: 'Другое' },
]

const createSignificantDate = () => ({
  title: '',
  date: null,
  comment: '',
})

const normalizeSignificantDates = (items) =>
  (Array.isArray(items) ? items : [])
    .map((item) => ({
      title: String(item?.title ?? '').trim(),
      date: item?.date || null,
      comment: String(item?.comment ?? '').trim(),
    }))
    .filter((item) => item.title || item.date || item.comment)

const getRequisitesSummary = ({
  legalName,
  inn,
  kpp,
  ogrn,
  bankName,
  bik,
  checkingAccount,
  correspondentAccount,
  legalAddress,
}) => {
  const items = [
    { label: 'Наименование', value: legalName },
    { label: 'ИНН', value: inn },
    { label: 'КПП', value: kpp },
    { label: 'ОГРН', value: ogrn },
    { label: 'Банк', value: bankName },
    { label: 'БИК', value: bik },
    { label: 'Р/с', value: checkingAccount },
    { label: 'К/с', value: correspondentAccount },
    { label: 'Адрес', value: legalAddress },
  ]
    .map((item) => ({
      ...item,
      value: String(item.value ?? '').trim(),
    }))
    .filter((item) => item.value)

  if (!items.length) return 'Реквизиты не заполнены'

  const visibleItems = items.slice(0, 3)
  const summary = visibleItems
    .map((item) => `${item.label}: ${item.value}`)
    .join(', ')
  const hiddenCount = items.length - visibleItems.length

  return hiddenCount > 0 ? `${summary} +${hiddenCount}` : summary
}

const clientFunc = (clientId, clone = false, onSuccess, options = {}) => {
  const ClientModal = (props) => {
    const { data: clients = [] } = useClientsQuery()
    const initialClient = useMemo(
      () => clients.find((item) => item._id === clientId),
      [clients]
    )
    const query = useClientQuery(clientId, initialClient)
    const client = clientId
      ? (query.data ?? initialClient)
      : options.initialClientDraft
    const waiting = Boolean(clientId) && client?._id !== clientId
    const { setDisableConfirm, setOnConfirmFunc } = props
    useEffect(() => {
      if (waiting) {
        setDisableConfirm(true)
        setOnConfirmFunc(undefined)
      }
    }, [waiting, setDisableConfirm, setOnConfirmFunc])

    if (waiting) {
      if (query.isPending || query.isFetching)
        return <Notice role="status">Загружаем клиента…</Notice>
      return (
        <Notice tone="error" role="alert">
          {query.isError
            ? 'Не удалось загрузить клиента.'
            : 'Клиент недоступен.'}
          <AppButton variant="ghost" onClick={() => query.refetch()}>
            Повторить
          </AppButton>
        </Notice>
      )
    }

    // Поля получают значения один раз. Фоновое обновление не сбрасывает правки.
    return <ClientEditor {...props} client={client} clients={clients} />
  }

  const ClientEditor = ({
    client,
    clients,
    closeModal,
    setOnConfirmFunc,
    setOnDeclineFunc,
    setOnShowOnCloseConfirmDialog,
    setDisableConfirm,
    setDisableDecline,
  }) => {
    const setClient = useAtomValue(itemsFuncAtom).client.set
    const modalsFunc = useAtomValue(modalsFuncAtom)
    const loggedUser = useAtomValue(loggedUserAtom)
    const checkRadist = useRadistAccess(loggedUser)
    const siteSettings = useAtomValue(siteSettingsAtom)
    const tariffs = useAtomValue(tariffsAtom)

    const [fullName, setFullName] = useState(
      getPersonFullName(client ?? DEFAULT_CLIENT)
    )
    const [phone, setPhone] = useState(
      client?.phone ?? options?.initialPhone ?? DEFAULT_CLIENT.phone
    )
    const [email, setEmail] = useState(client?.email ?? '')
    const [whatsapp, setWhatsapp] = useState(
      client?.whatsapp ?? DEFAULT_CLIENT.whatsapp
    )
    const [telegram, setTelegram] = useState(
      client?.telegram ?? DEFAULT_CLIENT.telegram
    )
    const [telegramPhone, setTelegramPhone] = useState(
      client?.telegramPhone ?? null
    )
    const [instagram, setInstagram] = useState(
      client?.instagram ?? DEFAULT_CLIENT.instagram
    )
    const [vk, setVk] = useState(client?.vk ?? DEFAULT_CLIENT.vk)
    const [max, setMax] = useState(client?.max ?? DEFAULT_CLIENT.max)
    const [avitoUrl, setAvitoUrl] = useState(client?.avitoUrl ?? '')
    const [preferredContactChannel, setPreferredContactChannel] = useState(
      client?.preferredContactChannel ?? DEFAULT_CLIENT.preferredContactChannel
    )
    const [preferredContactChannelOther, setPreferredContactChannelOther] =
      useState(
        client?.preferredContactChannelOther ??
          DEFAULT_CLIENT.preferredContactChannelOther
      )
    const [messengerPushMuted, setMessengerPushMuted] = useState(
      client?.messengerPushMuted ?? DEFAULT_CLIENT.messengerPushMuted
    )
    const [comment, setComment] = useState(
      client?.comment ?? DEFAULT_CLIENT.comment
    )
    const [significantDates, setSignificantDates] = useState(() =>
      normalizeSignificantDates(
        client?.significantDates ?? DEFAULT_CLIENT.significantDates
      )
    )
    const [clientType, setClientType] = useState(
      client?.clientType ?? DEFAULT_CLIENT.clientType
    )
    const [legalName, setLegalName] = useState(
      client?.legalName ?? DEFAULT_CLIENT.legalName
    )
    const [inn, setInn] = useState(client?.inn ?? DEFAULT_CLIENT.inn)
    const [kpp, setKpp] = useState(client?.kpp ?? DEFAULT_CLIENT.kpp)
    const [ogrn, setOgrn] = useState(client?.ogrn ?? DEFAULT_CLIENT.ogrn)
    const [bankName, setBankName] = useState(
      client?.bankName ?? DEFAULT_CLIENT.bankName
    )
    const [bik, setBik] = useState(client?.bik ?? DEFAULT_CLIENT.bik)
    const [checkingAccount, setCheckingAccount] = useState(
      client?.checkingAccount ?? DEFAULT_CLIENT.checkingAccount
    )
    const [correspondentAccount, setCorrespondentAccount] = useState(
      client?.correspondentAccount ?? DEFAULT_CLIENT.correspondentAccount
    )
    const [legalAddress, setLegalAddress] = useState(
      client?.legalAddress ?? DEFAULT_CLIENT.legalAddress
    )
    const [isRequisitesCollapsed, setIsRequisitesCollapsed] = useState(true)
    const [errors, checkErrors, addError, removeError] = useErrors()

    const requisitesSummary = useMemo(
      () =>
        getRequisitesSummary({
          legalName,
          inn,
          kpp,
          ogrn,
          bankName,
          bik,
          checkingAccount,
          correspondentAccount,
          legalAddress,
        }),
      [
        legalName,
        inn,
        kpp,
        ogrn,
        bankName,
        bik,
        checkingAccount,
        correspondentAccount,
        legalAddress,
      ]
    )

    const enabledMessengerIntegrations = useMemo(() => {
      const custom = siteSettings?.custom ?? {}
      return [
        getCustomValue(custom, 'telegramBusinessEnabled') === true &&
          'Telegram',
        getCustomValue(custom, 'avitoEnabled') === true && 'Avito',
        getCustomValue(custom, 'vkGroupEnabled') === true && 'VK',
      ].filter(Boolean)
    }, [siteSettings?.custom])

    const showMessengerNotificationSettings =
      enabledMessengerIntegrations.length > 0
    const canUseDocuments = getUserTariffAccess(
      loggedUser,
      tariffs
    )?.allowDocuments

    const updateClientDocuments = useCallback(
      async (documents) => {
        if (!client?._id) return
        await setClient({ ...client, documents })
      },
      [client, setClient]
    )

    const normalizePhoneValue = useCallback((value) => {
      if (!value) return null
      const digits = String(value).replace(/[^\d]/g, '')
      if (digits.length < 11) return null
      const normalized = digits.slice(0, 11)
      if (normalized.startsWith('8')) return `7${normalized.slice(1)}`
      if (normalized.startsWith('7')) return normalized
      return null
    }, [])

    const isFormChanged = useMemo(
      () =>
        getPersonFullName(client ?? DEFAULT_CLIENT) !== fullName ||
        (client?.phone ?? DEFAULT_CLIENT.phone) !== phone ||
        (client?.email ?? '') !== email ||
        (client?.whatsapp ?? DEFAULT_CLIENT.whatsapp) !== whatsapp ||
        (client?.telegram ?? DEFAULT_CLIENT.telegram) !== telegram ||
        (client?.telegramPhone ?? null) !== telegramPhone ||
        (client?.instagram ?? DEFAULT_CLIENT.instagram) !== instagram ||
        (client?.vk ?? DEFAULT_CLIENT.vk) !== vk ||
        (client?.max ?? DEFAULT_CLIENT.max) !== max ||
        (client?.avitoUrl ?? '') !== avitoUrl ||
        (client?.preferredContactChannel ??
          DEFAULT_CLIENT.preferredContactChannel) !== preferredContactChannel ||
        (client?.preferredContactChannelOther ??
          DEFAULT_CLIENT.preferredContactChannelOther) !==
          preferredContactChannelOther ||
        (client?.messengerPushMuted ?? DEFAULT_CLIENT.messengerPushMuted) !==
          messengerPushMuted ||
        (client?.comment ?? DEFAULT_CLIENT.comment) !== comment ||
        JSON.stringify(
          normalizeSignificantDates(
            client?.significantDates ?? DEFAULT_CLIENT.significantDates
          )
        ) !== JSON.stringify(normalizeSignificantDates(significantDates)) ||
        (client?.clientType ?? DEFAULT_CLIENT.clientType) !== clientType ||
        (client?.legalName ?? DEFAULT_CLIENT.legalName) !== legalName ||
        (client?.inn ?? DEFAULT_CLIENT.inn) !== inn ||
        (client?.kpp ?? DEFAULT_CLIENT.kpp) !== kpp ||
        (client?.ogrn ?? DEFAULT_CLIENT.ogrn) !== ogrn ||
        (client?.bankName ?? DEFAULT_CLIENT.bankName) !== bankName ||
        (client?.bik ?? DEFAULT_CLIENT.bik) !== bik ||
        (client?.checkingAccount ?? DEFAULT_CLIENT.checkingAccount) !==
          checkingAccount ||
        (client?.correspondentAccount ??
          DEFAULT_CLIENT.correspondentAccount) !== correspondentAccount ||
        (client?.legalAddress ?? DEFAULT_CLIENT.legalAddress) !== legalAddress,
      [
        client,
        fullName,
        email,
        phone,
        whatsapp,
        telegram,
        telegramPhone,
        instagram,
        vk,
        max,
        avitoUrl,
        preferredContactChannel,
        preferredContactChannelOther,
        messengerPushMuted,
        comment,
        significantDates,
        clientType,
        legalName,
        inn,
        kpp,
        ogrn,
        bankName,
        bik,
        checkingAccount,
        correspondentAccount,
        legalAddress,
      ]
    )

    const onClickConfirm = useCallback(async () => {
      const hasContactValidationError = checkErrors({
        phoneNoRequired: phone,
        whatsapp,
      })
      let customError = false
      if (telegramPhone && !/^7\d{10}$/.test(String(telegramPhone))) {
        addError({ telegramPhone: 'Некорректно введён номер Telegram' })
        customError = true
      }
      if (!isValidAvitoContactUrl(avitoUrl)) {
        addError({
          avitoUrl: 'Укажите HTTPS-ссылку на профиль клиента на avito.ru',
        })
        customError = true
      }
      if (!fullName || !fullName.trim()) {
        addError({ firstName: 'Укажите ФИО' })
        customError = true
      }
      if (!isValidMaxContact(max)) {
        addError({
          max: 'Укажите ссылку max.ru на контакт или российский номер телефона',
        })
        customError = true
      }
      if (
        email.trim() &&
        email !== client?.email &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      ) {
        addError({ email: 'Проверьте адрес электронной почты' })
        customError = true
      }
      let hasAnyContact =
        Boolean(normalizePhoneValue(phone)) ||
        Boolean(normalizePhoneValue(whatsapp)) ||
        Boolean(email.trim()) ||
        Boolean(String(telegram || '').trim()) ||
        Boolean(telegramPhone) ||
        Boolean(String(instagram || '').trim()) ||
        Boolean(String(vk || '').trim()) ||
        Boolean(String(max || '').trim()) ||
        Boolean(avitoUrl.trim())
      // Подключённый чат — самостоятельный способ связи, даже без ссылки на профиль.
      // Не доверяем одному полю приоритета и не переносим чужой чат в копию.
      if (!hasAnyContact && !clone && clientId && client?._id === clientId) {
        try {
          const response = await fetch(
            `/api/clients/${clientId}/messenger?summary=1${checkRadist ? '' : '&provider=avito'}`,
            { cache: 'no-store' }
          )
          const result = await response.json()
          if (!response.ok || !result?.success || !Array.isArray(result.data?.conversations)) {
            throw new Error('Нет данных о переписке')
          }
          hasAnyContact = result.data.conversations.some(
            (chat) => (chat.provider === 'avito' || (checkRadist && chat.provider === 'radist')) &&
              chat.clientId === clientId && chat._id
          )
        } catch {
          addError({ phone: 'Не удалось проверить чат клиента. Повторите сохранение.' })
          return
        }
      }
      if (!hasAnyContact) {
        addError({
          phone:
            'Укажите хотя бы один контакт: телефон, WhatsApp, email, Telegram, Instagram, VK, MAX или Avito',
        })
        customError = true
      }
      if (!hasContactValidationError && !customError) {
        const normalizedPhone = normalizePhoneValue(phone)
        if (normalizedPhone) {
          const existedClient = clients.find(
            (item) =>
              item?.phone &&
              normalizePhoneValue(item.phone) === normalizedPhone &&
              item._id !== client?._id
          )
          if (existedClient) {
            const existingName = getPersonFullName(existedClient, {
              fallback: 'Без имени',
            })
            if (typeof onSuccess === 'function') {
              modalsFunc.add({
                title: 'Клиент уже существует',
                text: `Клиент с таким номером телефона уже существует: ${existingName}.\n\nВы можете выбрать существующего клиента.`,
                confirmButtonName: 'Выбрать клиента',
                declineButtonName: 'Закрыть',
                onConfirm: () => {
                  onSuccess(existedClient)
                  closeModal()
                },
              })
            } else {
              modalsFunc.add({
                title: 'Клиент уже существует',
                text: `Клиент с таким номером телефона уже существует: ${existingName}.\n\nСоздать клиента с этим номером нельзя.`,
                confirmButtonName: 'Понятно',
                onConfirm: true,
                showDecline: false,
              })
            }
            return
          }
        }
        const result = await setClient(
          {
            _id: client?._id,
            firstName: fullName.trim(),
            secondName: '',
            thirdName: '',
            phone: phone ?? null,
            email: email.trim(),
            whatsapp: whatsapp ?? null,
            telegram: telegram.trim(),
            telegramPhone: telegramPhone ?? null,
            instagram: instagram.trim(),
            vk: vk.trim(),
            max: normalizeMaxContactInput(max),
            avitoUrl: normalizeAvitoContactUrl(avitoUrl),
            preferredContactChannel,
            preferredContactChannelOther:
              preferredContactChannel === 'other'
                ? preferredContactChannelOther.trim()
                : '',
            messengerPushMuted,
            comment: comment.trim(),
            significantDates: normalizeSignificantDates(significantDates),
            clientType,
            legalName: legalName.trim(),
            inn: inn.trim(),
            kpp: kpp.trim(),
            ogrn: ogrn.trim(),
            bankName: bankName.trim(),
            bik: bik.trim(),
            checkingAccount: checkingAccount.trim(),
            correspondentAccount: correspondentAccount.trim(),
            legalAddress: legalAddress.trim(),
          },
          clone
        )
        if (result && typeof onSuccess === 'function') onSuccess(result)
        closeModal()
      }
    }, [
      addError,
      checkErrors,
      checkRadist,
      client?._id,
      email,
      client?.email,
      closeModal,
      fullName,
      phone,
      whatsapp,
      telegram,
      telegramPhone,
      instagram,
      vk,
      max,
      avitoUrl,
      preferredContactChannel,
      preferredContactChannelOther,
      messengerPushMuted,
      comment,
      significantDates,
      setClient,
      clientType,
      clients,
      modalsFunc,
      normalizePhoneValue,
      legalName,
      inn,
      kpp,
      ogrn,
      bankName,
      bik,
      checkingAccount,
      correspondentAccount,
      legalAddress,
    ])

    const onClickConfirmRef = useRef(onClickConfirm)

    useEffect(() => {
      onClickConfirmRef.current = onClickConfirm
    }, [onClickConfirm])

    const handleCheckPhone = () => {
      removeError('phone')
      const normalizedPhone = normalizePhoneValue(phone)
      if (!normalizedPhone) {
        addError({ phone: 'Укажите корректный номер телефона' })
        return
      }

      const existingClient = clients.find(
        (item) =>
          item?.phone &&
          normalizePhoneValue(item.phone) === normalizedPhone &&
          item._id !== client?._id
      )

      if (!existingClient) {
        addError({ phone: 'Клиент с таким номером не найден' })
        return
      }

      if (typeof onSuccess === 'function') {
        const confirmed = window.confirm(
          `Найден клиент: ${getPersonFullName(existingClient, {
            fallback: 'Без имени',
          })}. Выбрать его?`
        )
        if (confirmed) {
          onSuccess(existingClient)
          closeModal()
        }
        return
      }

      addError({ phone: 'Клиент с таким номером уже существует' })
    }

    const updateSignificantDate = (index, patch) => {
      setSignificantDates((prev) =>
        prev.map((item, itemIndex) =>
          itemIndex === index ? { ...item, ...patch } : item
        )
      )
    }

    const addSignificantDate = () => {
      setSignificantDates((prev) => [...prev, createSignificantDate()])
    }

    const removeSignificantDate = (index) => {
      setSignificantDates((prev) =>
        prev.filter((item, itemIndex) => itemIndex !== index)
      )
    }

    useEffect(() => {
      setOnShowOnCloseConfirmDialog(isFormChanged)
      setDisableConfirm(!isFormChanged)
      setOnConfirmFunc(
        isFormChanged ? () => onClickConfirmRef.current() : undefined
      )
    }, [
      setDisableConfirm,
      setOnConfirmFunc,
      setOnShowOnCloseConfirmDialog,
      isFormChanged,
    ])

    return (
      <FormWrapper className="mx-auto max-w-2xl">
        <Input
          label="ФИО"
          value={fullName}
          onChange={(value) => {
            removeError('firstName')
            setFullName(value)
          }}
          required
          error={errors.firstName}
        />
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <PhoneInput
            label="Телефон"
            value={phone}
            onChange={(value) => {
              removeError('phone')
              setPhone(value)
            }}
            error={errors.phone}
            className="min-w-0 flex-[1_1_16rem]"
            noMargin
            copyPasteButtons
          />
          <AppButton
            variant="secondary"
            size="sm"
            className="ml-auto min-h-10 !rounded-xl !shadow-none"
            onClick={handleCheckPhone}
          >
            Проверить
          </AppButton>
        </div>
        <ClientSection
          title="Другие способы связи"
          icon="chat"
          invalid={
            errors.whatsapp ||
            errors.telegramPhone ||
            errors.max ||
            errors.avitoUrl ||
            errors.email
          }
          count={
            [
              whatsapp,
              telegram,
              telegramPhone,
              instagram,
              vk,
              max,
              avitoUrl,
              email,
            ].filter(Boolean).length
          }
        >
          <div className={contacts.fields}>
            <PhoneInput
              label="WhatsApp"
              value={whatsapp}
              onChange={(value) => {
                removeError('phone')
                removeError('whatsapp')
                setWhatsapp(value)
              }}
              error={errors.whatsapp}
              className="w-full"
              smallMargin
              copyPasteButtons
            />
            <Input
              label="Telegram"
              help="Имя пользователя, например username. Полный номер автоматически переносится в поле «Telegram — телефон». Наличие контакта само по себе не привязывает переписку бота."
              value={telegram}
              onChange={(value) => {
                removeError('phone')
                const phoneContact = normalizeTelegramPhoneInput(value)
                if (phoneContact) {
                  removeError('telegramPhone')
                  setTelegramPhone(Number(phoneContact))
                  setTelegram((current) =>
                    /^[+\d\s().\-‐‑‒–—]*$/u.test(current) ? '' : current
                  )
                } else {
                  setTelegram(value)
                }
              }}
              className="w-full"
              smallMargin
              copyPasteButtons
              normalizePastedValue={normalizeTelegramInput}
            />
            <PhoneInput
              label="Telegram — телефон"
              value={telegramPhone}
              onChange={(value) => {
                removeError('phone')
                removeError('telegramPhone')
                setTelegramPhone(value)
              }}
              error={errors.telegramPhone}
              className="w-full"
              smallMargin
              copyPasteButtons
            />
            <Input
              label="Instagram"
              value={instagram}
              onChange={(value) => {
                removeError('phone')
                setInstagram(value)
              }}
              className="w-full"
              smallMargin
              copyPasteButtons
              normalizePastedValue={normalizeInstagramInput}
            />
            <Input
              label="VK"
              value={vk}
              onChange={(value) => {
                removeError('phone')
                setVk(value)
              }}
              className="w-full"
              smallMargin
              copyPasteButtons
              normalizePastedValue={normalizeVkInput}
            />
            <Input
              label="MAX"
              value={max}
              onChange={(value) => {
                removeError('phone')
                removeError('max')
                setMax(value)
              }}
              error={errors.max}
              showErrorText
              className="w-full"
              smallMargin
              copyPasteButtons
              normalizePastedValue={normalizeMaxContactInput}
              placeholder="Ссылка max.ru или +7 999 123-45-67"
              maxLength={500}
            />
            <Input
              label="Avito (beta)"
              ariaLabel="Avito (beta)"
              help="Ссылка на профиль клиента на Avito. Кнопка в контактах откроет профиль; переписка через интеграцию остаётся в чате Ведело."
              value={avitoUrl}
              onChange={(value) => {
                removeError('phone')
                removeError('avitoUrl')
                setAvitoUrl(value)
              }}
              error={errors.avitoUrl}
              showErrorText
              className="w-full"
              smallMargin
              copyPasteButtons
              placeholder="https://www.avito.ru/user/…/profile"
              maxLength={2000}
            />
            <Input
              label="Email"
              value={email}
              onChange={(value) => {
                removeError('phone')
                removeError('email')
                setEmail(value)
              }}
              error={errors.email}
              maxLength={254}
              smallMargin
              copyPasteButtons
            />
          </div>
        </ClientSection>
        <InputWrapper
          label="Приоритетный канал"
          help={fieldHelp['client.preferredChannel']}
        >
          <select
            aria-label="Приоритетный канал"
            value={preferredContactChannel}
            onChange={(event) => setPreferredContactChannel(event.target.value)}
            className="min-h-11 w-full cursor-pointer rounded-xl bg-transparent px-2 text-[var(--cabinet-ink)] outline-none"
          >
            {CONTACT_CHANNELS.map((item) => (
              <option
                className="bg-[var(--cabinet-surface)]"
                key={item.value}
                value={item.value}
              >
                {item.name}
              </option>
            ))}
          </select>
        </InputWrapper>
        {preferredContactChannel === 'other' && (
          <Input
            label="Другой канал связи"
            value={preferredContactChannelOther}
            onChange={setPreferredContactChannelOther}
            maxLength={100}
          />
        )}
        <Textarea
          label="Комментарий"
          help={fieldHelp['client.comment']}
          value={comment}
          onChange={(value) => setComment(value.slice(0, 2000))}
          rows={2}
          inputClassName="min-h-16 resize-y bg-transparent"
        />
        <ClientTypeField value={clientType} onChange={setClientType} />
        <ClientSection
          title="Значимые даты"
          icon="date"
          count={significantDates.length}
          help={fieldHelp['client.significantDates']}
        >
          <div className="flex flex-col gap-3">
            {significantDates.map((item, index) => (
              <div
                key={index}
                className="rounded-xl border border-[var(--cabinet-divider)] bg-[var(--cabinet-paper)] p-3"
              >
                <div className="grid gap-0 sm:grid-cols-[1fr_auto] sm:gap-3">
                  <Input
                    label="Название"
                    value={item.title}
                    onChange={(value) =>
                      updateSignificantDate(index, {
                        title: value.slice(0, 100),
                      })
                    }
                    className="w-full"
                    smallMargin
                  />
                  <DateInput
                    label="Дата"
                    value={item.date}
                    onChange={(value) =>
                      updateSignificantDate(index, { date: value })
                    }
                    className="w-full sm:w-48"
                    smallMargin
                  />
                </div>
                <Textarea
                  label="Комментарий"
                  value={item.comment}
                  onChange={(value) =>
                    updateSignificantDate(index, {
                      comment: value.slice(0, 500),
                    })
                  }
                  rows={2}
                  smallMargin
                  inputClassName="min-h-16 resize-y bg-transparent"
                />
                <AppButton
                  variant="ghost"
                  className="mt-2 min-h-10"
                  onClick={() => removeSignificantDate(index)}
                >
                  Удалить дату
                </AppButton>
              </div>
            ))}
            <AppButton
              variant="secondary"
              className="min-h-10 w-fit"
              onClick={addSignificantDate}
            >
              Добавить дату
            </AppButton>
          </div>
        </ClientSection>
        {client?._id && !clone ? (
          <ClientSection
            title="Файлы и документы"
            icon="attachment"
            count={canUseDocuments ? client.documents?.length : undefined}
          >
            {canUseDocuments ? (
              <DocumentsEditor
                showHeading={false}
                help={fieldHelp['documents.client']}
                documents={client.documents ?? []}
                onChange={updateClientDocuments}
                entityType="clients"
                entityId={client._id}
                entityLabel="клиента"
                maxVisible={3}
                noMargin
              />
            ) : (
              <Notice tone="warning" className="rounded-md">
                Файлы и документы недоступны на текущем тарифе.
              </Notice>
            )}
          </ClientSection>
        ) : null}
        <div className="relative mt-4 mb-1 overflow-hidden rounded-2xl border border-[var(--cabinet-divider)] bg-[var(--cabinet-surface)]">
          <div className="absolute top-2 right-9">
            <FieldHelp
              text={fieldHelp['client.requisites']}
              label="Реквизиты для договора"
            />
          </div>
          <button
            type="button"
            className="flex w-full cursor-pointer items-center gap-3 px-3 py-3 pr-16 text-left transition hover:bg-[var(--cabinet-paper)]"
            onClick={() => setIsRequisitesCollapsed((value) => !value)}
            aria-expanded={!isRequisitesCollapsed}
          >
            <div className="min-w-0 flex-1">
              <div className="text-general text-sm font-semibold">
                Реквизиты для договора
              </div>
              {isRequisitesCollapsed && (
                <div className="mt-0.5 truncate text-sm text-gray-500">
                  {requisitesSummary}
                </div>
              )}
            </div>
            <FontAwesomeIcon
              icon={faChevronDown}
              className={`h-4 w-4 shrink-0 text-gray-500 transition-transform ${
                isRequisitesCollapsed ? '' : 'rotate-180'
              }`}
            />
          </button>
          {!isRequisitesCollapsed && (
            <div className="border-t border-[var(--cabinet-divider)] px-2 pb-2">
              <div className="grid gap-x-3 sm:grid-cols-2">
                <Input
                  label="Наименование / ФИО"
                  help={fieldHelp['client.legalName']}
                  value={legalName}
                  onChange={setLegalName}
                  className="w-full"
                  smallMargin
                />
                <Input
                  label="ИНН"
                  value={inn}
                  onChange={setInn}
                  className="w-full"
                  smallMargin
                />
                <Input
                  label="КПП"
                  value={kpp}
                  onChange={setKpp}
                  className="w-full"
                  smallMargin
                />
                <Input
                  label="ОГРН / ОГРНИП"
                  value={ogrn}
                  onChange={setOgrn}
                  className="w-full"
                  smallMargin
                />
                <Input
                  label="Банк"
                  value={bankName}
                  onChange={setBankName}
                  className="w-full"
                  smallMargin
                />
                <Input
                  label="БИК"
                  value={bik}
                  onChange={setBik}
                  className="w-full"
                  smallMargin
                />
                <Input
                  label="Расчетный счет"
                  value={checkingAccount}
                  onChange={setCheckingAccount}
                  className="w-full"
                  smallMargin
                />
                <Input
                  label="Корр. счет"
                  value={correspondentAccount}
                  onChange={setCorrespondentAccount}
                  className="w-full"
                  smallMargin
                />
                <Input
                  label="Юридический адрес"
                  value={legalAddress}
                  onChange={setLegalAddress}
                  className="w-full sm:col-span-2"
                  smallMargin
                />
              </div>
            </div>
          )}
        </div>
        {showMessengerNotificationSettings && (
          <InputWrapper label="Уведомления из мессенджеров" paddingY fitWidth>
            <CheckBox
              checked={messengerPushMuted}
              onClick={() => setMessengerPushMuted((value) => !value)}
              label={
                <span>
                  Не присылать push по входящим сообщениям этого клиента
                  <span className="mt-1 block text-sm leading-5 text-gray-500">
                    Включено для: {enabledMessengerIntegrations.join(', ')}.
                    Сообщения останутся в переписке и в «Важном».
                  </span>
                </span>
              }
              noMargin
              wrapperClassName="items-start"
              labelClassName="text-sm text-gray-700"
            />
          </InputWrapper>
        )}
        <ErrorsList errors={errors} />
      </FormWrapper>
    )
  }

  return {
    title: clientId && !clone ? 'Изменить клиента' : 'Новый клиент',
    confirmButtonName: clientId && !clone ? 'Сохранить' : 'Создать',
    contentClassName: contacts.clientBody,
    Children: ClientModal,
  }
}

export default clientFunc
