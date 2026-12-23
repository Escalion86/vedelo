import cn from 'classnames'
import { useAtomValue } from 'jotai'
import { Children, cloneElement, isValidElement } from 'react'

import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faEnvelope } from '@fortawesome/free-regular-svg-icons/faEnvelope'
import { faWhatsapp } from '@fortawesome/free-brands-svg-icons/faWhatsapp'
import { faViber } from '@fortawesome/free-brands-svg-icons/faViber'
import { faTelegramPlane } from '@fortawesome/free-brands-svg-icons/faTelegramPlane'
import { faInstagram } from '@fortawesome/free-brands-svg-icons/faInstagram'
import { faVk } from '@fortawesome/free-brands-svg-icons/faVk'
import { faSms } from '@fortawesome/free-solid-svg-icons/faSms'
import CabinetIcon from '@components/CabinetIcon'
import ClientChatButton from '@components/ClientChatButton'
import NovofonCallButton from '@components/NovofonCallButton'
import { getMaxContactAction } from '@helpers/maxContact'
import { normalizeAvitoContactUrl } from '@helpers/avitoContact.mjs'
import useSnackbar from '@helpers/useSnackbar'
import {
  copyTextToClipboard,
  useLongPressCopy,
} from '@helpers/useLongPressCopy'
import { modalsFuncAtom } from '@state/atoms'
import itemsFuncAtom from '@state/atoms/itemsFuncAtom'

const PHONE_COPIED = 'Номер телефона скопирован'
const LINK_COPIED = 'Ссылка скопирована'

const copyPhoneValue = (value) => {
  const digits = String(value ?? '').replace(/\D/g, '')
  if (!digits) return ''
  if (digits.length === 10) return `+7${digits}`
  if (digits.length === 11) {
    return digits.startsWith('8') ? `+7${digits.slice(1)}` : `+${digits}`
  }
  return `+${digits}`
}

const phoneCopy = (value) => {
  const phone = copyPhoneValue(value)
  return phone ? { value: phone, message: PHONE_COPIED } : null
}

const linkCopy = (url) => (url ? { value: url, message: LINK_COPIED } : null)

const emailCopy = (email) =>
  email ? { value: email, message: 'Электронная почта скопирована' } : null

const cabinetContactIcons = new Map([
  [faTelegramPlane, { name: 'send', fill: 'currentColor', color: 'var(--cabinet-info)' }],
  [faWhatsapp, { name: 'whatsapp', color: 'var(--cabinet-success)' }],
  [faSms, { name: 'chat', color: 'var(--cabinet-accent)' }],
  [faEnvelope, { name: 'mail', color: 'var(--cabinet-accent)' }],
])

const contactMenuLabels = new Map([
  [faSms, 'СМС'],
  [faWhatsapp, 'WhatsApp'],
  [faViber, 'Viber'],
  [faTelegramPlane, 'Telegram'],
  [faInstagram, 'Instagram'],
  [faVk, 'ВКонтакте'],
  [faEnvelope, 'Почта'],
])

const quickButtonClassName = 'contact-quick-button inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-primary)]/40'

const ContactMenuItem = ({ menu, label, title = label, preferred, autoFocus, tabIndex, longPressProps, onClick, children }) => (
  <menu.Item
    className={menu.itemClassName}
    autoFocus={autoFocus}
    tabIndex={tabIndex}
    aria-label={preferred ? `${label} — приоритетный канал связи` : label}
    title={title}
    data-preferred-contact={preferred ? 'true' : undefined}
    {...longPressProps}
    onClick={onClick}
  >
    {children}
    <span>{label}</span>
  </menu.Item>
)

const ContactIconBtn = ({
  cabinetIcons,
  url,
  icon,
  size = 'lg',
  className = null,
  buttonClassName = '',
  title,
  onAfterOpen,
  preferred = false,
  unconfirmed = false,
  copy = null,
  menu,
  autoFocus,
  tabIndex,
}) => {
  const { longPressProps, guardClick } = useLongPressCopy(copy)
  const cabinetIcon = cabinetIcons ? cabinetContactIcons.get(icon) : null
  const handleClick = guardClick((event) => {
    event.stopPropagation()
    window.open(url)
    onAfterOpen?.()
    menu?.onSelect()
  })
  const actionTitle = preferred
    ? `${title || 'Открыть контакт'} — приоритетный канал связи`
    : title || 'Открыть контакт'

  if (buttonClassName || menu) {
    const glyph = cabinetIcon ? (
      <CabinetIcon
        name={cabinetIcon.name}
        size={17}
        fill={cabinetIcon.fill || 'none'}
        style={{ color: unconfirmed ? 'var(--cabinet-danger)' : cabinetIcon.color }}
      />
    ) : (
      <FontAwesomeIcon className={cn('h-5 w-5', className)} icon={icon} />
    )
    if (menu) {
      return (
        <ContactMenuItem
          menu={menu}
          label={`${contactMenuLabels.get(icon)} · ${title}`}
          preferred={preferred}
          autoFocus={autoFocus}
          tabIndex={tabIndex}
          longPressProps={longPressProps}
          onClick={handleClick}
        >
          {glyph}
        </ContactMenuItem>
      )
    }
    return (
      <button
        type="button"
        className={buttonClassName}
        {...longPressProps}
        onClick={handleClick}
        aria-label={actionTitle}
        title={actionTitle}
        data-preferred-contact={preferred ? 'true' : undefined}
      >
        {glyph}
      </button>
    )
  }

  return (
    <button
      type="button"
      className="inline-flex h-6 min-w-6 cursor-pointer items-center justify-center"
      {...longPressProps}
      onClick={handleClick}
      aria-label={actionTitle}
      title={actionTitle}
      data-preferred-contact={preferred ? 'true' : undefined}
    >
      <FontAwesomeIcon
        className={cn(
          'hover:text-toxic h-6 duration-300 hover:scale-110',
          className
        )}
        icon={icon}
        size={size}
      />
    </button>
  )
}

const ContactIconBtnWithTitle = ({
  url,
  icon,
  size = 'lg',
  className = null,
  title,
  onAfterOpen,
  preferred = false,
  copy = null,
}) => {
  const { longPressProps, guardClick } = useLongPressCopy(copy)
  return (
    <button
      type="button"
      className="group flex cursor-pointer items-center gap-x-2"
      {...longPressProps}
      onClick={guardClick((event) => {
        event.stopPropagation()
        window.open(url)
        onAfterOpen?.()
      })}
      aria-label={preferred ? `${title} — приоритетный канал связи` : title}
      data-preferred-contact={preferred ? 'true' : undefined}
    >
      <span className="flex w-6 items-center justify-center">
        <FontAwesomeIcon
          className={cn(
            'group-hover:text-toxic h-6 duration-300 group-hover:scale-115',
            className
          )}
          icon={icon}
          size={size}
        />
      </span>
      <span className="group-hover:text-toxic">{title}</span>
    </button>
  )
}

const MaxContactButton = ({
  cabinetIcons,
  action,
  withTitle,
  buttonClassName,
  unconfirmed,
  preferred,
  onOpen,
  menu,
  autoFocus,
  tabIndex,
}) => {
  const copy =
    action.type === 'link'
      ? linkCopy(action.url)
      : phoneCopy(action.phone)
  const { longPressProps, guardClick } = useLongPressCopy(copy)
  const title =
    action.type === 'link'
      ? 'Открыть контакт в MAX'
      : `Скопировать ${action.phone} и открыть MAX`
  const badge =
    cabinetIcons && !withTitle ? (
      <CabinetIcon
        name="max"
        size={17}
        style={{
          color: unconfirmed ? 'var(--cabinet-danger)' : 'var(--cabinet-info)',
        }}
      />
    ) : (
      <span
        className={cn(
          'inline-flex h-5 min-w-5 items-center justify-center rounded px-0.5 text-[7px] leading-none font-bold tracking-[-0.04em] text-white',
          unconfirmed ? 'bg-red-500' : 'bg-[#615cff]'
        )}
      >
        MAX
      </span>
    )
  const actionTitle = preferred ? `${title} — приоритетный канал связи` : title

  if (menu) {
    return (
      <ContactMenuItem
        menu={menu}
        label={action.type === 'link' ? 'Открыть контакт в MAX' : `MAX · ${action.phone}`}
        title={title}
        preferred={preferred}
        autoFocus={autoFocus}
        tabIndex={tabIndex}
        longPressProps={longPressProps}
        onClick={guardClick((event) => {
          void onOpen(event)
          menu.onSelect()
        })}
      >
        {badge}
      </ContactMenuItem>
    )
  }

  if (withTitle) {
    return (
      <button
        type="button"
        className="group flex cursor-pointer items-center gap-x-2 text-left"
        {...longPressProps}
        onClick={guardClick(onOpen)}
        aria-label={actionTitle}
        title={actionTitle}
        data-preferred-contact={preferred ? 'true' : undefined}
      >
        <span className="flex w-6 items-center justify-center transition duration-300 group-hover:scale-110">
          {badge}
        </span>
        <span className="group-hover:text-toxic">{action.label}</span>
      </button>
    )
  }

  return (
    <button
      type="button"
      className={cn(
        buttonClassName,
        !buttonClassName &&
          'inline-flex h-6 min-w-6 cursor-pointer items-center justify-center transition duration-300 hover:scale-110'
      )}
      {...longPressProps}
      onClick={guardClick(onOpen)}
      aria-label={actionTitle}
      title={actionTitle}
      data-preferred-contact={preferred ? 'true' : undefined}
    >
      {badge}
    </button>
  )
}

export const ContactCallButton = ({ user, withTitle, cabinetIcons, allowNovofon, compactButtons }) => (
  user?.phone || (allowNovofon && user?.whatsapp) ? (
    <NovofonCallButton
      client={user}
      phoneIcon={cabinetIcons && !withTitle ? (
        <CabinetIcon name="phone" size={17} style={{ color: 'var(--cabinet-ink)' }} />
      ) : undefined}
      withTitle={withTitle}
      allowNovofon={allowNovofon}
      preferred={user?.preferredContactChannel === 'phone'}
      className={compactButtons ? quickButtonClassName : ''}
    />
  ) : null
)

const ContactsIconsButtons = ({
  user,
  withTitle,
  grid,
  className,
  message,
  smsViaPhone,
  forceWhatsApp = true,
  forceTelegram = true,
  forceMax = true,
  showChat = false,
  allowNovofon = showChat,
  avitoEventId,
  compactButtons = false,
  cabinetIcons = false,
  onPhoneMessengerAttempt,
  menu,
}) => {
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const itemsFunc = useAtomValue(itemsFuncAtom)
  const snackbar = useSnackbar()
  const Btn = withTitle && !menu ? ContactIconBtnWithTitle : ContactIconBtn
  const preferredChannel = user?.preferredContactChannel
  const avitoUrl = normalizeAvitoContactUrl(user?.avitoUrl)
  const maxUnconfirmed = Boolean(
    !user?.max && forceMax && user?.phone && !user?.maxPhoneUnavailable
  )
  const maxAction = getMaxContactAction(
    user?.max || (maxUnconfirmed ? user.phone : '')
  )
  const compactButtonClassName = compactButtons ? quickButtonClassName : ''
  const compactAuxiliaryClassName = compactButtons
    ? 'contact-quick-button h-8 w-8 rounded-lg border'
    : ''
  const avitoCopy = useLongPressCopy(linkCopy(avitoUrl))

  const encodedMessage =
    message !== undefined || message !== null
      ? encodeURIComponent(message)
      : undefined

  const handlePhoneMessengerAttempt = (provider, targetClient) => {
    if (onPhoneMessengerAttempt) {
      onPhoneMessengerAttempt(provider, targetClient)
      return
    }
    if (!showChat || !targetClient?._id || !targetClient?.phone) return

    const messengerName = {
      whatsapp: 'WhatsApp',
      telegram: 'Telegram',
      max: 'MAX',
    }[provider]
    const unavailableField = {
      whatsapp: 'whatsappPhoneUnavailable',
      telegram: 'telegramPhoneUnavailable',
      max: 'maxPhoneUnavailable',
    }[provider]
    const confirmedField = {
      whatsapp: 'whatsapp',
      telegram: 'telegramPhone',
      max: 'max',
    }[provider]
    if (!messengerName) return

    const confirmContact = async (makePreferred = false) => {
      const savedClient = await itemsFunc.client.set(
        {
          _id: targetClient._id,
          [confirmedField]:
            provider === 'max' ? maxAction.phone : targetClient.phone,
          [unavailableField]: false,
          ...(makePreferred
            ? {
                preferredContactChannel: provider,
                preferredContactChannelOther: '',
              }
            : {}),
        },
        false,
        true
      )
      if (!savedClient) throw new Error('Контакт клиента не сохранён')
    }

    setTimeout(() => {
      modalsFunc.custom({
        title: `Контакт в ${messengerName}`,
        text:
          provider === 'max'
            ? `Удалось найти клиента в MAX по номеру ${maxAction.phone}?`
            : `Удалось открыть контакт клиента в ${messengerName} по номеру +${targetClient.phone}?`,
        confirmButtonName: 'Да',
        confirmButtonName2: 'Да и сделай основным',
        declineButtonName: 'Нет',
        neutralButtonName: 'Не знаю',
        crossActsAsDecline: false,
        waitForConfirm: true,
        onConfirm: () => confirmContact(),
        onConfirm2: () => confirmContact(true),
        onDecline: () =>
          itemsFunc.client.set(
            {
              _id: targetClient._id,
              [unavailableField]: true,
            },
            false,
            true
          ),
      })
    }, 300)
  }

  const handleMaxOpen = async (event) => {
    event.stopPropagation()
    if (!maxAction) return

    if (maxAction.type === 'phone') {
      try {
        await copyTextToClipboard(maxAction.phone)
        snackbar.success('Номер скопирован. Вставьте его в поиск MAX')
      } catch {
        snackbar.warning(
          `Не удалось скопировать номер. Введите его в MAX вручную: ${maxAction.phone}`
        )
      }
    }

    if (maxAction.type === 'phone') {
      try {
        window.location.assign(maxAction.url)
      } catch {
        snackbar.warning('Не удалось открыть приложение MAX')
      }
    } else {
      window.open(maxAction.url, '_blank', 'noopener,noreferrer')
    }
    if (maxUnconfirmed) handlePhoneMessengerAttempt('max', user)
  }

  const openAvito = avitoCopy.guardClick((event) => {
    event.stopPropagation()
    window.open(avitoUrl, '_blank', 'noopener,noreferrer')
    menu?.onSelect()
  })
  const actions = (
    <>
      {message || smsViaPhone ? (
        user?.phone ? (
          <Btn
            cabinetIcons={cabinetIcons}
            icon={faSms}
            className="text-green-700"
            url={
              message
                ? `sms:+${user.phone}?body=${encodedMessage}`
                : `sms:+${user.phone}`
            }
            title={'+' + user.phone}
            copy={phoneCopy(user.phone)}
            buttonClassName={compactButtonClassName}
          />
        ) : null
      ) : !menu && (
        <ContactCallButton
          user={user}
          withTitle={withTitle}
          cabinetIcons={cabinetIcons}
          allowNovofon={allowNovofon}
          compactButtons={compactButtons}
        />
      )}
      {user?.whatsapp ? (
        <Btn
          cabinetIcons={cabinetIcons}
          icon={faWhatsapp}
          className="text-green-600"
          url={`https://wa.me/${user.whatsapp}${
            message ? `?text=${encodedMessage}` : ''
          }`}
          title={'+' + user.whatsapp}
          preferred={preferredChannel === 'whatsapp'}
          copy={phoneCopy(user.whatsapp)}
          buttonClassName={compactButtonClassName}
        />
      ) : (
        forceWhatsApp &&
        user?.phone &&
        !user?.whatsappPhoneUnavailable && (
          <Btn
            cabinetIcons={cabinetIcons}
            icon={faWhatsapp}
            className="text-red-400"
            unconfirmed
            url={`https://wa.me/${user.phone}${
              message ? `?text=${encodedMessage}` : ''
            }`}
            title={'+' + user.phone}
            preferred={preferredChannel === 'whatsapp'}
            copy={phoneCopy(user.phone)}
            buttonClassName={compactButtonClassName}
            onAfterOpen={() => handlePhoneMessengerAttempt('whatsapp', user)}
          />
        )
      )}
      {!message && user?.viber && (
        <Btn
          cabinetIcons={cabinetIcons}
          icon={faViber}
          className="text-purple-600"
          url={'viber://chat?number=' + user.viber}
          title={'+' + user.viber}
          copy={phoneCopy(user.viber)}
          buttonClassName={compactButtonClassName}
        />
      )}

      {!message &&
        (user?.telegram ? (
          <Btn
            cabinetIcons={cabinetIcons}
            icon={faTelegramPlane}
            className="text-blue-600"
            url={`tg://resolve?domain=${user.telegram}`}
            title={'@' + user.telegram}
            preferred={preferredChannel === 'telegram'}
            copy={linkCopy(
              'https://t.me/' + String(user.telegram).replace(/^@/, '')
            )}
            buttonClassName={compactButtonClassName}
          />
        ) : user?.telegramPhone ? (
          <Btn
            cabinetIcons={cabinetIcons}
            icon={faTelegramPlane}
            className="text-blue-600"
            url={`tg://resolve?phone=${user.telegramPhone}`}
            title={'+' + user.telegramPhone}
            preferred={preferredChannel === 'telegram'}
            copy={phoneCopy(user.telegramPhone)}
            buttonClassName={compactButtonClassName}
          />
        ) : (
          forceTelegram &&
          user?.phone &&
          !user?.telegramPhoneUnavailable && (
            <Btn
              cabinetIcons={cabinetIcons}
              icon={faTelegramPlane}
              className="text-red-400"
              unconfirmed
              url={`tg://resolve?phone=${user.phone}`}
              title={'+' + user.phone}
              preferred={preferredChannel === 'telegram'}
              copy={phoneCopy(user.phone)}
              buttonClassName={compactButtonClassName}
              onAfterOpen={() => handlePhoneMessengerAttempt('telegram', user)}
            />
          )
        ))}
      {!message && maxAction && (
        <MaxContactButton
          cabinetIcons={cabinetIcons}
          action={maxAction}
          withTitle={withTitle}
          buttonClassName={compactButtonClassName}
          unconfirmed={maxUnconfirmed}
          preferred={preferredChannel === 'max'}
          onOpen={handleMaxOpen}
        />
      )}
      {!message && user?.instagram && (
        <Btn
          cabinetIcons={cabinetIcons}
          icon={faInstagram}
          className="text-yellow-700"
          url={'https://instagram.com/' + user.instagram}
          title={'@' + user.instagram}
          copy={linkCopy('https://instagram.com/' + user.instagram)}
          buttonClassName={compactButtonClassName}
        />
      )}
      {avitoUrl ? (menu ? (
        <ContactMenuItem
          label="Открыть профиль в Avito (beta)"
          preferred={preferredChannel === 'avito'}
          longPressProps={avitoCopy.longPressProps}
          onClick={openAvito}
        >
          <span className="text-xs font-bold text-(--cabinet-accent)" aria-hidden="true">Av</span>
        </ContactMenuItem>
      ) : (
        <button
          type="button"
          className={cn(
            'cursor-pointer',
            withTitle
              ? 'group flex items-center gap-x-2 text-left'
              : compactButtonClassName ||
                  'inline-flex h-6 min-w-6 items-center justify-center'
          )}
          title="Открыть профиль в Avito (beta)"
          aria-label={`Открыть профиль в Avito (beta)${preferredChannel === 'avito' ? ' — приоритетный канал связи' : ''}`}
          data-preferred-contact={
            preferredChannel === 'avito' ? 'true' : undefined
          }
          {...avitoCopy.longPressProps}
          onClick={openAvito}
        >
          <span
            className="text-xs font-bold text-[var(--ui-primary)]"
            aria-hidden="true"
          >
            Av
          </span>
          {withTitle ? <span>Avito (beta)</span> : null}
        </button>
      )) : null}
      {!message && user?.vk && (
        <Btn
          cabinetIcons={cabinetIcons}
          icon={faVk}
          url={'https://vk.com/' + user.vk}
          className="text-blue-600"
          title={'@' + user.vk}
          preferred={preferredChannel === 'vk'}
          copy={linkCopy('https://vk.com/' + user.vk)}
          buttonClassName={compactButtonClassName}
        />
      )}
      {!message && user?.email && (
        <Btn
          cabinetIcons={cabinetIcons}
          icon={faEnvelope}
          className="text-red-400"
          url={'mailto:' + user.email}
          title={user.email}
          copy={emailCopy(user.email)}
          buttonClassName={compactButtonClassName}
        />
      )}
      {!menu && !message && showChat && (
        <ClientChatButton
          clientId={user?._id}
          preferredChannel={preferredChannel}
          avitoEventId={avitoEventId}
          withTitle={withTitle}
          className={compactAuxiliaryClassName}
        />
      )}
    </>
  )
  // Сам список MUI управляет фокусом и получает плоский массив пунктов.
  if (menu) {
    const items = Children.toArray(actions.props.children).filter(isValidElement)
    return menu.render(items.map((action) => cloneElement(action, { menu })))
  }
  return (
    <div className={cn(
      'my-1 items-center gap-y-2',
      grid ? 'laptop:grid-cols-3 tablet:grid-cols-2 grid grid-cols-1' : 'flex',
      withTitle ? 'gap-x-3' : 'gap-x-2',
      className
    )}>
      {actions}
    </div>
  )
}

export default ContactsIconsButtons
