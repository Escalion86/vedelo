import test from 'node:test'
import assert from 'node:assert/strict'

import { getUserTariffAccess } from './tariffAccess.js'
import { getTariffFeatureKeys, getTariffFeatureLabels } from './tariffFeatures.js'

test('помощника даёт только выбранный тариф с явным разрешением вне зависимости от роли', () => {
  const enabled = { _id: 'personal', hidden: true, allowCallCoach: true }
  const ordinary = { _id: 'ordinary', allowTelephony: true, allowAi: true }
  const trialEndsAt = new Date(Date.now() + 60_000).toISOString()
  for (const role of ['user', 'dev', 'admin']) {
    const user = { role, tariffId: 'ordinary', trialEndsAt }
    assert.equal(getUserTariffAccess(user, [enabled]).allowCallCoach, false)
    for (const allowCallCoach of [false, null, undefined, 'true', 1]) {
      const plans = [{ ...ordinary, allowCallCoach }, enabled]
      assert.equal(getUserTariffAccess(user, plans).allowCallCoach, false)
    }
    const owner = { role, tariffId: 'personal' }
    assert.equal(getUserTariffAccess(owner, [ordinary, enabled]).allowCallCoach, true)
  }
  assert.deepEqual(getTariffFeatureKeys(enabled), ['allowCallCoach'])
  assert.deepEqual(getTariffFeatureLabels(enabled), ['Помощник разговора'])
  assert.deepEqual(getTariffFeatureLabels({ allowCallCoach: 'false' }), [])
})

test('getUserTariffAccess exposes integration flags from tariff', () => {
  const user = { tariffId: 'paid' }
  const access = getUserTariffAccess(user, [
    {
      _id: 'paid',
      allowAvitoIntegration: true,
      allowVkIntegration: false,
      allowTelegramIntegration: true,
      allowOzonPayIntegration: true,
      allowPublicLeadApi: true,
    },
  ])

  assert.equal(access.allowAvitoIntegration, true)
  assert.equal(access.allowVkIntegration, false)
  assert.equal(access.allowTelegramIntegration, true)
  assert.equal(access.allowOzonPayIntegration, true)
  assert.equal(access.allowPublicLeadApi, true)
})

test('getUserTariffAccess keeps Telegram restricted by the selected tariff during trial', () => {
  const user = {
    tariffId: 'free',
    trialEndsAt: new Date(Date.now() + 60_000).toISOString(),
  }
  const access = getUserTariffAccess(user, [
    {
      _id: 'free',
      allowAvitoIntegration: false,
      allowVkIntegration: false,
      allowTelegramIntegration: false,
      allowPublicLeadApi: false,
    },
  ])

  assert.equal(access.allowAvitoIntegration, true)
  assert.equal(access.allowVkIntegration, true)
  assert.equal(access.allowTelegramIntegration, false)
  assert.equal(access.allowPublicLeadApi, false)
})

test('registration offer grants only selected tariff features', () => {
  const endsAt = new Date(Date.now() + 60_000).toISOString()
  const user = {
    tariffId: 'pro',
    trialEndsAt: endsAt,
    registrationOffer: { tariffId: 'pro', endsAt },
  }
  const access = getUserTariffAccess(user, [
    {
      _id: 'pro',
      eventsPerMonth: 50,
      allowDocuments: true,
      allowStatistics: false,
    },
  ])

  assert.equal(access.registrationOfferActive, true)
  assert.equal(access.hasTariff, true)
  assert.equal(access.allowDocuments, true)
  assert.equal(access.allowStatistics, false)
  assert.equal(access.allowOzonPayIntegration, false)
  assert.equal(access.eventsPerMonth, 50)
})

test('expired registration offer no longer grants tariff access', () => {
  const endsAt = new Date(Date.now() - 60_000).toISOString()
  const access = getUserTariffAccess(
    {
      tariffId: 'pro',
      trialEndsAt: endsAt,
      registrationOffer: { tariffId: 'pro', endsAt },
    },
    [{ _id: 'pro', allowDocuments: true, allowOzonPayIntegration: true, allowCallCoach: true, eventsPerMonth: 50 }]
  )

  assert.equal(access.registrationOfferActive, false)
  assert.equal(access.hasTariff, false)
  assert.equal(access.allowDocuments, false)
  assert.equal(access.allowOzonPayIntegration, false)
  assert.equal(access.allowCallCoach, false)
  assert.equal(access.eventsPerMonth, 0)
})

test('приём оплаты через Ozon Pay требует явного разрешения тарифа даже в пробном периоде', () => {
  const user = { tariffId: 'legacy', trialEndsAt: new Date(Date.now() + 60_000).toISOString() }
  const tariff = { _id: 'legacy' }
  assert.equal(getUserTariffAccess(user, [tariff]).allowOzonPayIntegration, false)
  assert.equal(getUserTariffAccess(user, [{ ...tariff, allowOzonPayIntegration: false }]).allowOzonPayIntegration, false)
  assert.equal(getUserTariffAccess(user, [{ ...tariff, allowOzonPayIntegration: true }]).allowOzonPayIntegration, true)
})

test('paid renewal replaces an expired registration offer', () => {
  const endsAt = new Date(Date.now() - 60_000).toISOString()
  const access = getUserTariffAccess(
    {
      tariffId: 'pro',
      nextChargeAt: new Date(Date.now() + 60_000).toISOString(),
      registrationOffer: { tariffId: 'pro', endsAt },
    },
    [{ _id: 'pro', allowDocuments: true }]
  )

  assert.equal(access.hasTariff, true)
  assert.equal(access.allowDocuments, true)
})

test('commercial proposals inherit document access for legacy tariffs and allow explicit override', () => {
  const user = { tariffId: 'legacy' }
  const inherited = getUserTariffAccess(user, [
    { _id: 'legacy', allowDocuments: true },
  ])
  const inheritedFromNull = getUserTariffAccess(user, [
    { _id: 'legacy', allowDocuments: true, allowProposals: null },
  ])
  const disabled = getUserTariffAccess(user, [
    { _id: 'legacy', allowDocuments: true, allowProposals: false },
  ])

  assert.equal(inherited.allowProposals, true)
  assert.equal(inheritedFromNull.allowProposals, true)
  assert.equal(disabled.allowProposals, false)
})
