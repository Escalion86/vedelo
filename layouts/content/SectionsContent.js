'use client'

import Link from 'next/link'
import { useContext, useRef, useState } from 'react'
import { QueryClientContext } from '@tanstack/react-query'
import getPersonFullName from '@helpers/getPersonFullName'
import useCabinetPlan from '@helpers/useCabinetPlan'
import { useAtomValue } from 'jotai'
import { pages } from '@helpers/constants'
import isPageAllowedForRole from '@helpers/pageAccess'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import { canUseCallCoach } from '@helpers/callCoachAccess'
import { resolveServerSyncDisabled } from '@helpers/serverSyncMode'
import { getCustomValue } from '@helpers/customSettings'
import useRadistAccess from '@helpers/useRadistAccess'
import { useMessengerSummaryQuery } from '@helpers/useMessengerSummary'
import { useSupportSummaryQuery } from '@helpers/useSupportTickets'
import { useMissingPaymentReceiptsCountQuery } from '@helpers/usePaymentOperationsQuery'
import { modalsFuncAtom } from '@state/atoms'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import unreadNewsSelector from '@state/selectors/unreadNewsSelector'
import ImpersonationReturnButton from '@components/ImpersonationReturnButton'
import CabinetIcon from '@components/CabinetIcon'
import { mainRoutes } from '@components/CabinetDock'
import cabinet from './CabinetTitle.module.css'
import styles from './SectionsContent.module.css'

const chapters = [
  [
    'Работа с клиентами',
    [
      ['calls', 'phone', null, 'Журнал и помощник аудио телефония входящие'],
      [
        'attention#attention-messages',
        'chat',
        'Переписка',
        'Сообщения диалог Telegram Неразобранные',
      ],
      ['client-reviews', 'star', null, 'Анкета'],
    ],
  ],
  [
    'Услуги и документы',
    [
      ['services', 'layers', null, 'Цена прайс группы'],
      ['documents', 'file', null, 'Шаблоны договор акт реквизиты DOCX'],
      [
        'proposals',
        'document',
        'Коммерческие предложения',
        'КП шаблоны пакет опубликовать',
      ],
    ],
  ],
  [
    'Помощь',
    [
      ['feedback', 'help', null, 'Обращения поддержка'],
      ['learning', 'medal', null, 'Начало как пользоваться первый запуск'],
    ],
  ],
  [
    'Настройки',
    [
      [
        'settings',
        'settings',
        null,
        'Заказы мероприятия оформление тема вид синхронизация часовой пояс',
      ],
      ['lists', 'listing', null, 'Типы клиентов города справочники'],
      ['notifications', 'bell', null, 'Push напоминания'],
      [
        'integrations',
        'link',
        null,
        'Telegram Google календарь бот API ключи Novofon',
      ],
      ['import', 'sync', null, 'Данные перенос таблица CSV Excel'],
      [
        'review-page',
        'globe',
        'Страница отзывов',
        'Оформление публичная ссылка',
      ],
    ],
  ],
  [
    'Мой кабинет',
    [
      [
        'referrals',
        'gift',
        'Пригласить друзей',
        'Реферальная система бонусы приглашения',
      ],
    ],
  ],
]
const accountLinks = ['profile', 'billing-history']
const hiddenMainMenuKeys = new Set([
  'clients',
  'eventsUpcoming?view=calendar',
  'tasks',
])
const known = new Set([
  ...accountLinks,
  'tariff-select',
  ...chapters.flatMap(([, rows]) => rows.map(([key]) => key)),
])
const normalize = (text) =>
  text.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е')

function SectionsWithRadistSummary(props) {
  const { data } = useMessengerSummaryQuery({ enabled: !props.hasDirectChatIntegration })
  return <SectionsMenu {...props} radistEnabled={data?.radistEnabled === true} />
}

export default function SectionsContent() {
  const user = useAtomValue(loggedUserAtom)
  const radistAllowed = useRadistAccess(user)
  const siteSettings = useAtomValue(siteSettingsAtom)
  const queryClient = useContext(QueryClientContext)
  const hasDirectChatIntegration = [
    'telegramBusinessEnabled',
    'avitoEnabled',
    'vkGroupEnabled',
  ].some(key => getCustomValue(siteSettings?.custom, key) === true)
  const props = { user, siteSettings, hasDirectChatIntegration }
  return queryClient && radistAllowed
    ? <SectionsWithRadistSummary {...props} />
    : <SectionsMenu {...props} />
}

function SectionsMenu({ user, siteSettings, hasDirectChatIntegration, radistEnabled }) {
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const searchButton = useRef(null)
  const searchInput = useRef(null)
  const scroll = useRef(null)
  const changeQuery = (value) => {
    if (scroll.current) scroll.current.scrollTop = 0
    setQuery(value)
  }
  const closeSearch = () => {
    if (query) changeQuery('')
    setSearchOpen(false)
    searchButton.current?.focus()
  }
  const tariffs = useAtomValue(tariffsAtom)
  const modals = useAtomValue(modalsFuncAtom)
  const unread = useAtomValue(unreadNewsSelector)?.length || 0
  const support = useSupportSummaryQuery()
  const receipts = useMissingPaymentReceiptsCountQuery(user?.role === 'dev')
  const terms = useWorkItemTerminology()
  const main = mainRoutes(terms).map((row) =>
    row[0] === 'history' ? [...row, 'Изменения журнал'] : row
  )
  const needle = normalize(query)
  const extra = pages
    .filter(
      (p) =>
        !known.has(p.href) &&
        !['eventsPast', ...main.map((r) => r[0])].includes(p.href) &&
        isPageAllowedForRole(p.accessRoles, user?.role)
    )
    .map((p) => [p.href, 'shield', p.name])
  const account = useCabinetPlan(user, tariffs)
  const name = getPersonFullName(user)
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toLocaleUpperCase('ru')
  const matches = (key, text) => {
    const page = pages.find((item) => item.href === key)
    return (
      page &&
      isPageAllowedForRole(page.accessRoles, user?.role) &&
      normalize(text).includes(needle)
    )
  }
  const profileVisible = matches(
    'profile',
    'Мой кабинет Личный профиль Личные данные фото ФИО контакты аккаунт выход выйти из учётной записи ' + name
  )
  const billingVisible = matches(
    'billing-history',
    'Мой кабинет Тариф и баланс Баланс и платежи Оплата История операций Пополнить Промокод Выбор тарифа Продлить Сменить тариф подписка ' +
      account.title
  )
  const accountBlock = (profileVisible || billingVisible) && (
    <nav className={styles.account} aria-label="Учётная запись">
      {profileVisible && (
        <Link prefetch={false} href="/cabinet/profile">
          <span className={styles.avatar} aria-hidden="true">
            {initials || <CabinetIcon name="user" size={19} />}
          </span>
          <span className={styles.caption}>
            <strong title={name || undefined}>
              {name || 'Личный профиль'}
            </strong>
            <small>{name ? 'Личный профиль' : 'Имя и контакты'}</small>
          </span>
          <CabinetIcon name="next" size={16} />
        </Link>
      )}
      {billingVisible && (
        <Link
          prefetch={false}
          href="/cabinet/billing-history"
          data-warning={account.warning ? 'true' : undefined}
        >
          <span className={styles.wallet}>
            <CabinetIcon name="wallet" size={21} />
          </span>
          <span className={styles.caption}>
            <span className={styles.balance}>
              <strong>Тариф и баланс</strong>
              <b>{account.balance}</b>
            </span>
            <small className={styles.plan}>
              <span title={account.title}>{account.title}</span>
              {account.term && <span>{account.term}</span>}
            </small>
            {account.warning && (
              <small className={styles.warning}>
                Для продления не хватает {account.warning.missing}
              </small>
            )}
          </span>
          <CabinetIcon name="next" size={16} />
        </Link>
      )}
    </nav>
  )
  const tenantId = user?.tenantId?._id ?? user?.tenantId ?? user?._id
  const canUseCallCoachFeature =
    canUseCallCoach(user, tenantId, getUserTariffAccess(user, tariffs)) &&
    !resolveServerSyncDisabled(siteSettings)
  const tails = {
    calls: canUseCallCoachFeature ? 'Журнал и помощник' : 'Журнал',
    documents: 'Шаблоны',
    feedback: support.data?.data?.unreadCount || null,
    'billing-operations': receipts.data?.data?.count || null,
  }
  const sources = [
    [
      'Основное',
      needle
        ? [...main, ['eventsPast', 'history', 'Прошедшие ' + terms.plural]]
        : main.slice(2).filter((r) => !hiddenMainMenuKeys.has(r[0])),
    ],
    ...chapters,
    ['Администрирование', extra],
  ]
  const sections = sources.map(([heading, rows], i) => {
    const links = rows
      .map(([key, icon, title, keywords = '']) => {
        if (key === 'attention#attention-messages' && !hasDirectChatIntegration && !radistEnabled)
          return null
        const page = pages.find((p) => p.href === key)
        if (page && !isPageAllowedForRole(page.accessRoles, user?.role))
          return null
        const label = title || page?.name
        if (
          !label ||
          !normalize([heading, label, keywords].join(' ')).includes(needle)
        )
          return null
        return (
          <Link key={key} href={'/cabinet/' + key} prefetch={false}>
            <CabinetIcon name={icon} />
            <span>{label}</span>
            {tails[key] && (
              <small
                data-highlight={[
                  'proposals',
                  'feedback',
                  'billing-operations',
                ].includes(key)}
              >
                {tails[key]}
              </small>
            )}
            <CabinetIcon name="next" size={16} />
          </Link>
        )
      })
      .filter(Boolean)
    return links.length ? (
      <section
        key={heading}
        className={!i && !needle ? styles.mobile : undefined}
      >
        {(i > 0 || needle) && <h2>{heading}</h2>}
        <div className={styles.group}>{links}</div>
      </section>
    ) : null
  })
  const results = sections.filter(Boolean)
  const columns = needle
    ? [results.filter((_, i) => !(i % 2)), results.filter((_, i) => i % 2)]
    : [sections.slice(0, 4), sections.slice(4)]
  return (
    <div
      className={styles.page}
      onKeyDown={(event) => {
        if (
          searchOpen &&
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing &&
          event.currentTarget.contains(event.target)
        ) {
          event.preventDefault()
          closeSearch()
        }
      }}
    >
      <header>
        <h1 className={cabinet.title}>Меню</h1>
        <button
          ref={searchButton}
          type="button"
          className={styles.headerAction}
          aria-label={searchOpen ? 'Закрыть поиск' : 'Поиск раздела'}
          title={searchOpen ? 'Закрыть поиск' : 'Поиск раздела'}
          aria-expanded={searchOpen}
          onClick={searchOpen ? closeSearch : () => setSearchOpen(true)}
        >
          <CabinetIcon name={searchOpen ? 'close' : 'search'} />
        </button>
        <button
          type="button"
          className={styles.headerAction}
          title="Новости платформы"
          aria-label={
            unread
              ? 'Новости платформы, непрочитанных ' + unread
              : 'Новости платформы'
          }
          onClick={() => modals.whatsNew?.view()}
        >
          <CabinetIcon name="bell" />
          {unread > 0 && <span />}
        </button>
        {searchOpen && (
          <div
            className={styles.search}
            role="search"
            aria-label="Поиск раздела"
          >
            <CabinetIcon name="search" size={18} />
            <input
              ref={searchInput}
              autoFocus
              type="search"
              autoComplete="off"
              placeholder="Найти раздел"
              aria-label="Поиск раздела"
              value={query}
              onChange={(event) => changeQuery(event.target.value)}
            />
            {query && (
              <button
                type="button"
                aria-label="Очистить поиск"
                onClick={() => {
                  changeQuery('')
                  searchInput.current?.focus()
                }}
              >
                <CabinetIcon name="close" size={16} />
              </button>
            )}
          </div>
        )}
      </header>
      <div className={styles.scroll} ref={scroll}>
        {user?.impersonation?.active && <ImpersonationReturnButton />}
        {accountBlock}
        {!results.length && !accountBlock && (
          <div role="status" className={styles.empty}>
            <h2>Раздел не найден</h2>
            <p>Проверьте название или попробуйте другой запрос.</p>
            <button type="button" onClick={closeSearch}>
              Показать все разделы
            </button>
          </div>
        )}
        <div className={styles.columns}>
          {columns.map((col, i) => (
            <div key={i}>{col}</div>
          ))}
        </div>
      </div>
    </div>
  )
}
