import { useState } from 'react'
import { useDynamicRowHeight } from 'react-window'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import loadingAtom from '@state/atoms/loadingAtom'
import errorAtom from '@state/atoms/errorAtom'
import loggedUserActiveRoleSelector from '@state/selectors/loggedUserActiveRoleSelector'
import getPersonFullName from '@helpers/getPersonFullName'
import { formatRegistrationSource, getUserRegistrationSource } from '@helpers/registrationSource.mjs'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import CardButtons from '@components/CardButtons'
import CardOverlay from '@components/CardOverlay'
import ContactsIconsButtons from '@components/ContactsIconsButtons'
import Icon from '@components/CabinetIcon'
import { ExtraDetail, ExtraRow, useSplitView } from '@layouts/content/CabinetExtraWorkspace'
import s from '@layouts/content/CabinetExtraWorkspace.module.css'
import UserCard from '@layouts/cards/UserCard'
import ListWrapper from './ListWrapper'
import useUiDensity from '@helpers/useUiDensity'

const userName = user => getPersonFullName(user, { fallback: user.email || (user.phone && '+' + user.phone) || 'Пользователь' })
const userContact = user => user.email || (user.phone && '+' + user.phone) || ''
const localDate = (value, withTime = false) => {
  const date = new Date(value)
  if (!value || !Number.isFinite(date.getTime())) return 'Нет данных'
  return date.toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  })
}

function UserDetail({ user, tariff, canManage }) {
  const modals = useAtomValue(modalsFuncAtom)
  const loading = useAtomValue(loadingAtom('user' + user._id))
  const error = useAtomValue(errorAtom('user' + user._id))
  const terms = useWorkItemTerminology()
  const title = userName(user)
  const contact = userContact(user)
  const balance = Number(user.balance) || 0
  const open = () => modals.user.view(user._id)
  return <ExtraDetail title={<span className={s.userTitle}>
    {user.images?.[0] && <span className={s.userPhoto} style={{ backgroundImage: 'url(' + JSON.stringify(user.images[0]) + ')' }} />}
    {title}
  </span>} sub={title === contact ? '' : contact} actions={
    <CardButtons item={user} typeOfItem="user" minimalActions alwaysCompact compactTriggerClassName={s.userMenu} />
  }>
    <CardOverlay loading={loading} error={error} rounded />
    <dl className={s.info}>
      <div title="Последнее добавление, изменение или удаление по журналу действий. Время вашего устройства.">
        <dt>Последняя активность</dt><dd>{localDate(user.lastMutationAt, true)}</dd>
      </div>
      <div><dt>Тариф</dt><dd>{tariff || 'Без тарифа'}</dd></div>
      <div><dt>Оплачен до</dt><dd>{user.tariffActiveUntil ? localDate(user.tariffActiveUntil) : '—'}</dd></div>
      <div><dt>Баланс</dt><dd>{balance.toLocaleString('ru-RU')} ₽</dd></div>
    </dl>
    {canManage && <div className={s.actions}>
      <button type="button" className={s.primary} disabled={loading} onClick={() => modals.user.tariffChange(user._id)}>
        <Icon name="layers" size={17} />Сменить тариф
      </button>
      <button type="button" className={s.action} disabled={loading} onClick={() => modals.user.topup(user._id)}>
        <Icon name="wallet" size={17} />Пополнить баланс
      </button>
      <button type="button" className={s.link} disabled={loading} onClick={() => modals.user.operationsHistory(user._id)}>
        <Icon name="history" size={17} />Операции
      </button>
    </div>}
    <div className={s.toolbar}>
      <h3><button type="button" className={s.link} onClick={open} disabled={loading}>
        Открыть профиль<Icon name="next" size={16} />
      </button></h3>
      <ContactsIconsButtons user={user} compactButtons cabinetIcons className="my-0 flex-wrap justify-end" />
    </div>
    <dl className={s.info}>
      <div><dt>{terms.pluralCapitalized}</dt><dd>{user.eventsCount ?? 0}</dd></div>
      <div><dt>Заявки</dt><dd>{user.requestsCount ?? 0}</dd></div>
      <div><dt>Регистрация</dt><dd>{localDate(user.createdAt)}</dd></div>
      <div><dt>Источник</dt><dd>{formatRegistrationSource(getUserRegistrationSource(user))}</dd></div>
    </dl>
  </ExtraDetail>
}

function SplitUsers({ users, tariffs }) {
  const [picked, setPicked] = useState('')
  const current = users.find(user => user._id === picked) || users[0]
  const actor = useAtomValue(loggedUserAtom)
  const permissions = useAtomValue(loggedUserActiveRoleSelector)
  const canManage = ['dev', 'admin'].includes(actor?.role) && permissions?.users?.setRole
  const tariffNames = new Map(tariffs.map(tariff => [String(tariff._id), tariff.title]))
  return <div className={s.grid + ' ' + s.admin}>
    <div className={s.fixedList} style={{ '--users-height': users.length * 64 + 'px' }} aria-label="Список пользователей">
      <ListWrapper itemCount={users.length} itemSize={64}>
        {({index,style,ariaAttributes}) => {
          const user = users[index]
          return <div {...ariaAttributes} style={style} className={s.fixedRow}>
          <ExtraRow title={userName(user)} icon="user" sub={userContact(user) || 'Нет контактов'}
              badge={tariffNames.get(String(user.tariffId)) || 'Без тарифа'} selected={user === current} tone="gold"
              onClick={() => setPicked(user._id)} />
          </div>
        }}
      </ListWrapper>
    </div>
    <UserDetail key={current._id} user={current} tariff={tariffNames.get(String(current.tariffId))} canManage={canManage} />
  </div>
}

const UsersList = ({ users, tariffs, split = false }) => {
  const wide = useSplitView()
  const { isCompact } = useUiDensity()
  const itemSize = useDynamicRowHeight({ defaultRowHeight: isCompact ? 280 : 288 })
  if (split && wide && users.length) return <SplitUsers users={users} tariffs={tariffs ?? []} />
  return (
    <ListWrapper
      itemCount={users.length}
      itemSize={itemSize}
      className="min-h-[360px] bg-transparent"
    >
      {({ index, style, ariaAttributes }) => (
        <div {...ariaAttributes} style={style}>
          <UserCard
            key={users[index]._id}
            userId={users[index]._id}
            user={users[index]}
            tariffs={tariffs}
          />
        </div>
      )}
    </ListWrapper>
  )
}

export default UsersList
