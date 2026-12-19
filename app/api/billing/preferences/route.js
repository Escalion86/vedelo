import { NextResponse } from 'next/server'
import mongoose from 'mongoose'
import Users from '@models/Users'
import Tariffs from '@models/Tariffs'
import getRequestContext from '@server/getRequestContext'
import dbConnect from '@server/dbConnect'
import personalTariffs from '@server/personalTariffs'
import { withAiIncludedEstimates } from '@server/aiIncludedEstimate'
import { billingIdentity, canSelectTariff } from '@helpers/personalTariffs.mjs'

const fail = (error, status) =>
  NextResponse.json({ success: false, error }, { status })

const resolve = async (req) => {
  const context = await getRequestContext(req)
  if (!context.user?._id || !context.tenantId)
    return { error: fail('Не авторизован', 401) }
  const id =
    new URL(req.url).searchParams.get('userId') || String(context.user._id)
  const admin = ['admin', 'dev'].includes(context.user.role)
  if (!mongoose.isValidObjectId(id))
    return { error: fail('Пользователь не найден', 400) }
  if (!admin && id !== String(context.user._id))
    return { error: fail('Нет доступа', 403) }
  await dbConnect()
  const target = admin ? await Users.findById(id).lean() : context.user
  if (!target) return { error: fail('Пользователь не найден', 404) }
  const user = await Users.findOne(billingIdentity(target)).lean()
  if (
    !user ||
    (!admin && String(user.tenantId || user._id) !== String(context.tenantId))
  )
    return { error: fail('Нет доступа', 403) }
  const self = id === String(context.user._id) &&
    String(user.tenantId ?? user._id) === String(context.tenantId) &&
    !context.user.impersonation?.active && !context.session?.user?.impersonation?.active && !user.archive
  const developer = context.user.role === 'dev' && !context.user.archive &&
    !context.user.impersonation?.active && !context.session?.user?.impersonation?.active &&
    String(context.user.tenantId ?? context.user._id) === String(context.tenantId)
  return { user, admin, self, developerId: developer ? context.user._id : null }
}

const response = async (user, { admin, developerId }) => {
  const all = await Tariffs.find({}).sort({ price: 1, title: 1 }).lean()
  const tariffs = await withAiIncludedEstimates(
    all.filter((tariff) => admin || canSelectTariff(user, tariff))
  )
  const pending = user.pendingTariffChange
  const offers = await personalTariffs.offers({ user, tariffs })
  const pendingTariff = all.find(
    (t) => String(t._id) === String(pending?.tariffId)
  )
  return NextResponse.json(
    {
      success: true,
      data: {
        ...offers,
        balance: Number(user.balance ?? 0),
        allowedTariffIds: user.allowedTariffIds || [],
        tariffId: user.tariffId,
        tariffActiveUntil: user.tariffActiveUntil ?? null,
        nextChargeAt: user.nextChargeAt ?? null,
        canGiftTariff: Boolean(developerId && !user.archive && tariffs.some(
          (tariff) => String(tariff._id) === String(user.tariffId) && tariff.price > 0
        )),
        pendingTariffChange: pending
          ? {
              ...pending,
              title: pendingTariff?.title || 'Тариф недоступен',
              price: pendingTariff?.price ?? null,
            }
          : null,
      },
    },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}

export const GET = async (req) => {
  const context = await resolve(req)
  if (context.error) return context.error
  return response(context.user, context)
}

export const POST = async (req) => {
  const context = await resolve(req)
  if (context.error) return context.error
  const body = await req.json().catch(() => null)
  if (!body || !['grant', 'schedule', 'cancel', 'autoRenew', 'terminate', 'gift'].includes(body.action))
    return fail('Некорректное действие', 400)
  if (body.action === 'gift') {
    if (!context.developerId || context.user.archive) return fail('Нет доступа', 403)
    if (Object.keys(body).some((key) => !['action', 'tariffId', 'expectedUntil', 'unit', 'count'].includes(key)))
      return fail('Укажите только тариф и срок продления', 400)
    const result = await personalTariffs.gift({
      user: context.user, developerId: context.developerId,
      tariffId: body.tariffId, expectedUntil: body.expectedUntil, unit: body.unit, count: body.count,
    })
    if (!result.ok) return fail(result.error, result.status)
    return response(result.user, context)
  }
  if (body.action === 'autoRenew' || body.action === 'terminate') {
    if (!context.self) return fail('Нет доступа', 403)
    const result = body.action === 'autoRenew'
      ? await personalTariffs.setAutoRenew({ user: context.user, enabled: body.enabled })
      : await personalTariffs.terminate({ user: context.user, quoteKey: body.quoteKey })
    if (!result.ok) return fail(result.error, result.status)
    return response(result.user, context)
  }
  if (
    body.action === 'grant' &&
    (!context.admin || typeof body.enabled !== 'boolean')
  )
    return fail('Нет доступа', 403)
  let tariff = null
  if (body.action !== 'cancel') {
    if (
      typeof body.tariffId !== 'string' ||
      !mongoose.isValidObjectId(body.tariffId)
    )
      return fail('Тариф не найден', 400)
    tariff = await Tariffs.findById(body.tariffId).lean()
    if (!tariff) return fail('Тариф не найден', 404)
  }
  const result =
    body.action === 'cancel'
      ? await personalTariffs.cancel(context.user)
      : await personalTariffs[body.action]({
          ...context,
          tariff,
          enabled: body.enabled,
        })
  if (!result.ok) return fail(result.error, result.status)
  return response(result.user, context)
}
