import test from 'node:test'
import assert from 'node:assert/strict'
import { getUserTariffAccess } from './tariffAccess.js'
import { canUseRadist } from './radistAccess.js'

const owner = { _id: 'owner', tenantId: 'owner', role: 'dev', tariffId: 'paid' }
const plan = {
  _id: 'paid',
  allowAvitoIntegration: true,
  allowTelegramIntegration: true,
  allowVkIntegration: true,
}
const context = (user) => ({ tenantId: user._id, user, session: { user } })
const rights = (user, tariff = plan) => ({
  user,
  ...getUserTariffAccess(user, [tariff]),
})

test('Радист: доступ владельца с тремя разрешениями тарифа в обоих режимах пилота', (t) => {
  const previous = process.env.NEXT_PUBLIC_RADIST_CLIENT_REQUESTS
  t.after(() => {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_RADIST_CLIENT_REQUESTS
    else process.env.NEXT_PUBLIC_RADIST_CLIENT_REQUESTS = previous
  })
  for (const flag of ['0', '1']) {
    process.env.NEXT_PUBLIC_RADIST_CLIENT_REQUESTS = flag
    checkRoles(flag)
  }
})

function checkRoles(flag) {
  for (const role of ['user', 'admin', 'moder', 'supervisor', undefined, 'DEV', 'dev ', ['dev'], 'dev']) {
    const user = { ...owner, role }
    const ctx = context(user)
    const allowed = role === 'dev' || (flag === '1' && role === 'user')
    assert.equal(canUseRadist(ctx, rights(user)), allowed, `${flag}: ${role}`)
    for (const key of ['allowAvitoIntegration', 'allowTelegramIntegration', 'allowVkIntegration']) {
      assert.equal(canUseRadist(ctx, rights(user, { ...plan, [key]: false })), false, key)
    }
  }
}

test('Радист: права вычисляются на сервере с учётом пробного периода и истечения предложения', () => {
  const trial = { ...owner, trialEndsAt: '2099-01-01' }
  const expired = { ...owner, registrationOffer: { tariffId: plan._id, endsAt: '2000-01-01' } }
  assert.equal(canUseRadist(context(trial), rights(trial, { _id: 'paid' })), false)
  assert.equal(canUseRadist(context(trial), rights(trial, {
    _id: 'paid', allowTelegramIntegration: true,
  })), true)
  assert.equal(canUseRadist(context(expired), rights(expired)), false)
  assert.equal(canUseRadist(context(owner), rights(owner, { ...plan, _id: 'other' })), false)
  assert.equal(canUseRadist(context({ ...owner, ...plan, _id: 'owner' }), { user: owner }), false)
})

test('Радист: полные права не заменяют веб-сессию и владение кабинетом', () => {
  const ctx = context(owner)
  const access = rights(owner)
  assert.equal(canUseRadist(ctx, access), true)
  assert.equal(canUseRadist({ ...ctx, session: null }, access), false)
  for (const change of [
    { _id: 'other' }, { tenantId: 'other' }, { archive: true },
    { impersonation: { active: true } }, { role: 'admin' },
  ]) {
    const user = { ...owner, ...change }
    assert.equal(canUseRadist({ ...ctx, session: { user } }, access), false)
    assert.equal(canUseRadist({ ...ctx, user }, access), false)
    assert.equal(canUseRadist(ctx, { ...access, user }), false)
  }
})
