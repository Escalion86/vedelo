/* eslint-disable @next/next/no-img-element */
'use client'

import CardButtons from '@components/CardButtons'
import ContactsIconsButtons from '@components/ContactsIconsButtons'
import CardOverlay from '@components/CardOverlay'
import CardActions from '@components/CardActions'
import getPersonFullName from '@helpers/getPersonFullName'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import styles from './UserCard.module.css'
import getUserAvatarSrc from '@helpers/getUserAvatarSrc'
import modalsFuncAtom from '@state/atoms/modalsFuncAtom'
import loadingAtom from '@state/atoms/loadingAtom'
import errorAtom from '@state/atoms/errorAtom'
import userSelector from '@state/selectors/userSelector'
import { useAtomValue } from 'jotai'
import tariffsAtom from '@state/atoms/tariffsAtom'
import CardWrapper from '@components/CardWrapper'
import {
  formatRegistrationSource,
  getUserRegistrationSource,
} from '@helpers/registrationSource.mjs'

const UserCard = ({ userId, user: userProp, tariffs: suppliedTariffs, style }) => {
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const selectedUser = useAtomValue(userSelector(userId))
  const user = userProp ?? selectedUser
  const loading = useAtomValue(loadingAtom('user' + userId))
  const error = useAtomValue(errorAtom('user' + userId))
  const cachedTariffs = useAtomValue(tariffsAtom)
  const tariffs = suppliedTariffs ?? cachedTariffs
  const terms = useWorkItemTerminology()
  if (!user) return null

  const name = getPersonFullName(user, { fallback: user.email || (user.phone && '+' + user.phone) || 'Пользователь' })
  const tariffTitle = tariffs.find(
    (item) => String(item?._id) === String(user.tariffId)
  )?.title || 'Не выбран'
  const localDate = (date, withTime = false) => {
    const value = new Date(date)
    if (!date || !Number.isFinite(value.getTime())) return 'Нет данных'
    return value.toLocaleString('ru-RU', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    })
  }
  const formattedBalance = (() => {
    const value = Number(user?.balance ?? 0)
    if (!Number.isFinite(value)) return '0'
    return value.toLocaleString('ru-RU')
  })()

  return (
    <CardWrapper
      role="group"
      recordId={user._id}
      style={style}
      outerClassName={styles.wrap}
      onClick={() => !loading && modalsFunc.user.view(user._id)}
      onSwipeLeft={() => !loading && modalsFunc.user?.edit(user._id)}
      onSwipeRight={() => !loading && modalsFunc.user?.delete(user._id)}
      className={styles.user}
    >
      <CardOverlay loading={loading} error={error} rounded />
      <CardActions>
        <CardButtons
          item={user}
          typeOfItem="user"
          minimalActions
          alwaysCompact
        />
      </CardActions>
      <button type="button" className={styles.name} data-card-open disabled={loading}>
        {user.images?.[0] && <img src={getUserAvatarSrc(user)} alt="" />}
        {name}
      </button>
      <dl className={styles.info}>
        <div><dt>Тариф</dt><dd>{tariffTitle}</dd></div>
        {user.tariffActiveUntil && <div><dt>Активен до</dt><dd>{localDate(user.tariffActiveUntil)}</dd></div>}
        <div><dt>Баланс</dt><dd>{formattedBalance} ₽</dd></div>
        <div><dt>{terms.pluralCapitalized}</dt><dd>{Number(user.eventsCount ?? 0)}</dd>
          <dt>Заявки</dt><dd>{Number(user.requestsCount ?? 0)}</dd></div>
        <div><dt>Регистрация</dt><dd>{localDate(user.createdAt)}</dd></div>
        <div title="Последнее добавление, изменение или удаление по журналу действий. Время вашего устройства.">
          <dt>Активность</dt><dd>{localDate(user.lastMutationAt, true)}</dd>
        </div>
        <div><dt>Источник</dt><dd>{formatRegistrationSource(getUserRegistrationSource(user))}</dd></div>
      </dl>
      <div className={styles.footer} data-prevent-parent-click>
        <ContactsIconsButtons user={user} compactButtons cabinetIcons className="my-0 flex-wrap justify-end" />
      </div>
    </CardWrapper>
  )
}

export default UserCard
