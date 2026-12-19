'use client'

import Button from '@components/Button'
import LoadingSpinner from '@components/LoadingSpinner'
import { ServiceRow, ServiceTabs, ServiceWorkspace } from './CabinetServices'
import styles from './CabinetServices.module.css'
import Notice from '@components/Notice'
import formatDate from '@helpers/formatDate'
import { formatMoney } from '@helpers/formatMoney'
import useSnackbar from '@helpers/useSnackbar'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import { useAtomValue } from 'jotai'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'

const getUserName = (user) => {
  const name = [user?.secondName, user?.firstName, user?.thirdName]
    .filter(Boolean)
    .join(' ')
    .trim()
  return name || 'Пользователь'
}

const ReferralsContent = () => {
  const router = useRouter()
  const loggedUser = useAtomValue(loggedUserAtom)
  const snackbar = useSnackbar()
  const [selected, setSelected] = useState(null)
  const [bonusOnly, setBonusOnly] = useState(false)
  const [origin, setOrigin] = useState('')
  const [qrSrc, setQrSrc] = useState('')
  const [isQrLoading, setIsQrLoading] = useState(false)
  const [qrErrorText, setQrErrorText] = useState('')
  const [referralsData, setReferralsData] = useState(null)
  const percent = referralsData?.percent
  const [isReferralsLoading, setIsReferralsLoading] = useState(true)
  const [referralsErrorText, setReferralsErrorText] = useState('')

  const loggedUserId = loggedUser?._id ? String(loggedUser._id) : ''
  const qrServiceBaseUrl = (
    process.env.NEXT_PUBLIC_QR_SERVICE_URL || 'https://qr.escalion.ru'
  ).replace(/\/$/, '')

  useEffect(() => {
    if (typeof window !== 'undefined') {
      // Фактический origin браузера неизвестен при серверном рендере.
      setOrigin(window.location.origin)
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    const loadReferrals = async () => {
      if (!loggedUserId) return
      setIsReferralsLoading(true)
      setReferralsData(null)
      setReferralsErrorText('')
      try {
        const response = await fetch('/api/referrals', {
          cache: 'no-store',
        })
        const result = await response.json().catch(() => ({}))
        if (!response.ok || result?.success === false) {
          throw new Error(result?.error || 'Не удалось загрузить рефералов')
        }
        if (!cancelled) setReferralsData(result?.data ?? null)
      } catch (error) {
        if (!cancelled) {
          setReferralsErrorText(
            error?.message || 'Не удалось загрузить рефералов'
          )
        }
      } finally {
        if (!cancelled) setIsReferralsLoading(false)
      }
    }

    loadReferrals()

    return () => {
      cancelled = true
    }
  }, [loggedUserId])

  const referralPath = useMemo(() => {
    if (!loggedUserId) return ''
    return `/register?ref=${encodeURIComponent(loggedUserId)}`
  }, [loggedUserId])

  const referralLink = useMemo(() => {
    if (!referralPath) return ''
    return origin ? `${origin}${referralPath}` : referralPath
  }, [origin, referralPath])

  useEffect(() => {
    if (!referralLink) return undefined

    const controller = new AbortController()
    let objectUrl = ''

    const fetchQr = async () => {
      setIsQrLoading(true)
      setQrSrc('')
      setQrErrorText('')

      try {
        const response = await fetch(`${qrServiceBaseUrl}/api/v1/qr/generate`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            type: 'url',
            data: { url: referralLink },
            options: {
              width: 300,
              margin: 2,
              errorCorrectionLevel: 'H',
            },
          }),
          signal: controller.signal,
        })

        if (!response.ok) {
          throw new Error(`QR service response error: ${response.status}`)
        }

        const blob = await response.blob()
        objectUrl = URL.createObjectURL(blob)
        setQrSrc(objectUrl)
      } catch (error) {
        if (controller.signal.aborted) return
        setQrErrorText(error?.message || 'Не удалось загрузить QR-код')
      } finally {
        if (!controller.signal.aborted) setIsQrLoading(false)
      }
    }

    fetchQr()

    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [qrServiceBaseUrl, referralLink])

  const copyLink = useCallback(async () => {
    if (!referralLink) return
    try {
      await navigator.clipboard.writeText(referralLink)
      snackbar.success('Реферальная ссылка скопирована')
    } catch {
      snackbar.error('Не удалось скопировать ссылку')
    }
  }, [referralLink, snackbar])

  if (!loggedUserId) {
    return (
      <div className="flex h-full items-center justify-center">
        <LoadingSpinner text="Загрузка профиля..." />
      </div>
    )
  }

  const records = (referralsData?.referrals || []).filter(row => !bonusOnly || row.rewardsCount > 0)
  const active = records.find(row => row.user._id === selected)
  const current = active || records[0]
  const share = async () => {
    try {
      await navigator.share({ title: 'Ведело', url: referralLink })
    } catch (error) {
      if (error?.name !== 'AbortError') snackbar.error('Не удалось поделиться ссылкой')
    }
  }
  return <ServiceWorkspace opened={Boolean(active)} paneKey={current?.user._id}
    onClose={() => setSelected(null)} backLabel="К приглашениям"
    list={<>
      <div className={styles.box + ' ' + styles.stack}>
        <span className={styles.link}>{referralLink}</span>
        <div className={styles.bar}>
          <Button name="Скопировать ссылку" onClick={copyLink} disabled={!referralLink} />
          {origin && typeof navigator.share === 'function' && <Button name="Поделиться" onClick={share} disabled={!referralLink} />}
        </div>
        <p className={styles.note}>
          {percent === 0
            ? 'Сейчас за пополнения бонусы не начисляются (0 %).'
            : Number.isFinite(percent)
              ? `Вы получаете ${percent.toLocaleString('ru-RU')} % от пополнений баланса приглашённых пользователей.`
              : 'Поделитесь ссылкой с новым пользователем.'}
        </p>
        <details className={styles.qrDetails}>
          <summary>QR-код приглашения</summary>
          <div className={styles.qr}>
            {isQrLoading ? <LoadingSpinner size="sm" text="Загружаем QR…" /> : qrSrc ? (
              <Image src={qrSrc} alt="QR-код реферальной ссылки" width={300} height={300}
                unoptimized className="h-full w-full object-contain" />
            ) : <p className={styles.note}>{qrErrorText || 'QR-код пока недоступен'}. Скопируйте ссылку выше.</p>}
          </div>
        </details>
      </div>
      <h2 className={styles.heading}>Мои приглашения
        {referralsData && <span className={styles.chip}>{referralsData.referralsCount ?? 0}</span>}
      </h2>
      {isReferralsLoading ? <LoadingSpinner size="sm" text="Загрузка приглашений…" />
        : referralsErrorText ? <Notice role="alert" tone="error">{referralsErrorText}</Notice>
        : <>
          <ServiceTabs label="Приглашения" value={bonusOnly} onChange={value => { setSelected(null); setBonusOnly(value) }}
            options={[{ value: false, name: 'Все' }, { value: true, name: 'С бонусом' }]} />
          <div className={styles.menu}>
            {records.length ? records.map(row => <ServiceRow key={row.user._id}
              icon="user" title={getUserName(row.user)} caption={formatDate(row.user.createdAt) || 'Дата не указана'}
              selected={current?.user._id === row.user._id} onClick={() => setSelected(row.user._id)}
              value={row.rewardsCount > 0 ? formatMoney(row.rewardsTotal ?? 0) : 'Без бонуса'}
              tone={row.rewardsCount > 0 ? 'ok' : 'quiet'} />)
              : <p className={styles.box + ' ' + styles.note}>
                {bonusOnly ? 'Приглашений с бонусами пока нет.' : 'Пока никто не зарегистрировался по вашей реферальной ссылке.'}
              </p>}
          </div>
          <div className={styles.menu}>
            <ServiceRow icon="gift" title="История начислений" caption="Всего начислено"
              value={formatMoney(referralsData?.rewardsTotal ?? 0)} tone="ok"
              onClick={() => router.push('/cabinet/billing-history')} />
          </div>
        </>}
    </>}>
    {current && <>
      <h2 className={styles.title}>{getUserName(current.user)}</h2>
      <dl className={styles.data}>
        <div><dt>Бонус</dt><dd>{formatMoney(current.rewardsTotal ?? 0)}</dd></div>
        <div><dt>Начислений</dt><dd>{current.rewardsCount ?? 0}</dd></div>
        <div><dt>Регистрация</dt><dd>{formatDate(current.user.createdAt) || '—'}</dd></div>
      </dl>
      <Button name="Баланс и платежи" onClick={() => router.push('/cabinet/billing-history')} />
    </>}
  </ServiceWorkspace>
}

export default ReferralsContent
