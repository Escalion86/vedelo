import personalTariffs from '@server/personalTariffs'
import { billingSnapshot } from '@helpers/personalTariffs.mjs'
import { hasMonthlyTariff } from '@helpers/tariffMonths.mjs'
import { NextResponse } from 'next/server'
import dbConnect from '@server/dbConnect'
import Users from '@models/Users'
import Tariffs from '@models/Tariffs'
import Payments from '@models/Payments'
import SiteSettings from '@models/SiteSettings'
import { retryPendingReferralRewards } from '@server/referralRewards'
import getTenantContext from '@server/getTenantContext'
import { checkTelefonipBalance } from '@server/telefonipBalance'
import {
  findAssignedTariff,
  findVisibleFreeTariff,
  isExpiredRegistrationOffer,
} from '@server/billingRenewalState'

const getUserIdentityFilter = (user) => ({ ...billingSnapshot(user), pendingTariffChange: null, pendingBillingReceipt: null })

const canRun = async (req) => {
  const secret = process.env.BILLING_CRON_SECRET || ''
  const headerToken = req.headers.get('x-cron-secret') || ''
  const url = new URL(req.url)
  const queryToken = url.searchParams.get('token') || ''

  if (secret && (headerToken === secret || queryToken === secret)) {
    return { ok: true, user: null }
  }

  const { user } = await getTenantContext()
  if (user && ['dev', 'admin'].includes(user.role)) {
    return { ok: true, user }
  }

  return { ok: false }
}

export const POST = async (req) => {
  const access = await canRun(req)
  if (!access.ok) {
    return NextResponse.json(
      { success: false, error: 'Нет доступа' },
      { status: 403 }
    )
  }

  await dbConnect()

  const telefonip = await checkTelefonipBalance()

  const referrals = await retryPendingReferralRewards({
    UsersModel: Users,
    PaymentsModel: Payments,
    SiteSettingsModel: SiteSettings,
  })

  const now = new Date()
  const scheduledChanges = await personalTariffs.renewScheduled(now)
  const [dueUsers, expiredOfferCandidates, tariffs] = await Promise.all([
    Users.find({
      pendingTariffChange: null,
      tariffId: { $ne: null },
      nextChargeAt: { $lte: now },
      billingStatus: { $ne: 'cancelled' },
    }).lean(),
    Users.find({
      pendingTariffChange: null,
      tariffId: { $ne: null },
      nextChargeAt: null,
      'registrationOffer.endsAt': { $lte: now },
    }).lean(),
    Tariffs.find({}).lean(),
  ])
  const freeTariff = findVisibleFreeTariff(tariffs)

  let processed = 0
  let renewed = 0
  let movedToFree = 0
  let normalizedFree = 0
  let invalidTariffsResolved = 0
  let expiredTrialsCleared = 0
  let skipped = 0

  for (const user of expiredOfferCandidates) {
    if (!isExpiredRegistrationOffer(user, now)) continue

    const result = await Users.updateOne(
      {
        ...getUserIdentityFilter(user),
        tariffId: user.tariffId,
        nextChargeAt: null,
        'registrationOffer.tariffId': user.tariffId,
        'registrationOffer.endsAt': { $lte: now },
      },
      {
        $set: {
          tariffId: null,
          tariffPeriods: [],
          tariffActiveUntil: null,
          billingStatus: 'active',
        },
      }
    )
    expiredTrialsCleared += Number(result?.modifiedCount ?? 0)
  }

  for (const user of dueUsers) {
    processed += 1
    if (!user?.tariffId || new Date(user.tariffActiveUntil) > now) {
      skipped += 1
      continue
    }
    const tariff = findAssignedTariff(tariffs, user.tariffId)
    if (user.tariffAutoRenew === false || (tariff && !hasMonthlyTariff(tariff))) {
      const stopped = await Users.updateOne(getUserIdentityFilter(user), {
        $set: {
          tariffId: freeTariff?._id ?? null,
          tariffAutoRenew: false,
          tariffPeriods: [],
          tariffActiveUntil: null,
          nextChargeAt: null,
          billingStatus: 'active',
        },
        $inc: { billingRevision: 1 },
      })
      if (stopped.modifiedCount) movedToFree++
      else skipped++
      continue
    }
    if (!tariff) {
      await Users.updateOne(
        { ...getUserIdentityFilter(user), tariffId: user.tariffId },
        {
          $set: {
            tariffId: freeTariff?._id ?? null,
            tariffPeriods: [],
            tariffActiveUntil: null,
            nextChargeAt: null,
            billingStatus: 'debt',
          },
        }
      )
      invalidTariffsResolved += 1
      if (freeTariff) movedToFree += 1
      continue
    }
    const price = Number(tariff.price ?? 0)
    if (!Number.isFinite(price) || price <= 0) {
      await Users.updateOne(getUserIdentityFilter(user), {
        $set: {
          tariffActiveUntil: null,
          tariffPeriods: [],
          nextChargeAt: null,
          billingStatus: 'active',
        },
      })
      normalizedFree += 1
      continue
    }

    const balance = Number(user.balance ?? 0)
    if (!Number.isFinite(balance) || balance < price) {
      if (freeTariff) {
        await Users.updateOne(getUserIdentityFilter(user), {
          $set: {
            tariffId: freeTariff._id,
            tariffPeriods: [],
            tariffActiveUntil: null,
            nextChargeAt: null,
            billingStatus: 'debt',
          },
        })
        movedToFree += 1
      } else {
        await Users.updateOne(getUserIdentityFilter(user), {
          $set: { billingStatus: 'debt' },
        })
      }
      continue
    }

    const renewal = await personalTariffs.change({ user, tariff, renewal: true, now })
    if (!renewal.ok) {
      skipped += 1
      continue
    }

    renewed += 1
  }

  return NextResponse.json(
    {
      success: true,
      data: {
        scheduledChanges,
        processed,
        renewed,
        movedToFree,
        normalizedFree,
        invalidTariffsResolved,
        expiredTrialsCleared,
        skipped,
        referrals,
        telefonip,
      },
    },
    { status: 200 }
  )
}
