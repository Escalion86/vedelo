import { canSelectTariff } from '@helpers/personalTariffs.mjs'
import mongoose from 'mongoose'
import { NextResponse } from 'next/server'
import dbConnect from '@server/dbConnect'
import getTenantContext from '@server/getTenantContext'
import Payments from '@models/Payments'
import Tariffs from '@models/Tariffs'
import Users from '@models/Users'
import { canCreateBillingPayment } from '@server/billingConfig'
import personalTariffs from '@server/personalTariffs'
import {
  createTochkaPayment,
  getTochkaOperationId,
  getTochkaPaymentUrl,
  isTochkaConfigured,
  normalizeAmount,
} from '@server/tochka'
import { resolveTrustedRequestOrigin } from '@server/trustedOrigin'
import {
  claimPaymentIntent,
  getReusablePaymentIntentData,
  resolvePaymentIdempotenceKey,
} from '@server/paymentIntent'

const MIN_TOPUP_AMOUNT = 100
const MAX_TOPUP_AMOUNT = 300000

const resolveReturnUrl = (req, paymentId) => {
  const origin = resolveTrustedRequestOrigin(req)
  return `${origin.replace(/\/$/, '')}/cabinet/tariff-select?payment=tochka&paymentId=${paymentId}`
}

export const POST = async (req) => {
  const body = await req.json().catch(() => ({}))
  const { user, tenantId } = await getTenantContext()
  if (!user?._id || !tenantId) {
    return NextResponse.json(
      { success: false, error: 'Не авторизован' },
      { status: 401 }
    )
  }
  if (!(await canCreateBillingPayment('tochka', user))) {
    return NextResponse.json({ success: false, error: 'Способ оплаты изменился. Обновите страницу' }, { status: 409 })
  }
  if (!isTochkaConfigured()) {
    return NextResponse.json(
      { success: false, error: 'Точка не настроена' },
      { status: 503 }
    )
  }

  await dbConnect()

  const dbUser = await Users.findOne({
    _id: user._id, $or: [{ tenantId }, { tenantId: null, _id: tenantId }],
  })
  if (!dbUser) {
    return NextResponse.json(
      { success: false, error: 'Пользователь не найден' },
      { status: 404 }
    )
  }

  const purpose = body?.purpose === 'tariff' ? 'tariff' : 'balance'
  let tariff = null
  let tariffOrder
  let amount = Number(body?.amount ?? 0)
  let description = 'Пополнение баланса Ведело'

  if (purpose === 'tariff') {
    if (typeof body?.tariffId !== 'string' || !mongoose.isValidObjectId(body.tariffId)) return NextResponse.json({ success: false, error: 'Тариф не найден' }, { status: 400 })
    tariff = await Tariffs.findById(body.tariffId).lean()
    if (!canSelectTariff(dbUser, tariff)) {
      return NextResponse.json(
        { success: false, error: 'Тариф не найден' },
        { status: 404 }
      )
    }
    const prepared = await personalTariffs.prepare({
      user: dbUser, tariff, months: body.months, quoteKey: body.quoteKey, upgrade: body.upgrade,
    })
    if (!prepared.ok)
      return NextResponse.json({ success: false, error: prepared.error }, { status: prepared.status })
    tariffOrder = prepared.order
    amount = tariffOrder.paymentAmount
    description = tariffOrder.upgrade
      ? `Доплата за повышение тарифа до «${tariff.title}»`
      : `Оплата тарифа ${tariff.title} на ${tariffOrder.months} мес.`
  }

  if (!Number.isFinite(amount) || amount < MIN_TOPUP_AMOUNT || amount > MAX_TOPUP_AMOUNT) {
    return NextResponse.json(
      {
        success: false,
        error: `Сумма должна быть от ${MIN_TOPUP_AMOUNT} до ${MAX_TOPUP_AMOUNT} руб.`,
      },
      { status: 400 }
    )
  }

  const resolvedKey = resolvePaymentIdempotenceKey(body?.idempotenceKey)
  if (!resolvedKey.key) {
    return NextResponse.json(
      { success: false, error: 'Некорректный ключ платёжного запроса' },
      { status: 400 }
    )
  }
  const idempotenceKey = resolvedKey.key
  const { payment, claimed } = await claimPaymentIntent({
    PaymentsModel: Payments,
    tenantId,
    userId: dbUser._id,
    idempotenceKey,
    values: {
      tariffId: tariff?._id ?? null,
      tariffOrder,
      amount,
      type: 'topup',
      source: 'tochka',
      status: 'pending',
      purpose,
      provider: 'tochka',
      comment: description,
    },
  })

  if (!claimed) {
    const reusable = getReusablePaymentIntentData(payment, {
      provider: 'tochka',
      purpose,
      tariffId: tariff?._id ?? null,
      tariffOrder,
      amount,
    })
    return reusable
      ? NextResponse.json({ success: true, data: reusable })
      : NextResponse.json(
          { success: false, error: 'Платёж уже создаётся или был обработан' },
          { status: 409 }
        )
  }

  try {
    const tochkaPayment = await createTochkaPayment({
      amount,
      description,
      idempotenceKey,
      returnUrl: resolveReturnUrl(req, payment._id),
      user: dbUser,
    })

    const operationId = getTochkaOperationId(tochkaPayment)
    const confirmationUrl = getTochkaPaymentUrl(tochkaPayment)
    payment.providerPaymentId = operationId
    payment.rawProviderStatus = 'CREATED'
    payment.confirmationUrl = confirmationUrl
    await payment.save()

    if (!operationId || !confirmationUrl) {
      throw new Error('Точка не вернула ссылку на оплату')
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          paymentId: String(payment._id),
          providerPaymentId: operationId,
          status: 'CREATED',
          amount: normalizeAmount(amount),
          confirmationUrl,
        },
      },
      { status: 201 }
    )
  } catch (error) {
    console.error('Tochka payment create failed', {
      paymentId: String(payment._id),
      userId: String(dbUser._id),
      amount,
      purpose,
      message: error?.message || 'Точка',
    })
    payment.status = 'failed'
    payment.rawProviderStatus = 'create_failed'
    payment.comment = `${description}. Ошибка создания платежа: ${error?.message || 'Точка'}`
    await payment.save()
    return NextResponse.json(
      { success: false, error: error?.message || 'Не удалось создать платеж' },
      { status: 502 }
    )
  }
}
