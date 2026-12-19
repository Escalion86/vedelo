import CardButtons from '@components/CardButtons'
import ContactsIconsButtons from '@components/ContactsIconsButtons'
import styles from './RecordDetails.module.css'
import details from './ContactDetails.module.css'
import ImageGallery from '@components/ImageGallery'
import getPersonFullName from '@helpers/getPersonFullName'
import UserCard from '@layouts/cards/UserCard'
import { USERS_ROLES } from '@helpers/constants'
import formatDate from '@helpers/formatDate'
import loggedUserActiveRoleSelector from '@state/selectors/loggedUserActiveRoleSelector'
import userSelector from '@state/selectors/userSelector'
import usersAtom from '@state/atoms/usersAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import { useEffect, useMemo, useState } from 'react'
import { useAtomValue } from 'jotai'
import {
  formatRegistrationSource,
  getUserRegistrationSource,
} from '@helpers/registrationSource.mjs'
import Button from '@components/Button'
import Notice from '@components/Notice'
import PromoCodeHistory from '@components/PromoCodeHistory'
import UserReferralPercent from '@components/UserReferralPercent'
import switchImpersonation from '@helpers/switchImpersonation'
import { faUserSecret } from '@fortawesome/free-solid-svg-icons'

const Fact = ({ label, children }) => (
  <div>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
)

const LoginAsUserButton = ({ userId }) => {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const handleClick = async () => {
    if (loading) return
    setLoading(true)
    setError('')
    try {
      await switchImpersonation({ targetUserId: userId })
    } catch (switchError) {
      setError(
        switchError?.message || 'Не удалось войти в кабинет пользователя'
      )
      setLoading(false)
    }
  }

  return (
    <div className="mt-4">
      <Button
        name="Войти в кабинет пользователя"
        icon={faUserSecret}
        loading={loading}
        onClick={handleClick}
        className="w-full"
      />
      {error ? (
        <Notice tone="error" role="alert" className="mt-2 text-sm">
          {error}
        </Notice>
      ) : null}
    </div>
  )
}

const CardButtonsComponent = ({ user }) => (
  <CardButtons
    item={user}
    typeOfItem="user"
    minimalActions
    alwaysCompact
    dropDownPlacement="left"
  />
)

const userViewFunc = (userId, params = {}) => {
  const UserModal = ({ closeModal, setTopLeftComponent }) => {
    const loggedUserActiveRole = useAtomValue(loggedUserActiveRoleSelector)
    const loggedUser = useAtomValue(loggedUserAtom)
    const isLoggedUserDev = loggedUserActiveRole?.dev

    const user = useAtomValue(userSelector(userId))
    const users = useAtomValue(usersAtom)
    const tariffs = useAtomValue(tariffsAtom)

    useEffect(() => {
      if (!user) closeModal()
    }, [closeModal, user])

    useEffect(() => {
      if (setTopLeftComponent)
        setTopLeftComponent(() => <CardButtonsComponent user={user} />)
    }, [setTopLeftComponent, user])

    const tariffInfo = useMemo(() => {
      if (!user?.tariffId) return 'Не выбран'
      const tariff = tariffs.find(
        (item) => String(item?._id) === String(user.tariffId)
      )
      const title = tariff?.title || 'Тариф'
      if (!user?.tariffActiveUntil) return title
      const date = new Date(user.tariffActiveUntil)
      if (Number.isNaN(date.getTime())) return title
      const day = String(date.getDate()).padStart(2, '0')
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const year = date.getFullYear()
      return `${title} (${day}.${month}.${year})`
    }, [tariffs, user?.tariffId, user?.tariffActiveUntil])

    const formattedBalance = useMemo(() => {
      const value = Number(user?.balance ?? 0)
      if (!Number.isFinite(value)) return '0'
      return value.toLocaleString('ru-RU')
    }, [user?.balance])

    const roleLabel = useMemo(() => {
      const roleValue = user?.role
      return (
        USERS_ROLES.find((item) => item.value === roleValue)?.name ||
        roleValue ||
        '[не указано]'
      )
    }, [user?.role])

    const eventsCount = Number(user?.eventsCount ?? 0)
    const requestsCount = Number(user?.requestsCount ?? 0)
    const referrer = useMemo(
      () =>
        user?.referrerId
          ? users.find((item) => String(item?._id) === String(user.referrerId))
          : null,
      [user?.referrerId, users]
    )
    const referrals = useMemo(
      () =>
        users.filter(
          (item) => String(item?.referrerId ?? '') === String(user?._id ?? '')
        ),
      [user?._id, users]
    )

    if (!user) return null

    return (
      <div className={styles.view}>
        <ImageGallery images={user.images} unoptimized />
        <div className={details.heading}>
          <h2 className="min-w-0 flex-1">
            {getPersonFullName(user, {
              fallback: 'Без имени',
              order: ['first', 'third', 'second'],
            })}
          </h2>
          {!setTopLeftComponent && <CardButtonsComponent user={user} />}
        </div>
        {user.personalStatus && (
          <p className={styles.muted}>{user.personalStatus}</p>
        )}
        <ContactsIconsButtons
          user={user}
          withTitle
          grid
          forceShowAll={params?.showContacts}
        />
        <dl className={details.facts}>
          {isLoggedUserDev && <Fact label="ID">{user._id}</Fact>}
          <Fact label="Роль">{roleLabel}</Fact>
          <Fact label="Тариф">{tariffInfo}</Fact>
          <Fact label="Баланс">{formattedBalance} ₽</Fact>
          <Fact label="Создано мероприятий">{eventsCount}</Fact>
          <Fact label="Создано заявок">{requestsCount}</Fact>
          <Fact label="Дата регистрации">{formatDate(user.createdAt)}</Fact>
          <Fact label="Источник регистрации">
            {formatRegistrationSource(getUserRegistrationSource(user))}
          </Fact>
        </dl>
        {isLoggedUserDev && String(loggedUser?._id) !== String(user._id) && (
          <LoginAsUserButton userId={user._id} />
        )}
        {['admin', 'dev'].includes(loggedUser?.role) &&
          !loggedUser?.impersonation?.active && (
            <PromoCodeHistory userId={String(user._id)} />
          )}
        <div className={styles.section}>
          <h3>Реферер</h3>
          {referrer ? (
            <div className="mt-2">
              <UserCard userId={referrer._id} user={referrer} />
            </div>
          ) : (
            <div className={styles.muted}>Нет реферера</div>
          )}
        </div>
        <div className={styles.section}>
          <h3>Рефералы ({referrals.length})</h3>
          {isLoggedUserDev &&
            !loggedUser?.impersonation?.active &&
            !user.archive && <UserReferralPercent user={user} />}
          {referrals.length > 0 ? (
            <div className="mt-2 grid gap-3">
              {referrals.map((referral) => (
                <UserCard
                  key={referral._id}
                  userId={referral._id}
                  user={referral}
                />
              ))}
            </div>
          ) : (
            <div className={styles.muted}>Нет рефералов</div>
          )}
        </div>
      </div>
    )
  }

  return {
    title: `Профиль пользователя`,
    declineButtonName: 'Закрыть',
    closeButtonShow: true,
    Children: UserModal,
  }
}

export default userViewFunc
