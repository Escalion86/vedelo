'use client'

import Image from 'next/image'
import Input from '@components/Input'
import styles from './login.module.css'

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

export default VerificationBlock
