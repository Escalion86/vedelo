import { faCopy, faTrashAlt } from '@fortawesome/free-regular-svg-icons'
import {
  faArrowDown,
  faArrowUp,
  faArrowsRotate,
  faCalendarAlt,
  faCalendarPlus,
  faClockRotateLeft,
  faExternalLinkAlt,
  faMoneyBill,
  faMicrophone,
  faPencilAlt,
  faKey,
  faLink,
  faReceipt,
  faUser,
  faUserSecret,
} from '@fortawesome/free-solid-svg-icons'
import CabinetIcon from '@components/CabinetIcon'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { EVENT_STATUSES, SERVICE_USER_STATUSES } from '@helpers/constants'
import { modalsFuncAtom } from '@state/atoms'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import { resolveServerSyncDisabled } from '@helpers/serverSyncMode'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import windowDimensionsTailwindSelector from '@state/selectors/windowDimensionsTailwindSelector'
import cn from 'classnames'
import { useAtomValue } from 'jotai'
import CardButton from './CardButton'
import AiBadge from './AiBadge'
import DropDown from './DropDown'
import { useEventClock } from '@helpers/useEventClock'
import { getAdditionalEventsSummary } from '@helpers/additionalEvents'
import { shouldShowAdditionalEventsAction } from '@helpers/eventCardActions'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import switchImpersonation from '@helpers/switchImpersonation'
import useSnackbar from '@helpers/useSnackbar'
import { useId, useRef } from 'react'
import styles from './CardButtons.module.css'

const menuKeys = ['ArrowUp', 'ArrowDown', 'Home', 'End']

function focusMenuItem(panel, key) {
  const items = [...(panel?.querySelectorAll('[role="menuitem"]:enabled') ?? [])]
  if (!items.length) return
  const current = items.indexOf(document.activeElement)
  const next = key === 'Home' ? 0
    : key === 'End' ? items.length - 1
      : key === 'ArrowUp' ? current - 1 : current + 1
  items[(next + items.length) % items.length].focus()
}

const menuIcons = new Map([
  [faPencilAlt, 'edit'], [faCopy, 'copy'], [faTrashAlt, 'trash'],
  [faUser, 'user'], [faCalendarPlus, 'add'], [faCalendarAlt, 'date'],
  [faClockRotateLeft, 'history'], [faMoneyBill, 'wallet'], [faLink, 'link'],
  [faArrowsRotate, 'sync'], [faMicrophone, 'voice'], [faExternalLinkAlt, 'date'],
])

const MenuItem = ({
  active,
  icon,
  onClick,
  color = 'red',
  tooltipText,
  usesAi = false,
  destructive = false,
  badges = [],
}) => {
  const name = menuIcons.get(icon)
  return (
    <button
      type="button"
      role="menuitem"
      className={cn(styles.option, active && styles.active)}
      data-tone={destructive ? 'danger' : color}
      onClick={(e) => {
        e.stopPropagation()
        onClick && onClick()
      }}
    >
      {name
        ? <CabinetIcon name={name} size={19} className={styles.icon} />
        : <FontAwesomeIcon icon={icon} className={styles.icon} />}
      <span className="prevent-select-text">{tooltipText}</span>
      {usesAi ? <AiBadge /> : null}
      {badges.length > 0 ? (
        <span className="ml-auto flex items-center gap-1">
          {badges.map((badge) => (
            <span
              key={badge.key}
              title={badge.title}
              className={cn(
                'inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] leading-none font-semibold text-white shadow-sm',
                badge.className
              )}
            >
              {badge.value}
            </span>
          ))}
        </span>
      ) : null}
    </button>
  )
}

const CardButtons = ({
  item,
  typeOfItem,
  showOnSiteOnClick,
  onUpClick,
  onDownClick,
  className,
  forForm,
  alwaysCompact,
  alwaysCompactOnPhone,
  dropDownPlacement = 'right',
  showEditButton = true,
  showDeleteButton = true,
  onEdit,
  onDelete,
  minimalActions = false,
  calendarLink,
  onOpenCalendar,
  onCalendarSyncRetry,
  onEditClientContacts,
  onEditFinanceDocs,
  editFinanceLabel = 'Финансы и документы',
  onAdditionalEvents,
  showAdditionalEventsButton = true,
  showCloneButton = true,
  showHistoryButton = true,
  showStatusButton = true,
  compactTriggerClassName = '',
}) => {
  const terms = useWorkItemTerminology()
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const loggedUser = useAtomValue(loggedUserAtom)
  const tariffs = useAtomValue(tariffsAtom)
  const siteSettings = useAtomValue(siteSettingsAtom)
  const device = useAtomValue(windowDimensionsTailwindSelector)
  const snackbar = useSnackbar()
  const impersonationPendingRef = useRef(false)

  const canManageUsers = ['dev', 'admin'].includes(loggedUser?.role)
  const canManageItem =
    typeOfItem !== 'user' && typeOfItem !== 'tariff' ? true : canManageUsers
  const isEventEditTabsMenu =
    minimalActions &&
    typeOfItem === 'event' &&
    canManageItem &&
    Boolean(onEditClientContacts || onEditFinanceDocs)
  const canEditStatus =
    showStatusButton && ['event', 'serviceUser'].includes(typeOfItem)


  // Keep hooks unconditional while the item is loading or has been removed.
  const now = useEventClock(Boolean(item?.additionalEvents?.length), item?.additionalEvents)
  if (!item?._id) return null

  const additionalEventsSummary = getAdditionalEventsSummary([item], now)
  const additionalEventsBadges = [
    {
      key: 'overdue',
      title: 'Просрочено',
      value: Number(additionalEventsSummary?.overdue || 0),
      className: 'bg-red-600',
    },
    {
      key: 'today',
      title: 'Сегодня',
      value: Number(additionalEventsSummary?.today || 0),
      className: 'bg-amber-500',
    },
    {
      key: 'tomorrow',
      title: 'Завтра',
      value: Number(additionalEventsSummary?.tomorrow || 0),
      className: 'bg-blue-600',
    },
  ].filter((badge) => badge.value > 0)

  const upDownSee =
    (!forForm && typeOfItem === 'service') || typeOfItem === 'product' || false
  const showAdditionalEventsAction = shouldShowAdditionalEventsAction({
    typeOfItem,
    status: item?.status,
    enabled: showAdditionalEventsButton,
  })
  // (typeOfItem === 'event' && loggedUserActiveRole.events.edit) ||
  // (typeOfItem === 'user' && loggedUserActiveRole.users.edit) ||
  // (typeOfItem === 'service' && loggedUserActiveRole.services.edit) ||
  // (typeOfItem === 'serviceUser' && loggedUserActiveRole.servicesUsers.edit) ||
  // (typeOfItem === 'product' && loggedUserActiveRole.products.edit) ||
  // (typeOfItem === 'productUser' && loggedUserActiveRole.productsUsers.edit) ||

  const show = minimalActions
    ? isEventEditTabsMenu
      ? {
          editBtn: showEditButton,
          editClientContacts: showEditButton && Boolean(onEditClientContacts),
          editFinanceDocs: showEditButton && Boolean(onEditFinanceDocs),
          cloneBtn:
            showCloneButton && typeOfItem !== 'user' && typeOfItem !== 'tariff',
          openCalendar: typeOfItem === 'event' && Boolean(calendarLink),
          additionalEvents: showAdditionalEventsAction,
          historyBtn: showHistoryButton && ['event', 'client', 'transaction'].includes(typeOfItem),
          statusBtn: canEditStatus,
          deleteBtn:
            showDeleteButton && canManageItem && item.status !== 'closed',
        }
      : {
          editBtn: showEditButton && canManageItem,
          cloneBtn:
            showCloneButton && typeOfItem !== 'user' && typeOfItem !== 'tariff',
          openCalendar: typeOfItem === 'event' && Boolean(calendarLink),
          additionalEvents: showAdditionalEventsAction,
          historyBtn: showHistoryButton && ['event', 'client', 'transaction'].includes(typeOfItem),
          statusBtn: canEditStatus,
          deleteBtn:
            showDeleteButton && canManageItem && item.status !== 'closed',
          userPaymentHistory: typeOfItem === 'user' && canManageUsers,
          setPasswordBtn: typeOfItem === 'user' && canManageUsers,
          impersonateUser:
            typeOfItem === 'user' &&
            loggedUser?.role === 'dev' &&
            loggedUser?.impersonation?.active !== true &&
            String(loggedUser?._id) !== String(item?._id),
          userEvents: typeOfItem === 'client',
          createEvent: typeOfItem === 'client' && Boolean(modalsFunc.client?.createEvent),
          contactMerge: typeOfItem === 'client',
        }
    : {
        userActionsHistory: typeOfItem === 'user',
        userPaymentHistory: typeOfItem === 'user' && canManageUsers,
        setPasswordBtn: typeOfItem === 'user' && canManageUsers,
        impersonateUser:
          typeOfItem === 'user' &&
          loggedUser?.role === 'dev' &&
          loggedUser?.impersonation?.active !== true &&
          String(loggedUser?._id) !== String(item?._id),
        addToCalendar: typeOfItem === 'event',
        openCalendar: typeOfItem === 'event' && Boolean(calendarLink),
        additionalEvents: showAdditionalEventsAction,
        historyBtn: showHistoryButton && ['event', 'client', 'transaction'].includes(typeOfItem),
        upBtn: onUpClick && upDownSee,
        downBtn: onDownClick && upDownSee,
        editBtn: showEditButton && canManageItem,
        cloneBtn:
          showCloneButton && typeOfItem !== 'user' && typeOfItem !== 'tariff',
        showOnSiteBtn: showOnSiteOnClick,
        statusBtn: canEditStatus,
        deleteBtn:
          showDeleteButton && canManageItem && item.status !== 'closed',
        userEvents: typeOfItem === 'client',
        createEvent: typeOfItem === 'client' && Boolean(modalsFunc.client?.createEvent),
        contactMerge: typeOfItem === 'client',
      }

  const numberOfButtons = Object.keys(show).reduce(
    (p, c) => p + (show[c] ? 1 : 0),
    Number(Boolean(onCalendarSyncRetry))
  )

  if (numberOfButtons === 0) return null

  const isCompact =
    alwaysCompact ||
    ((numberOfButtons > 3 || alwaysCompactOnPhone) &&
      ['phoneV', 'phoneH', 'tablet'].includes(device))

  const ItemComponent = isCompact ? MenuItem : CardButton
  const handleOpenCalendar = () => {
    if (onOpenCalendar) {
      onOpenCalendar()
      return
    }
    if (calendarLink) window.open(calendarLink, '_blank', 'noreferrer')
  }

  const handleImpersonateUser = async () => {
    if (impersonationPendingRef.current) return
    impersonationPendingRef.current = true
    try {
      await switchImpersonation({ targetUserId: item._id })
    } catch (error) {
      impersonationPendingRef.current = false
      snackbar.error(error?.message || 'Не удалось войти в кабинет')
    }
  }

  const items = (
    <>
      {typeOfItem === 'event' && !resolveServerSyncDisabled(siteSettings) && ['draft', 'active'].includes(item.status) && getUserTariffAccess(loggedUser, tariffs)?.allowAi && (
        <ItemComponent icon={faMicrophone}
          onClick={() => modalsFunc.event?.aiEdit?.(item._id, 'voice')}
          color="purple" tooltipText="Редактировать голосом" usesAi />
      )}
      {isEventEditTabsMenu && show.editBtn && (
        <ItemComponent
          icon={faPencilAlt}
          onClick={() => {
            if (onEdit) onEdit()
            else modalsFunc[typeOfItem].edit(item._id)
          }}
          color="orange"
          tooltipText="Редактирование"
        />
      )}
      {isEventEditTabsMenu && show.editClientContacts && (
        <ItemComponent
          icon={faUser}
          onClick={() => onEditClientContacts?.()}
          color="blue"
          tooltipText="Клиент и контакты"
        />
      )}
      {isEventEditTabsMenu && show.editFinanceDocs && (
        <ItemComponent
          icon={faMoneyBill}
          onClick={() => onEditFinanceDocs?.()}
          color="green"
          tooltipText={editFinanceLabel}
        />
      )}
      {show.upBtn && (
        <ItemComponent
          icon={faArrowUp}
          onClick={() => {
            onUpClick()
          }}
          color="gray"
          tooltipText="Переместить выше"
        />
      )}
      {show.downBtn && (
        <ItemComponent
          icon={faArrowDown}
          onClick={() => {
            onDownClick()
          }}
          color="gray"
          tooltipText="Переместить ниже"
        />
      )}
      {show.userPaymentHistory && (
        <ItemComponent
          icon={faReceipt}
          onClick={() => {
            modalsFunc[typeOfItem].paymentHistory(item._id)
          }}
          color="green"
          tooltipText="Баланс и платежи"
        />
      )}
      {show.impersonateUser && (
        <ItemComponent
          icon={faUserSecret}
          onClick={handleImpersonateUser}
          color="purple"
          tooltipText="Войти в кабинет пользователя"
        />
      )}
      {show.setPasswordBtn && (
        <ItemComponent
          icon={faKey}
          onClick={() => {
            modalsFunc[typeOfItem].passwordChange(item._id)
          }}
          color="purple"
          tooltipText="Смена пароля"
        />
      )}
      {show.createEvent && (
        <ItemComponent
          icon={faCalendarPlus}
          onClick={() => modalsFunc.client.createEvent(item)}
          color="green"
          tooltipText={`Добавить ${terms.accusative}`}
        />
      )}
      {show.userEvents && (
        <ItemComponent
          icon={faCalendarAlt}
          onClick={() => {
            modalsFunc[typeOfItem].events(item._id)
          }}
          color="blue"
          tooltipText={
            typeOfItem === 'client'
              ? `Заявки и ${terms.plural}`
              : `${terms.pluralCapitalized} с пользователем`
          }
        />
      )}
      {show.contactMerge && (
        <ItemComponent
          icon={faLink}
          onClick={() => {
            modalsFunc[typeOfItem].contactMerge(item._id)
          }}
          color="blue"
          tooltipText="Объединение контактов"
        />
      )}
      {show.openCalendar && (
        <ItemComponent
          icon={faExternalLinkAlt}
          onClick={handleOpenCalendar}
          color="blue"
          tooltipText="Открыть в календаре"
        />
      )}
      {onCalendarSyncRetry && (
        <ItemComponent
          icon={faArrowsRotate}
          onClick={async () => {
            try {
              await onCalendarSyncRetry()
            } catch (error) {
              snackbar.error(error?.message || 'Не удалось повторить синхронизацию')
            }
          }}
          color="blue"
          tooltipText="Повторить синхронизацию"
        />
      )}
      {show.additionalEvents && (
        <ItemComponent
          icon={faCalendarAlt}
          onClick={() => {
            if (onAdditionalEvents) onAdditionalEvents()
            else modalsFunc.event?.additionalEvents?.(item._id)
          }}
          color="blue"
          tooltipText="Задачи/События"
          badges={additionalEventsBadges}
        />
      )}
      {show.historyBtn && (
        <ItemComponent
          icon={faClockRotateLeft}
          onClick={() => modalsFunc[typeOfItem].history(item._id)}
          color="purple"
          tooltipText="История изменений"
        />
      )}
      {!isEventEditTabsMenu && show.editBtn && (
        <ItemComponent
          icon={faPencilAlt}
          onClick={() => {
            if (onEdit) onEdit()
            else modalsFunc[typeOfItem].edit(item._id)
          }}
          color="orange"
          tooltipText={isEventEditTabsMenu ? 'Редактирование' : 'Редактировать'}
        />
      )}
      {!isEventEditTabsMenu && show.editClientContacts && (
        <ItemComponent
          icon={faUser}
          onClick={() => onEditClientContacts?.()}
          color="blue"
          tooltipText="Клиент и контакты"
        />
      )}
      {!isEventEditTabsMenu && show.editFinanceDocs && (
        <ItemComponent
          icon={faMoneyBill}
          onClick={() => onEditFinanceDocs?.()}
          color="green"
          tooltipText={editFinanceLabel}
        />
      )}
      {show.cloneBtn && (
        <ItemComponent
          icon={faCopy}
          onClick={() => {
            modalsFunc[typeOfItem].add(item._id)
          }}
          color="blue"
          tooltipText={typeOfItem === 'event' ? 'Сделать копию' : 'Клонировать'}
        />
      )}
      {show.statusBtn
        ? (() => {
            const status = item.status ?? 'active'
            const statusesList =
              typeOfItem === 'serviceUser'
                ? SERVICE_USER_STATUSES
                : EVENT_STATUSES
            const statusConfig = statusesList.find(
              ({ value }) => value === status
            )
            if (!statusConfig) return null
            const { icon, color, name } = statusConfig
            return (
              <ItemComponent
                icon={icon}
                onClick={() => {
                  modalsFunc[typeOfItem].statusEdit(item._id)
                }}
                color={
                  color.indexOf('-') > 0
                    ? color.slice(0, color.indexOf('-'))
                    : color
                }
                tooltipText={`${name} (изменить статус)`}
              />
            )
          })()
        : null}
      {show.deleteBtn && (
        <ItemComponent
          icon={faTrashAlt}
          destructive
          onClick={() => {
            if (onDelete) onDelete()
            else modalsFunc[typeOfItem].delete(item._id)
          }}
          color="red"
          tooltipText="Удалить"
        />
      )}
    </>
  )

  return isCompact ? (
    <CardActionsMenu
      className={className}
      compactTriggerClassName={compactTriggerClassName}
      dropDownPlacement={dropDownPlacement}
    >
      {items}
    </CardActionsMenu>
  ) : (
    <div className={cn('flex', className)}>{items}</div>
  )
}

export { MenuItem as CardMenuItem }

export function CardActionsMenu({
  label = 'Открыть меню действий',
  className,
  compactTriggerClassName,
  dropDownPlacement = 'right',
  children,
}) {
  const menuId = useId()
  const triggerRef = useRef(null)
  const menuRef = useRef(null)
  const pendingFocus = useRef(null)

  return (
    <DropDown
      trigger={(open) => (
        <button
          ref={triggerRef}
          type="button"
          className={cn('card-buttons-compact-trigger', compactTriggerClassName, styles.trigger)}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && open) {
              event.stopPropagation()
              event.currentTarget.click()
              return
            }
            if (!['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) return
            event.preventDefault()
            event.stopPropagation()
            const key = event.key === 'ArrowUp' ? 'End' : 'Home'
            if (open) focusMenuItem(menuRef.current, key)
            else {
              pendingFocus.current = key
              event.currentTarget.click()
            }
          }}
        >
          <CabinetIcon name="dots" size={20} />
        </button>
      )}
      className={className}
      menuPadding={false}
      menuClassName={styles.menu}
      placement={dropDownPlacement}
      renderInPortal
    >
      <div
        ref={(node) => {
          menuRef.current = node
          if (!node || !pendingFocus.current) return
          // Портал скрыт, пока DropDown не вычислит его положение.
          const key = pendingFocus.current
          pendingFocus.current = null
          const focusWhenVisible = () => {
            if (menuRef.current !== node) return
            if (getComputedStyle(node).visibility === 'hidden') {
              requestAnimationFrame(focusWhenVisible)
              return
            }
            focusMenuItem(node, key)
          }
          requestAnimationFrame(focusWhenVisible)
        }}
        id={menuId}
        className={styles.options}
        onKeyDown={(event) => {
          if (menuKeys.includes(event.key)) {
            event.preventDefault()
            focusMenuItem(menuRef.current, event.key)
          } else if (event.key === 'Escape' || event.key === 'Tab') {
            event.stopPropagation()
            triggerRef.current?.click()
            triggerRef.current?.focus({ preventScroll: true })
          }
        }}
      >{children}</div>
    </DropDown>
  )
}

export default CardButtons
