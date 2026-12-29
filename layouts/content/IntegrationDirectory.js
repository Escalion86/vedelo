'use client'

import { Children, useState } from 'react'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import CabinetIcon from '@components/CabinetIcon'
import IntegrationSuccess from '@components/IntegrationSuccess'
import { radistLabel } from '@helpers/radistAccess'
import { ChannelIcon } from '../modals/modalsFunc/ClientMessengerChannelSelect'
import AppButton from '@components/AppButton'
import Link from 'next/link'
import { faBookOpen } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { ServiceRow, ServiceTabs, ServiceWorkspace } from './CabinetServices'
import styles from './CabinetServices.module.css'

const integrationGroups = [
  { title: 'Переписка', ids: ['telegram', 'vk-group', 'avito', 'radist'] },
  { title: 'Звонки и заявки', ids: ['telephony', 'coach', 'public-leads'] },
  { title: 'Приём оплаты', ids: ['ozon-pay'] },
  { title: 'Расписание', ids: ['google-calendar'] },
  { title: 'Искусственный интеллект', ids: ['ai'] },
]
const integrationIcons = {
  'google-calendar': 'date', 'ozon-pay': 'credit', 'public-leads': 'link',
  avito: 'chat', 'vk-group': 'chat', telegram: 'send', telephony: 'phone',
  coach: 'voice', ai: 'sparks', radist: 'chat',
}
const aliases = {
  radist: 'radist радист вк вконтакте личный профиль макс max vk телеграм телеграмм telegram whatsapp ватсап вацап авито avito',
  telegram: 'телеграм телеграмм бизнес', 'vk-group': 'вк вконтакте группа', avito: 'авито объявления',
  'ozon-pay': 'озон оплата платежи эквайринг', 'public-leads': 'формы тильда сайт',
  'google-calendar': 'гугл календарь расписание', telephony: 'новофон звонки', ai: 'ии анализ',
}
const connectionTabs = [{ value: false, name: 'Все' }, { value: true, name: 'Мои' }]
const normalizeSearch = text => text.toLowerCase().replaceAll('ё', 'е').trim()

function integrationTitle(title, devOnly) {
  return devOnly ? <span className="inline-flex flex-wrap items-center gap-2">
    {title}
    <span title="Только для разработчика" className="inline-flex items-center gap-1 rounded-full bg-(--cabinet-selected) px-2 py-1 text-xs font-medium text-(--cabinet-ink)">
      <CabinetIcon name="lock" size={14} /><span>dev</span><span className="sr-only"> · только для разработчика</span>
    </span>
  </span> : title
}

const channelIcons = { max_personal: 'max', vk_direct: 'vk' }

function directoryTitle({ title, devOnly, serviceId, activeKinds }) {
  const heading = integrationTitle(title, devOnly)
  if (serviceId !== 'radist' || !activeKinds?.length) return heading
  return <span className={styles.radistTitle}>
    {heading}
    <span className={styles.radistLogos}>
      {activeKinds.map(kind => {
        const label = radistLabel(kind)
        return <span key={kind} role="img" title={label} aria-label={label}>
          <ChannelIcon icon={channelIcons[kind] || kind} className={styles.radistLogo} />
        </span>
      })}
    </span>
  </span>
}

export function IntegrationSection({ title, devOnly, description, guide: Guide, children }) {
  const modals = useAtomValue(modalsFuncAtom)
  return <section className={styles.stack}>
    <div><h2 className={styles.title}>{integrationTitle(title, devOnly)}</h2><p className={styles.note}>{description}</p></div>
    <InstructionButton onClick={() => modals.add({
      title: `Как подключить: ${title}`,
      showDecline: true,
      declineButtonName: 'Закрыть',
      Children: () => (
        <div className="min-w-0 overflow-y-auto text-sm leading-6 text-(--cabinet-ink) [overflow-wrap:anywhere]">
          <Guide />
        </div>
      ),
    })}>Как подключить</InstructionButton>
    <div className={styles.integration}>{children}</div>
  </section>
}

export default function IntegrationDirectory({ children }) {
  const [connectedOnly, setConnectedOnly] = useState(false)
  const [selected, setSelected] = useState(null)
  const blocks = Children.toArray(children)
  const all = blocks.filter(item => item.type === IntegrationSection)
  const [query, setQuery] = useState('')
  const terms = normalizeSearch(query).split(/[^а-яa-z0-9]+/).filter(Boolean)
  const byId = new Map(all.map(item => [item.props.serviceId, item]))
  // Не размонтируем форму во время проверки или при фильтрации на широком экране.
  const current = byId.get(selected)
  const groups = integrationGroups.map(({ title, ids }) => ({
    title,
    items: ids.map(id => byId.get(id)).filter(item => {
      if (!item) return false
      const p = item.props
      if (connectedOnly && !(p.connected || p.warning)) return false
      const words = normalizeSearch([p.title, p.description, aliases[p.serviceId]].join(' ')).split(/[^а-яa-z0-9]+/)
      return terms.every(term => words.some(word => word.startsWith(term)))
    }),
  })).filter(group => group.items.length)
  const searching = Boolean(terms.length)
  const showNotifications = !connectedOnly && (!searching || terms.every(term =>
    ['уведомления', 'подписки', 'сводка'].some(word => word.startsWith(term))))
  const attention = groups.flatMap(group => group.items).filter(item => item.props.warning)
  return <ServiceWorkspace opened={Boolean(current)} paneKey={selected}
    onClose={() => setSelected(null)} backLabel="К интеграциям"
    list={<>
      <ServiceTabs value={connectedOnly} options={connectionTabs} label="Показать интеграции"
        onChange={setConnectedOnly} />
      <input type="search" className={styles.integrationSearch} aria-label="Поиск интеграций"
        placeholder="Найти сервис или задачу" value={query} onChange={event => setQuery(event.target.value)} />
      {groups.map(group => <section key={group.title} aria-label={group.title}>
        <h2 className={styles.heading + ' mb-2'}>{group.title}</h2>
        <div className={styles.menu}>
          {group.items.map(({ props }) => <ServiceRow key={props.serviceId}
            icon={integrationIcons[props.serviceId]} title={directoryTitle(props)}
            caption={props.warning && props.reason ? props.reason : props.description}
            value={props.loading ? 'Проверка…' : props.warning ? 'Настроить' : props.connected ? <IntegrationSuccess label="Подключено" /> : null}
            tone={props.loading ? 'quiet' : props.warning ? 'gold' : 'ok'}
            selected={selected === props.serviceId}
            onClick={() => setSelected(props.serviceId)} />)}
        </div>
      </section>)}
      {!groups.length && !showNotifications && <div className={styles.box}>
        <h2 className={styles.heading}>{searching ? 'Ничего не найдено' : connectedOnly ? 'Нет подключений' : 'Нет доступных интеграций'}</h2>
        {searching && <AppButton className="mt-3" variant="secondary" onClick={() => setQuery('')}>Сбросить поиск</AppButton>}
        {connectedOnly && <AppButton className="mt-3" variant="secondary" onClick={() => setConnectedOnly(false)}>Все сервисы</AppButton>}
      </div>}
      {blocks.filter(item => item.type !== IntegrationSection)}
      {showNotifications && <section>
        <h2 className={styles.heading + ' mb-2'}>Другие настройки</h2>
        <div className={styles.menu}>
        <Link className={styles.row} href="/cabinet/notifications">
          <span className={styles.icon}><CabinetIcon name="bell" size={19} /></span>
          <span className={styles.copy}><b>Уведомления</b><small>Устройства и сводка дня</small></span>
          <CabinetIcon name="next" size={16} />
        </Link>
        </div>
      </section>}
    </>}>
    {current || (groups.length > 0 && <div className={styles.stack}>
      <h2 className={styles.title}>Выберите интеграцию</h2>
      <p className={styles.note}>В разделе «Мои» остаются и работающие подключения, и те, где нужно завершить настройку.</p>
      {attention.length > 0 && <section>
        <h3 className={styles.heading + ' mb-2'}>Требуют внимания</h3>
        <div className={styles.menu}>
          {attention.map(({ props }) => <ServiceRow key={props.serviceId}
            title={integrationTitle(`Завершить настройку: ${props.title}`, props.devOnly)} caption={props.reason || props.description}
            onClick={() => setSelected(props.serviceId)} />)}
        </div>
      </section>}
    </div>)}
  </ServiceWorkspace>
}

const InstructionButton = ({ children, onClick }) => (
  <button
    type="button"
    className="action-icon-button action-icon-button--warning tablet:w-auto flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded px-3 text-sm font-semibold"
    onClick={onClick}
  >
    <FontAwesomeIcon icon={faBookOpen} className="h-4 w-4" />
    <span>{children}</span>
  </button>
)
