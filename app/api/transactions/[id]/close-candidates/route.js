import { NextResponse } from 'next/server'
import dbConnect from '@server/dbConnect'
import getRequestContext from '@server/getRequestContext'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { getPaymentCloseCandidates } from '@server/paymentCloseCandidates'

const fail = (error, status) =>
  NextResponse.json({ success: false, error }, { status })

export const GET = async (req, { params }) => {
  const { tenantId, user } = await getRequestContext(req)
  if (!tenantId || !user?._id) return fail('Не авторизован', 401)
  const access = await getUserTariffAccess(user._id)
  if (!access?.trialActive && !access?.hasTariff) return fail('Не выбран тариф', 403)

  const { id } = await params
  const version = new URL(req.url).searchParams.get('syncVersion')
  if (!/^[1-9]\d*$/.test(version ?? '')) return fail('Укажите версию платежа.', 400)
  await dbConnect()
  const result = await getPaymentCloseCandidates(tenantId, id, Number(version))
  if (result.error) return fail(result.error, result.status)
  return NextResponse.json(
    { success: true, data: result.data },
    { headers: { 'Cache-Control': 'private, no-store' } }
  )
}
