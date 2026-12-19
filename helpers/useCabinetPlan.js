import { useEffect, useState } from 'react'
import { useAtomValue } from 'jotai'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import { hasMonthlyTariff } from './tariffMonths.mjs'
import { isRegistrationOfferTariff } from './tariffAccess'
import { hasRemainingTariffPeriod, sameTariffId } from './personalTariffs.mjs'
import { formatMoney } from './formatMoney'

const day = 86400000
const shortDate = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
})
const fullDate = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

const validDate = (value) => {
  const date = value && new Date(value)
  return date && Number.isFinite(date.getTime()) ? date : null
}

// Приветствие при регистрации хранит исходную дату по UTC. Срок в интерфейсе
// показываем в часовом поясе кабинета, пока он не выбран — на устройстве.
const trialDeadline = (until, zone) => {
  const options = { day: 'numeric', month: 'long', year: 'numeric' }
  let date
  try {
    date = new Intl.DateTimeFormat('ru-RU', { ...options, timeZone: zone })
  } catch {
    date = fullDate
  }
  const timeZone = date.resolvedOptions().timeZone
  const time = until.toLocaleTimeString('ru-RU', {
    timeZone, hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  })
  return { date: date.format(until), time }
}

// Одна сводка для меню, боковой панели и страницы платежей.
export default function useCabinetPlan(user, tariffs) {
  const settings = useAtomValue(siteSettingsAtom)
  const [now, setNow] = useState(() => Date.now())
  const tariff = tariffs?.find((item) =>
    sameTariffId(item?._id, user?.tariffId)
  )
  const offer = isRegistrationOfferTariff(user)
  const trialEnd = !user?.tariffId && validDate(user?.trialEndsAt)
  const trial = Boolean(trialEnd && trialEnd.getTime() > now)
  const until = trial
    ? trialEnd
    : user?.tariffId
      ? validDate(
          offer ? user.registrationOffer.endsAt : user.tariffActiveUntil
        )
      : null
  const endTime = until?.getTime()
  const expired = Boolean(until && endTime <= now)
  const started = offer && validDate(user.registrationOffer.startedAt)
  const activeOffer = Boolean(offer && until && !expired && (!started || started <= now))
  const charge = validDate(user?.nextChargeAt)
  const balance = Number(user?.balance ?? 0)
  const price = Number(tariff?.price)
  const remaining = charge ? charge.getTime() - now : 0
  const shortfall = Math.round(price * 100) - Math.round(balance * 100)
  const warn =
    !offer &&
    !trial &&
    !user?.pendingTariffChange?.tariffId &&
    user?.balance != null &&
    user?.tariffAutoRenew !== false &&
    hasRemainingTariffPeriod(user, now) &&
    remaining > 0 &&
    remaining <= 5 * day &&
    Number.isFinite(shortfall) &&
    price > 0 &&
    shortfall > 0 &&
    hasMonthlyTariff(tariff)

  useEffect(() => {
    if (!endTime) return
    const refresh = () => setNow(Date.now())
    const timer = setInterval(refresh, 60000)
    const remaining = endTime - Date.now()
    const expiry = remaining <= 2147483647 && endTime > now
      ? setTimeout(refresh, Math.max(0, remaining) + 1)
      : undefined
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      clearTimeout(expiry)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [endTime, now])

  const title = trial
    ? 'Пробный период'
    : tariff?.title || (activeOffer && user.registrationOffer.tariffTitle) ||
      (user?.tariffId ? 'Текущий тариф' : 'Тариф не выбран')
  const deadline = activeOffer
    ? trialDeadline(until, settings?.custom?.timeZoneConfirmed ? settings.timeZone : undefined)
    : null
  const date =
    until &&
    (until.getFullYear() === new Date(now).getFullYear()
      ? shortDate
      : fullDate
    ).format(until)
  return {
    title,
    trial,
    expired,
    until,
    term: deadline ? 'Бесплатно до ' + deadline.date : date ? (expired ? 'истёк ' : 'до ') + date : '',
    offer: activeOffer ? {
      ...user.registrationOffer,
      days: started ? Math.round((endTime - started.getTime()) / day) : null,
      deadline,
    } : null,
    balance: Number.isFinite(balance) ? formatMoney(balance) : '—',
    warning: warn
      ? {
          daysLeft: Math.ceil(remaining / day),
          missing: formatMoney(shortfall / 100),
        }
      : null,
  }
}
