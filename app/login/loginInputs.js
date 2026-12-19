'use client'

import Link from 'next/link'
import CabinetIcon from '@components/CabinetIcon'
import styles from './login.module.css'
import Image from 'next/image'
import { signIn } from 'next-auth/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Input from '@components/Input'
import PhoneInput from '@components/PhoneInput'
import YandexAuthButton from '@components/YandexAuthButton'
import { reachGoal, reachGoalOnce } from '@helpers/metrikaGoals'
import useSnackbar from '@helpers/useSnackbar'

const normalizePhone = (value) => {
  if (!value) return ''
  const digits = String(value).replace(/[^\d]/g, '')
  if (digits.length === 10) return `7${digits}`
  if (digits.length === 11 && digits.startsWith('8'))
    return `7${digits.slice(1)}`
  return digits
}

const formatPhoneForDisplay = (value) => {
  const digits = String(value || '').replace(/[^\d]/g, '')
  if (digits.length === 11) {
    const normalized = digits.startsWith('8') ? `7${digits.slice(1)}` : digits
    const local = normalized.slice(1)
    return `+7 (${local.slice(0, 3)}) ${local.slice(3, 6)}-${local.slice(
      6,
      8
    )}-${local.slice(8, 10)}`
  }
  return value || ''
}

const getPhoneForTel = (value) => {
  const digits = String(value || '').replace(/[^\d]/g, '')
  if (digits.length !== 11) return ''
  if (digits.startsWith('8')) return `+7${digits.slice(1)}`
  if (digits.startsWith('7')) return `+${digits}`
  return ''
}

const createVerifyState = () => ({
  callId: null,
  status: 'idle',
  verified: false,
  authPhone: '',
  urlImage: '',
  smsRequested: false,
  smsCode: '',
  debugCode: '',
  loadingStart: false,
  loadingCheck: false,
  loadingSmsSend: false,
  loadingSmsCheck: false,
  smsAvailableAt: null,
  smsReady: false,
})

const getErrorMessage = (json, fallback) =>
  json?.error?.message || json?.error || fallback

const getVkAuthErrorCode = (json) =>
  json?.error?.code || (typeof json?.error === 'string' ? json.error : '')

const getVkAuthErrorMessage = (json) => {
  const code = getVkAuthErrorCode(json)
  if (code === 'VK_PROFILE_NOT_FOUND') return 'Профиль VK не найден'
  if (code === 'VK_PHONE_REQUIRED')
    return 'VK ID не передал номер телефона. Проверьте настройки профиля VK.'
  if (code === 'VK_CONFIG_MISSING')
    return 'Авторизация VK ID временно недоступна'
  if (code === 'VK_EXCHANGE_FAILED')
    return 'Не удалось подтвердить вход через VK ID'
  if (code === 'VK_USERINFO_FAILED') return 'Не удалось получить профиль VK ID'
  if (code === 'VK_USER_CREATE_FAILED')
    return 'Не удалось создать аккаунт через VK ID'
  if (code === 'VK_USER_DUPLICATE_CONFLICT')
    return 'Конфликт данных аккаунта. Обратитесь в поддержку'
  if (code === 'AUTH_SECRET_NOT_SET')
    return 'Ошибка конфигурации авторизации на сервере'
  if (code === 'INVALID_VK_PAYLOAD') return 'Некорректные данные VK ID'
  return getErrorMessage(json, 'VK ID auth failed')
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  return { res, json }
}

function PasswordInput({ label, value, onChange, autoComplete }) {
  const [shown, setShown] = useState(false)
  return (
    <Input
      label={label}
      ariaLabel={label}
      value={value}
      onChange={onChange}
      type={shown ? 'text' : 'password'}
      autoComplete={autoComplete}
      fullWidth
      noMargin
      postfix={
        <button
          type="button"
          className={styles.reveal}
          aria-label={`${shown ? 'Скрыть' : 'Показать'} ${label === 'Повторите пароль' ? 'повтор пароля' : label.toLowerCase()}`}
          onClick={() => setShown((prev) => !prev)}
        >
          <CabinetIcon name={shown ? 'eyeOff' : 'eye'} />
        </button>
      }
    />
  )
}

const LegalConsent = ({ checked, onChange, children }) => (
  <label className={styles.consent}>
    <input
      type="checkbox"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
    />
    <span>{children}</span>
  </label>
)

const RegistrationLegalConsents = ({
  termsAccepted,
  onTermsAcceptedChange,
  privacyAccepted,
  onPrivacyAcceptedChange,
  personalDataAccepted,
  onPersonalDataAcceptedChange,
}) => (
  <div className={styles.consents}>
    <LegalConsent checked={termsAccepted} onChange={onTermsAcceptedChange}>
      Я принимаю{' '}
      <Link
        href="/terms"
        className="text-general"
        target="_blank"
        rel="noreferrer"
      >
        Пользовательское соглашение
      </Link>
      .
    </LegalConsent>
    <LegalConsent checked={privacyAccepted} onChange={onPrivacyAcceptedChange}>
      Я ознакомился с{' '}
      <Link
        href="/privacy"
        className="text-general"
        target="_blank"
        rel="noreferrer"
      >
        Политикой обработки персональных данных
      </Link>
      .
    </LegalConsent>
    <LegalConsent
      checked={personalDataAccepted}
      onChange={onPersonalDataAcceptedChange}
    >
      Я отдельно даю{' '}
      <Link
        href="/personal-data-consent"
        className="text-general"
        target="_blank"
        rel="noreferrer"
      >
        согласие на обработку персональных данных
      </Link>
      .
    </LegalConsent>
  </div>
)

const AuthMethodHeading = ({ children }) => (
  <div className={styles.method}>
    <div aria-hidden="true" />
    <span className="min-w-0">{children}</span>
    <div aria-hidden="true" />
  </div>
)

function validate_login(
  event,
  phone,
  password,
  setSubmitting,
  phoneDigits,
  setPhoneHint,
  snackbar,
  callbackUrl
) {
  event.preventDefault()
  if (!phone || !password) return
  setPhoneHint(false)
  setSubmitting(true)

  signIn('credentials', {
    phone,
    password,
    redirect: false,
  })
    .then((result) => {
      if (result?.error) {
        if (phoneDigits !== 11) {
          setPhoneHint(true)
        }
        snackbar.error('Неверный телефон или пароль')
      } else {
        reachGoal('login_success', { method: 'credentials' })
        window.location.replace(callbackUrl)
      }
    })
    .catch(() => {
      snackbar.error('Не удалось войти. Проверьте подключение и повторите попытку.')
    })
    .finally(() => {
      setSubmitting(false)
    })
}

const VerificationBlock = ({
  flow, phone, verifyState, setVerifyState, primaryMethod,
  sendSmsFallback, checkSmsCode, previewOnly,
}) => previewOnly ? null : (
  <div className={styles.verify}>
    <div className={styles.verifyTitle}>Подтверждение телефона</div>
    {!verifyState.callId && !verifyState.smsRequested && !verifyState.verified && (
      <div className="mt-1">
        {primaryMethod === 'sms' ? 'Мы отправим код по СМС.' : 'Для подтверждения нужно будет бесплатно позвонить на указанный номер.'}
      </div>
    )}

    {(verifyState.callId || verifyState.smsRequested) && !verifyState.verified && (
      <div className="mt-2 flex flex-col gap-2">
        {verifyState.authPhone && !verifyState.smsRequested && (
          <div className={styles.confirmNumber}>
            Подтвердите номер телефона, позвонив на{' '}
            <span className="font-semibold text-black">
              {formatPhoneForDisplay(verifyState.authPhone)}
            </span>
            . Звонок бесплатный.
          </div>
        )}
        {verifyState.urlImage && !verifyState.smsRequested && (
          <div className="hidden md:block">
            <div className="mb-2">
              Или отсканируйте QR-код:
            </div>
            <div className="inline-flex rounded-md bg-white p-2">
              <Image
                src={verifyState.urlImage}
                alt="QR-код для подтверждения телефона"
                width={120}
                height={120}
                className="h-[120px] w-[120px]"
                unoptimized
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          {getPhoneForTel(verifyState.authPhone) && !verifyState.smsRequested && (
            <a
              href={`tel:${getPhoneForTel(verifyState.authPhone)}`}
              className="ui-btn ui-btn-secondary w-full cursor-pointer rounded-md"
            >
              Позвонить
            </a>
          )}

          {!verifyState.smsReady && (
            <div className="w-full text-center">
              {verifyState.smsRequested ? 'Код отправлен. Повторный запрос будет доступен через минуту.' : 'Кнопка SMS станет доступна через 60 секунд.'}
            </div>
          )}

          {verifyState.smsReady && (
            <button
              type="button"
              className="ui-btn ui-btn-secondary w-full cursor-pointer rounded-md"
              onClick={() => sendSmsFallback({ flow, phone, setVerifyState })}
              disabled={verifyState.loadingSmsSend}
            >
              {verifyState.loadingSmsSend
                ? 'Отправка SMS...'
                : verifyState.smsRequested ? 'Отправить СМС повторно' : 'Получить код по SMS'}
            </button>
          )}
        </div>
      </div>
    )}

    {verifyState.smsRequested && !verifyState.verified && (
      <div className="mt-3 flex flex-col gap-2">
        <Input
          label="Код из SMS"
          ariaLabel="Код из SMS"
          autoComplete="one-time-code"
          inputMode="numeric"
          value={verifyState.smsCode}
          onChange={(value) =>
            setVerifyState((prev) => ({
              ...prev,
              smsCode: String(value || ''),
            }))
          }
          className="w-full"
          noMargin
        />

        {verifyState.debugCode && (
          <div className="text-[11px] text-gray-500">
            Тестовый код (dev):{' '}
            <span className="font-semibold">{verifyState.debugCode}</span>
          </div>
        )}

        <button
          type="button"
          className="ui-btn ui-btn-secondary w-full"
          onClick={() =>
            checkSmsCode({
              flow,
              phone,
              code: verifyState.smsCode,
              setVerifyState,
            })
          }
          disabled={verifyState.loadingSmsCheck}
        >
          {verifyState.loadingSmsCheck ? 'Проверка...' : 'Подтвердить код'}
        </button>
      </div>
    )}

    {verifyState.verified && (
      <div className={styles.success} role="status">
        Телефон подтвержден
      </div>
    )}
  </div>
)

const LoginInputs = ({
  callbackUrl = '/cabinet',
  initialMode = 'login',
  initialReferrerId = '',
  initialPhone = '',
  previewOnly = false,
  primaryMethod = 'call',
}) => {
  const vkOneTapContainerRef = useRef(null)
  const snackbar = useSnackbar()
  const [vkConfig, setVkConfig] = useState({
    loaded: false,
    allowVkAuth: false,
    appId: '',
    redirectUri: '',
    scope: 'phone email',
    debug: false,
  })
  const [vkLoading, setVkLoading] = useState(false)
  const [vkRenderNonce, setVkRenderNonce] = useState(0)
  const [mode, setMode] = useState(
    initialMode === 'register' ? 'register' : 'login'
  )
  const vkAuthEnabled = !previewOnly && vkConfig.loaded && vkConfig.allowVkAuth
  const yandexAuthEnabled = !previewOnly && vkConfig.loaded && vkConfig.allowYandexAuth && callbackUrl !== '/auth/yandex/complete'
  const yandexStartUrl = `/api/yandex-id/start${initialReferrerId ? `?ref=${encodeURIComponent(initialReferrerId)}` : ''}`
  const [loginPhone, setLoginPhone] = useState(initialPhone || null)
  const [loginPassword, setLoginPassword] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const [resetPhone, setResetPhone] = useState(initialPhone || null)
  const [resetPassword, setResetPassword] = useState('')
  const [isResetLoading, setIsResetLoading] = useState(false)
  const [resetVerify, setResetVerify] = useState(createVerifyState)

  const [registerPhone, setRegisterPhone] = useState(initialPhone || null)
  const [registerPassword, setRegisterPassword] = useState('')
  const [registerPasswordRepeat, setRegisterPasswordRepeat] = useState('')
  const [isRegisterLoading, setIsRegisterLoading] = useState(false)
  const [registerTermsAccepted, setRegisterTermsAccepted] = useState(false)
  const [registerPrivacyAccepted, setRegisterPrivacyAccepted] = useState(false)
  const [registerPersonalDataAccepted, setRegisterPersonalDataAccepted] =
    useState(false)
  const [registerVerify, setRegisterVerify] = useState(createVerifyState)

  const [loginPhoneHint, setLoginPhoneHint] = useState(false)
  const [resetPhoneHint, setResetPhoneHint] = useState(false)
  const [registerPhoneHint, setRegisterPhoneHint] = useState(false)

  const hasRegistrationConsents =
    registerTermsAccepted &&
    registerPrivacyAccepted &&
    registerPersonalDataAccepted
  const canUseVkOneTap =
    mode === 'login' || (mode === 'register' && hasRegistrationConsents)

  const loginPhoneDigits = String(normalizePhone(loginPhone)).length
  const resetPhoneDigits = String(normalizePhone(resetPhone)).length
  const registerPhoneDigits = String(normalizePhone(registerPhone)).length

  const resetPhoneNormalized = useMemo(
    () => normalizePhone(resetPhone),
    [resetPhone]
  )
  const registerPhoneNormalized = useMemo(
    () => normalizePhone(registerPhone),
    [registerPhone]
  )

  useEffect(() => {
    if (initialMode !== 'register') return
    reachGoal('registration_page_open', { entry: 'landing' })
  }, [initialMode])

  const startVerification = async ({
    flow,
    phone,
    setPhoneHint,
    setVerifyState,
  }) => {
    if (String(phone).length !== 11) {
      setPhoneHint(true)
      return
    }

    if (flow === 'register') {
      reachGoalOnce('registration_start', { method: 'phone' })
    }

    setVerifyState((prev) => ({
      ...prev,
      loadingStart: true,
      verified: false,
    }))

    try {
      const { res, json } = await postJson('/api/phone/verify/start', {
        phone,
        flow,
        method: 'preferred',
      })

      if (!res.ok || json?.success === false) {
        snackbar.error(getErrorMessage(json, 'Не удалось начать подтверждение телефона'))
        return
      }

      setVerifyState((prev) => ({
        ...prev,
        callId: json?.data?.id ?? null,
        status: 'pending',
        verified: Boolean(json?.data?.alreadyConfirmed),
        authPhone: json?.data?.auth_phone ?? '',
        urlImage: json?.data?.url_image ?? '',
        smsRequested: json?.data?.method === 'sms',
        smsCode: '',
        debugCode: json?.data?.debugCode ?? '',
        smsAvailableAt: Date.now() + (json?.data?.cooldownSec || 60) * 1000,
        smsReady: false,
      }))
    } catch (error) {
      snackbar.error('Не удалось начать подтверждение телефона')
    } finally {
      setVerifyState((prev) => ({ ...prev, loadingStart: false }))
    }
  }

  const checkVerification = useCallback(async ({
    flow,
    phone,
    callId,
    setVerifyState,
    silent = false,
  }) => {
    if (!callId) return

    if (!silent) {
      setVerifyState((prev) => ({ ...prev, loadingCheck: true }))
    }

    try {
      const { res, json } = await postJson('/api/phone/verify/check', {
        phone,
        flow,
        callId,
      })

      if (!res.ok || json?.success === false) {
        if (!silent && json?.error?.code !== 'CHECK_RATE_LIMIT') {
          snackbar.error(getErrorMessage(json, 'Не удалось проверить звонок'))
        }
        return
      }

      const status = json?.data?.status || 'pending'
      const confirmed = Boolean(json?.data?.confirmed)

      if (flow === 'register' && confirmed) {
        reachGoalOnce('registration_phone_verified', { method: 'call' })
      }

      setVerifyState((prev) => ({
        ...prev,
        status,
        verified: prev.verified || confirmed,
      }))
    } catch (error) {
      if (!silent) {
        snackbar.error('Не удалось проверить звонок')
      }
    } finally {
      if (!silent) {
        setVerifyState((prev) => ({ ...prev, loadingCheck: false }))
      }
    }
  }, [snackbar])

  const sendSmsFallback = async ({ flow, phone, setVerifyState }) => {
    setVerifyState((prev) => ({ ...prev, loadingSmsSend: true }))

    try {
      const { res, json } = await postJson('/api/phone/verify/sms/send', {
        phone,
        flow,
      })

      if (!res.ok || json?.success === false) {
        snackbar.error(getErrorMessage(json, 'Не удалось отправить SMS-код'))
        return
      }

      setVerifyState((prev) => ({
        ...prev,
        smsRequested: true,
        verified: Boolean(json?.data?.alreadyConfirmed) || prev.verified,
        debugCode: json?.data?.debugCode ?? '',
        smsAvailableAt: Date.now() + (json?.data?.cooldownSec || 60) * 1000,
        smsReady: false,
      }))

      if (!json?.data?.alreadyConfirmed) snackbar.success('SMS-код отправлен')
    } catch (error) {
      snackbar.error('Не удалось отправить SMS-код')
    } finally {
      setVerifyState((prev) => ({ ...prev, loadingSmsSend: false }))
    }
  }

  const checkSmsCode = async ({ flow, phone, code, setVerifyState }) => {
    if (!String(code || '').trim()) {
      snackbar.error('Введите код из SMS')
      return
    }

    setVerifyState((prev) => ({ ...prev, loadingSmsCheck: true }))

    try {
      const { res, json } = await postJson('/api/phone/verify/sms/check', {
        phone,
        flow,
        code,
      })

      if (!res.ok || json?.success === false) {
        snackbar.error(getErrorMessage(json, 'Неверный код'))
        return
      }

      if (flow === 'register') {
        reachGoalOnce('registration_phone_verified', { method: 'sms' })
      }

      setVerifyState((prev) => ({
        ...prev,
        verified: true,
        status: 'ok',
      }))
    } catch (error) {
      snackbar.error('Не удалось проверить SMS-код')
    } finally {
      setVerifyState((prev) => ({ ...prev, loadingSmsCheck: false }))
    }
  }

  const submitReset = async (event) => {
    event.preventDefault()

    if (previewOnly || !resetPhone) return

    if (!resetVerify.verified) {
      await startVerification({
        flow: 'recovery',
        phone: resetPhoneNormalized,
        setPhoneHint: setResetPhoneHint,
        setVerifyState: setResetVerify,
      })
      return
    }

    if (!resetPassword) return
    if (String(resetPassword).length < 8) {
      snackbar.error('Пароль должен быть не менее 8 символов')
      return
    }

    setIsResetLoading(true)

    try {
      const { res, json } = await postJson('/api/phone/verify/finalize', {
        phone: resetPhoneNormalized,
        password: resetPassword,
        flow: 'recovery',
      })

      if (!res.ok || json?.success === false) {
        snackbar.error(getErrorMessage(json, 'Не удалось восстановить пароль'))
        return
      }

      snackbar.success('Пароль обновлен. Войдите с новым паролем.')
      setResetPhone('')
      setResetPassword('')
      setResetVerify(createVerifyState())
      setMode('login')
    } catch (error) {
      snackbar.error('Не удалось восстановить пароль')
    } finally {
      setIsResetLoading(false)
    }
  }

  const submitRegister = async (event) => {
    event.preventDefault()

    if (previewOnly || !registerPhone) return

    if (!registerVerify.verified) {
      await startVerification({
        flow: 'register',
        phone: registerPhoneNormalized,
        setPhoneHint: setRegisterPhoneHint,
        setVerifyState: setRegisterVerify,
      })
      return
    }

    if (!registerPassword || !registerPasswordRepeat) return

    if (!registerTermsAccepted) {
      snackbar.error('Необходимо принять Пользовательское соглашение')
      return
    }

    if (!registerPrivacyAccepted) {
      snackbar.error('Необходимо принять Политику конфиденциальности')
      return
    }

    if (!registerPersonalDataAccepted) {
      snackbar.error('Необходимо дать согласие на обработку персональных данных')
      return
    }

    if (registerPassword !== registerPasswordRepeat) {
      snackbar.error('Пароли не совпадают')
      return
    }

    if (String(registerPassword).length < 8) {
      snackbar.error('Пароль должен быть не менее 8 символов')
      return
    }

    setIsRegisterLoading(true)

    try {
      const { res, json } = await postJson('/api/phone/verify/finalize', {
        phone: registerPhoneNormalized,
        password: registerPassword,
        flow: 'register',
        consentTerms: registerTermsAccepted,
        consentPrivacyPolicy: registerPrivacyAccepted,
        consentPersonalData: registerPersonalDataAccepted,
        consentToMailing: false,
        referrerId: initialReferrerId || undefined,
      })

      if (!res.ok || json?.success === false) {
        snackbar.error(getErrorMessage(json, 'Не удалось зарегистрироваться'))
        return
      }

      const signInResult = await signIn('credentials', {
        phone: registerPhoneNormalized,
        password: registerPassword,
        redirect: false,
      })

      if (signInResult?.error) {
        reachGoalOnce('registration_success', { method: 'phone' })
        snackbar.success('Регистрация успешна. Войдите в кабинет.')
        setRegisterPhone(initialPhone || null)
        setRegisterPassword('')
        setRegisterPasswordRepeat('')
        setRegisterTermsAccepted(false)
        setRegisterPrivacyAccepted(false)
        setRegisterPersonalDataAccepted(false)
        setRegisterVerify(createVerifyState())
        setMode('login')
        return
      }

      reachGoalOnce('registration_success', { method: 'phone' })
      window.location.replace(callbackUrl)
    } catch (error) {
      snackbar.error('Не удалось зарегистрироваться')
    } finally {
      setIsRegisterLoading(false)
    }
  }

  useEffect(() => {
    if (!registerVerify.smsAvailableAt || registerVerify.smsReady) return
    const delayMs = Math.max(
      0,
      Number(registerVerify.smsAvailableAt) - Date.now()
    )
    const timer = setTimeout(() => {
      setRegisterVerify((prev) => ({ ...prev, smsReady: true }))
    }, delayMs)
    return () => clearTimeout(timer)
  }, [registerVerify.smsAvailableAt, registerVerify.smsReady])

  useEffect(() => {
    if (!resetVerify.smsAvailableAt || resetVerify.smsReady) return
    const delayMs = Math.max(0, Number(resetVerify.smsAvailableAt) - Date.now())
    const timer = setTimeout(() => {
      setResetVerify((prev) => ({ ...prev, smsReady: true }))
    }, delayMs)
    return () => clearTimeout(timer)
  }, [resetVerify.smsAvailableAt, resetVerify.smsReady])

  useEffect(() => {
    if (!registerVerify.callId || registerVerify.verified || registerVerify.smsRequested) return
    if (registerVerify.status === 'expired') return

    const interval = setInterval(() => {
      checkVerification({
        flow: 'register',
        phone: registerPhoneNormalized,
        callId: registerVerify.callId,
        setVerifyState: setRegisterVerify,
        silent: true,
      })
    }, 3000)

    return () => clearInterval(interval)
  }, [
    checkVerification,
    registerVerify.callId,
    registerVerify.verified,
    registerVerify.smsRequested,
    registerVerify.status,
    registerPhoneNormalized,
  ])

  useEffect(() => {
    if (!resetVerify.callId || resetVerify.verified || resetVerify.smsRequested) return
    if (resetVerify.status === 'expired') return

    const interval = setInterval(() => {
      checkVerification({
        flow: 'recovery',
        phone: resetPhoneNormalized,
        callId: resetVerify.callId,
        setVerifyState: setResetVerify,
        silent: true,
      })
    }, 3000)

    return () => clearInterval(interval)
  }, [
    checkVerification,
    resetVerify.callId,
    resetVerify.verified,
    resetVerify.smsRequested,
    resetVerify.status,
    resetPhoneNormalized,
  ])

  useEffect(() => {
    let isMounted = true

    fetch('/api/global/auth/vk-status', { cache: 'no-store' })
      .then((response) => response.json())
      .then((json) => {
        if (!isMounted) return
        setVkConfig({
          loaded: true,
          allowVkAuth: Boolean(json?.data?.allowVkAuth),
          allowYandexAuth: Boolean(json?.data?.allowYandexAuth),
          appId: json?.data?.appId || '',
          redirectUri: json?.data?.redirectUri || '',
          scope: json?.data?.scope || 'phone email',
          debug: Boolean(json?.data?.debug),
        })
      })
      .catch(() => {
        if (!isMounted) return
        setVkConfig((prev) => ({ ...prev, loaded: true, allowVkAuth: false }))
      })

    return () => {
      isMounted = false
    }
  }, [])

  useEffect(() => {
    if (!vkAuthEnabled || !canUseVkOneTap) return
    if (typeof window === 'undefined') return
    const appId = Number(vkConfig.appId || 0)
    if (!Number.isFinite(appId) || appId <= 0) return
    const redirectUrl =
      vkConfig.redirectUri || `${window.location.origin}/api/vk-id/callback`
    const container = vkOneTapContainerRef.current
    if (!container) return
    container.innerHTML = ''

    let isMounted = true
    const scriptId = 'vkid-sdk-script'

    const bootstrapVkOneTap = () => {
      if (!isMounted || !('VKIDSDK' in window)) return
      const VKID = window.VKIDSDK

      try {
        VKID.Config.init({
          app: appId,
          redirectUrl,
          responseMode: VKID.ConfigResponseMode.Callback,
          source: VKID.ConfigSource.LOWCODE,
          scope: vkConfig.scope || 'phone email',
        })

        const oneTap = new VKID.OneTap()
        oneTap
          .render({
            container,
            showAlternativeLogin: true,
          })
          .on(VKID.WidgetEvents.ERROR, (error) => {
            console.error('[VK One Tap] render error', error)
          })
          .on(VKID.OneTapInternalEvents.LOGIN_SUCCESS, async (payload) => {
            try {
              setVkLoading(true)
              const code = payload?.code
              const deviceId = payload?.device_id
              if (vkConfig.debug) {
                console.log('[VK One Tap debug] LOGIN_SUCCESS payload', {
                  keys: Object.keys(payload || {}),
                  hasCode: Boolean(code),
                  hasDeviceId: Boolean(deviceId),
                  hasCodeVerifier: Boolean(
                    payload?.code_verifier || payload?.codeVerifier
                  ),
                  hasState: Boolean(payload?.state),
                  type: payload?.type || '',
                })
              }
              if (!code || !deviceId) {
                throw new Error('VKID payload is missing code/device_id')
              }

              const codeVerifier =
                payload?.code_verifier || payload?.codeVerifier || ''
              let accessToken = ''
              let idToken = ''
              if (!codeVerifier && VKID?.Auth?.exchangeCode) {
                const exchangeData = await VKID.Auth.exchangeCode(
                  code,
                  deviceId
                )
                accessToken =
                  exchangeData?.access_token || exchangeData?.accessToken || ''
                idToken = exchangeData?.id_token || exchangeData?.idToken || ''
                if (vkConfig.debug) {
                  console.log('[VK One Tap debug] client exchange result', {
                    keys: Object.keys(exchangeData || {}),
                    hasAccessToken: Boolean(accessToken),
                    hasIdToken: Boolean(idToken),
                    hasUserId: Boolean(
                      exchangeData?.user_id || exchangeData?.userId
                    ),
                    hasEmail: Boolean(exchangeData?.email),
                    hasPhone: Boolean(
                      exchangeData?.phone || exchangeData?.phone_number
                    ),
                    scope: exchangeData?.scope || '',
                  })
                }
              }

              const authResponse = await fetch('/api/vk-id/auth', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  code,
                  deviceId,
                  codeVerifier,
                  accessToken,
                  idToken,
                  state: payload?.state || '',
                  mode,
                  consentTerms:
                    mode === 'register' ? registerTermsAccepted : undefined,
                  consentPrivacyPolicy:
                    mode === 'register' ? registerPrivacyAccepted : undefined,
                  consentPersonalData:
                    mode === 'register'
                      ? registerPersonalDataAccepted
                      : undefined,
                  referrerId:
                    mode === 'register'
                      ? initialReferrerId || undefined
                      : undefined,
                }),
              })
              const authJson = await authResponse.json().catch(() => ({}))
              if (!authResponse.ok || authJson?.success === false) {
                const message = getVkAuthErrorMessage(authJson)
                const code = getVkAuthErrorCode(authJson)
                throw new Error(code ? `${message} (${code})` : message)
              }

              const token = authJson?.data?.authToken
              if (!token) throw new Error('VK ID token missing')

              const result = await signIn('vkid', {
                token,
                redirect: false,
              })
              if (result?.error) throw new Error(result.error)
              if (mode === 'register') {
                reachGoalOnce('registration_success', { method: 'vkid' })
              } else {
                reachGoal('login_success', { method: 'vkid' })
              }
              window.location.replace(callbackUrl)
            } catch (error) {
              console.error('[VK One Tap] auth error', error)
              snackbar.error(error?.message || 'Не удалось авторизоваться через VK ID')
              if (isMounted) setVkRenderNonce((prev) => prev + 1)
            } finally {
              if (isMounted) setVkLoading(false)
            }
          })
      } catch (error) {
        console.error('[VK One Tap] bootstrap error', error)
      }
    }

    const existingScript = document.getElementById(scriptId)
    if (existingScript) {
      bootstrapVkOneTap()
      return () => {
        isMounted = false
      }
    }

    const script = document.createElement('script')
    script.id = scriptId
    script.src = 'https://unpkg.com/@vkid/sdk@2.6.5/dist-sdk/umd/index.js'
    script.async = true
    script.onload = () => bootstrapVkOneTap()
    script.onerror = () => {
      console.error('[VK One Tap] sdk load failed')
    }
    document.head.appendChild(script)

    return () => {
      isMounted = false
    }
  }, [
    callbackUrl,
    canUseVkOneTap,
    initialReferrerId,
    mode,
    registerPersonalDataAccepted,
    registerPrivacyAccepted,
    registerTermsAccepted,
    snackbar,
    vkAuthEnabled,
    vkConfig,
    vkRenderNonce,
  ])

  const headingRef = useRef(null)
  const formPage = useRef(null)
  useEffect(() => {
    const viewport = window.visualViewport
    const keepInputVisible = () => {
      const input = document.activeElement
      if (!(input instanceof HTMLInputElement) || !formPage.current?.contains(input)) return
      const top = viewport?.offsetTop ?? 0
      const bottom = top + (viewport?.height ?? window.innerHeight)
      const rect = input.getBoundingClientRect()
      if (rect.top < top + 8 || rect.bottom > bottom - 8) {
        input.scrollIntoView({ block: 'center', behavior: 'instant' })
      }
    }
    viewport?.addEventListener('resize', keepInputVisible)
    window.addEventListener('resize', keepInputVisible)
    return () => {
      viewport?.removeEventListener('resize', keepInputVisible)
      window.removeEventListener('resize', keepInputVisible)
    }
  }, [])
  const previousMode = useRef(mode)
  useEffect(() => {
    if (previousMode.current === mode) return
    previousMode.current = mode
    headingRef.current?.focus({ preventScroll: true })
    headingRef.current?.scrollIntoView({ block: 'nearest' })
  }, [mode])

  const renderVkAuthBlock = (label) =>
    vkAuthEnabled ? (
      <div className="flex flex-col gap-2">
        <AuthMethodHeading>{label}</AuthMethodHeading>
        {canUseVkOneTap ? (
          <div ref={vkOneTapContainerRef} className="w-full" />
        ) : (
          <div className={styles.vkHint}>
            Примите документы выше, чтобы зарегистрироваться через VK ID.
          </div>
        )}
        {vkLoading ? (
          <div className={styles.vkHint}>
            Авторизация VK ID...
          </div>
        ) : null}
      </div>
    ) : null

  return (
    <main ref={formPage} className={styles.page}>
      <div className={styles.panel}>
        <Link href="/" className={styles.brand} aria-label="Ведело — главная">
          <Image src="/brand/vedelo-mark.svg" width={32} height={36} alt="" />
          Ведело
        </Link>
        <div className={styles.intro}>
          <h1 ref={headingRef} tabIndex={-1}>
            {mode === 'login'
              ? 'Вход в кабинет'
              : mode === 'reset'
                ? 'Восстановление пароля'
                : 'Регистрация'}
          </h1>
          <p>
            {mode === 'login'
              ? vkAuthEnabled || yandexAuthEnabled
                ? 'Выберите способ входа или используйте телефон и пароль.'
                : 'Введите телефон и пароль, чтобы продолжить работу.'
              : previewOnly
                ? 'Это тестовый стенд. Подтверждение телефона отключено.'
                : mode === 'reset'
                  ? 'Подтвердите номер и задайте новый пароль.'
                  : vkAuthEnabled || yandexAuthEnabled
                    ? 'Выберите способ регистрации или подтвердите телефон вручную.'
                    : 'Подтвердите номер телефона и создайте аккаунт.'}
          </p>
        </div>

        {mode === 'login' ? (
          <form
            onSubmit={(event) =>
              validate_login(
                event,
                normalizePhone(loginPhone),
                loginPassword,
                setIsSubmitting,
                loginPhoneDigits,
                setLoginPhoneHint,
                snackbar,
                callbackUrl
              )
            }
            className="flex flex-col gap-4"
          >
            {renderVkAuthBlock('войти через ВКонтакте')}
            {yandexAuthEnabled && (
              <div className="flex flex-col gap-2">
                <AuthMethodHeading>войти через Яндекс</AuthMethodHeading>
                <YandexAuthButton href={yandexStartUrl} />
              </div>
            )}

            {vkAuthEnabled || yandexAuthEnabled ? (
              <AuthMethodHeading>
                войти по номеру телефона и паролю
              </AuthMethodHeading>
            ) : null}

            <div className="flex flex-col gap-3">
              <PhoneInput
                label="Телефон"
                autoComplete="username"
                value={loginPhone}
                onChange={(nextValue) => {
                  setLoginPhone(nextValue)
                  setLoginPhoneHint(false)
                }}
                className="w-full"
                paddingY
                noMargin
              />
              {loginPhoneHint && loginPhoneDigits !== 11 && (
                <div className={styles.error} role="alert">
                  Введите 11 цифр телефона.
                </div>
              )}

              <PasswordInput
                label="Пароль"
                value={loginPassword}
                onChange={setLoginPassword}
                autoComplete="current-password"
              />
            </div>

            <button
              className="ui-btn ui-btn-primary w-full"
              type="submit"
              disabled={!loginPhone || !loginPassword || isSubmitting}
            >
              {isSubmitting ? 'Вход...' : 'Войти'}
            </button>
          </form>
        ) : mode === 'reset' ? (
          <form onSubmit={submitReset} className="flex flex-col gap-4">
            <PhoneInput
              label="Телефон"
              autoComplete="tel"
              value={resetPhone}
              onChange={(nextValue) => {
                setResetPhone(nextValue)
                setResetPhoneHint(false)
                setResetVerify(createVerifyState())
              }}
              className="w-full"
              paddingY
              noMargin
            />
            {resetPhoneHint && resetPhoneDigits !== 11 && (
              <div className={styles.error} role="alert">
                Введите 11 цифр телефона.
              </div>
            )}

            <VerificationBlock
              previewOnly={previewOnly}
              primaryMethod={primaryMethod}
              sendSmsFallback={sendSmsFallback}
              checkSmsCode={checkSmsCode}
              flow="recovery"
              phone={resetPhoneNormalized}
              verifyState={resetVerify}
              setVerifyState={setResetVerify}
            />

            {resetVerify.verified && (
              <PasswordInput
                label="Новый пароль"
                value={resetPassword}
                onChange={setResetPassword}
                autoComplete="new-password"
              />
            )}

            {(resetVerify.verified || (!resetVerify.callId && !resetVerify.smsRequested)) && (
              <button
                type="submit"
                className="ui-btn ui-btn-primary w-full"
                disabled={
                  previewOnly ||
                  !resetPhone ||
                  isResetLoading ||
                  resetVerify.loadingStart ||
                  (resetVerify.verified && !resetPassword)
                }
              >
                {!resetVerify.verified
                  ? resetVerify.loadingStart
                    ? 'Запрос...'
                    : 'Подтвердить номер'
                  : isResetLoading
                    ? 'Сохранение...'
                    : 'Сбросить пароль'}
              </button>
            )}
          </form>
        ) : (
          <form onSubmit={submitRegister} className="flex flex-col gap-4">
            <RegistrationLegalConsents
              termsAccepted={registerTermsAccepted}
              onTermsAcceptedChange={setRegisterTermsAccepted}
              privacyAccepted={registerPrivacyAccepted}
              onPrivacyAcceptedChange={setRegisterPrivacyAccepted}
              personalDataAccepted={registerPersonalDataAccepted}
              onPersonalDataAcceptedChange={setRegisterPersonalDataAccepted}
            />

            {renderVkAuthBlock('зарегистрироваться через ВКонтакте')}
            {yandexAuthEnabled && (
              <div className="flex flex-col gap-2">
                <AuthMethodHeading>
                  зарегистрироваться через Яндекс
                </AuthMethodHeading>
                <YandexAuthButton href={yandexStartUrl} />
              </div>
            )}

            {vkAuthEnabled || yandexAuthEnabled ? (
              <AuthMethodHeading>или по номеру телефона</AuthMethodHeading>
            ) : null}

            <PhoneInput
              label="Телефон"
              autoComplete="tel"
              value={registerPhone}
              disabled={Boolean(initialPhone)}
              onChange={(nextValue) => {
                setRegisterPhone(nextValue)
                setRegisterPhoneHint(false)
                setRegisterVerify(createVerifyState())
              }}
              className="w-full"
              paddingY
              noMargin
            />
            {registerPhoneHint && registerPhoneDigits !== 11 && (
              <div className={styles.error} role="alert">
                Введите 11 цифр телефона.
              </div>
            )}

            <VerificationBlock
              previewOnly={previewOnly}
              primaryMethod={primaryMethod}
              sendSmsFallback={sendSmsFallback}
              checkSmsCode={checkSmsCode}
              flow="register"
              phone={registerPhoneNormalized}
              verifyState={registerVerify}
              setVerifyState={setRegisterVerify}
            />

            {registerVerify.verified && (
              <>
                <PasswordInput
                  label="Пароль"
                  value={registerPassword}
                  onChange={setRegisterPassword}
                  autoComplete="new-password"
                />

                <PasswordInput
                  label="Повторите пароль"
                  value={registerPasswordRepeat}
                  onChange={setRegisterPasswordRepeat}
                  autoComplete="new-password"
                />
              </>
            )}

            {(registerVerify.verified || (!registerVerify.callId && !registerVerify.smsRequested)) && (
              <button
                type="submit"
                className="ui-btn ui-btn-primary w-full"
                disabled={
                  previewOnly ||
                  !registerPhone ||
                  isRegisterLoading ||
                  registerVerify.loadingStart ||
                  (registerVerify.verified &&
                    (!registerPassword ||
                      !registerPasswordRepeat ||
                      !registerTermsAccepted ||
                      !registerPrivacyAccepted ||
                      !registerPersonalDataAccepted))
                }
              >
                {!registerVerify.verified
                  ? registerVerify.loadingStart
                    ? 'Запрос...'
                    : 'Подтвердить номер'
                  : isRegisterLoading
                    ? 'Создание...'
                    : 'Создать аккаунт'}
              </button>
            )}
          </form>
        )}

        {mode === 'login' ? (
          <div className={styles.links}>
            <button
              type="button"
              onClick={() => setMode('reset')}
            >
              Забыли пароль?
            </button>
            <button
              type="button"
              onClick={() => {
                reachGoal('registration_page_open', { entry: 'login' })
                setMode('register')
              }}
            >
              Создать аккаунт
            </button>
            <Link href="/">
              На главную
            </Link>
          </div>
        ) : (
          <div className={styles.links}>
            {mode === 'register' && initialReferrerId ? (
              <a
                href={`vedelo://login?mode=register&ref=${encodeURIComponent(initialReferrerId)}`}
                className="text-general w-full cursor-pointer text-center text-sm font-medium underline"
              >
                Продолжить в установленном приложении Android
              </a>
            ) : null}
            <button
              type="button"
              onClick={() => setMode('login')}
            >
              Вернуться ко входу
            </button>
            <Link href="/">
              На главную
            </Link>
          </div>
        )}
      </div>
    </main>
  )
}

export default LoginInputs
