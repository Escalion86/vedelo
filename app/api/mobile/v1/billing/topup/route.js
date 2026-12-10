import crypto from 'crypto'
import Payments from '@models/Payments'
import Users from '@models/Users'
import dbConnect from '@server/dbConnect'
import { getBillingConfig } from '@server/billingConfig'
import getRequestContext from '@server/getRequestContext'
import { getMobileBillingUserFilter } from '@server/mobile/billingStore'
import { mobileError, mobileSuccess } from '@server/mobile/routeHelpers'
import { createOzonBillingPayment, OzonBillingError } from '@server/ozonBilling'
import {
  createTochkaPayment,
  getTochkaOperationId,
  getTochkaPaymentUrl,
  isTochkaConfigured,
  normalizeAmount,
} from '@server/tochka'
import { createYookassaPayment, isYookassaConfigured } from '@server/yookassa'
import { resolveTrustedRequestOrigin } from '@server/trustedOrigin'

const MIN_AMOUNT = 100
const MAX_AMOUNT = 300000

const getReturnUrl = (req) => `${resolveTrustedRequestOrigin(req)}/payment?mobile=1`

export const POST = async (req) => {
  const context = await getRequestContext(req)
  if (!context.user?._id || !context.tenantId) {
    return mobileError('UNAUTHORIZED', 'Не авторизован', 401)
  }
  const body = await req.json().catch(() => ({}))
  const amount = Number(body?.amount ?? 0)
  if (!Number.isFinite(amount) || amount < MIN_AMOUNT || amount > MAX_AMOUNT) {
    return mobileError(
      'TOPUP_AMOUNT_INVALID',
      `Сумма должна быть от ${MIN_AMOUNT} до ${MAX_AMOUNT} руб.`,
      400,
      'amount'
    )
  }
  await dbConnect()
  const { paymentProvider, paymentProviderConfigured } = await getBillingConfig()
  if (body?.expectedPaymentProvider === 'ozon-pay' && paymentProvider !== 'ozon-pay') {
    return mobileError('PAYMENT_PROVIDER_CHANGED', 'Способ оплаты изменился. Проверьте историю платежей.', 409)
  }
  if (!paymentProviderConfigured) {
    return mobileError('PAYMENT_UNAVAILABLE', 'Пополнение пока недоступно', 503)
  }
  const returnUrl = getReturnUrl(req)
  if (paymentProvider === 'ozon-pay') {
    try {
      const { data, status } = await createOzonBillingPayment({
        body: { purpose: 'balance', amount, idempotenceKey: body?.idempotenceKey },
        userId: context.user._id,
        tenantId: context.tenantId,
        returnUrl,
      })
      return mobileSuccess(data, status)
    } catch (error) {
      if (error instanceof OzonBillingError) return mobileError(error.code || 'PAYMENT_CREATE_FAILED', error.message, error.status)
      return mobileError('PAYMENT_CREATE_FAILED', 'Не удалось создать платёж', 502)
    }
  }
  const isTochka = paymentProvider === 'tochka'
  if (!(isTochka ? isTochkaConfigured() : paymentProvider === 'yookassa' && isYookassaConfigured())) {
    return mobileError('PAYMENT_UNAVAILABLE', 'Пополнение пока недоступно', 503)
  }
  const user = await Users.findOne(
    getMobileBillingUserFilter({
      userId: context.user._id,
      tenantId: context.tenantId,
    })
  )
  if (!user) return mobileError('USER_NOT_FOUND', 'Пользователь не найден', 404)

  const idempotenceKey = crypto.randomUUID()
  const payment = await Payments.create({
    userId: user._id,
    tenantId: context.tenantId,
    tariffId: null,
    amount,
    type: 'topup',
    source: paymentProvider,
    status: 'pending',
    purpose: 'balance',
    provider: paymentProvider,
    idempotenceKey,
    comment: 'Пополнение баланса Ведело из Android',
  })
  try {
    const checkout = {
      amount,
      description: 'Пополнение баланса Ведело',
      idempotenceKey,
      returnUrl,
      user,
    }
    const providerPayment = isTochka
      ? await createTochkaPayment(checkout)
      : await createYookassaPayment({
          ...checkout,
          metadata: {
            paymentId: String(payment._id),
            userId: String(user._id),
            tenantId: String(context.tenantId),
            purpose: 'balance',
          },
        })
    const operationId = isTochka ? getTochkaOperationId(providerPayment) : providerPayment.id
    const confirmationUrl = isTochka ? getTochkaPaymentUrl(providerPayment) : providerPayment.confirmation?.confirmation_url
    payment.providerPaymentId = operationId
    payment.rawProviderStatus = isTochka ? 'CREATED' : providerPayment.status || ''
    payment.confirmationUrl = confirmationUrl || ''
    await payment.save()
    if (!operationId || !confirmationUrl) {
      throw new Error('Банк не вернул ссылку на оплату')
    }
    return mobileSuccess(
      {
        paymentId: String(payment._id),
        status: payment.rawProviderStatus,
        amount: normalizeAmount(amount),
        confirmationUrl,
      },
      201
    )
  } catch {
    payment.status = 'failed'
    payment.rawProviderStatus = 'create_failed'
    await payment.save()
    return mobileError(
      'PAYMENT_CREATE_FAILED',
      'Не удалось создать платёж',
      502
    )
  }
}
