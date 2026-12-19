const assert = require('node:assert/strict')
const test = require('node:test')
const { createLoader } = require('./loadWithAliases.cjs')

const tenantId = 'a'.repeat(24)
const otherTenantId = 'b'.repeat(24)
const member = { _id: 'c'.repeat(24), role: 'user' }
const early = { ...member, createdAt: new Date('2026-12-14T16:59:59.999Z') }
const late = { ...member, createdAt: new Date('2026-12-14T17:00:00Z') }

async function fixture(user) {
  const context = user ? { tenantId, user } : {}
  const doc = { tenantId, syncVersion: 2, custom: { eventFormVariant: 'classic' } }
  const writes = []
  const { load } = await createLoader({
    '@models/SiteSettings': {
      findOne(filter) {
        assert.deepEqual(filter, { tenantId })
        return { lean: async () => structuredClone(doc) }
      },
      findOneAndUpdate(filter, update) {
        assert.equal(filter.tenantId, tenantId)
        assert.equal(filter.syncVersion, doc.syncVersion)
        writes.push(update.$set)
        for (const [key, value] of Object.entries(update.$set)) {
          if (key.startsWith('custom.')) doc.custom[key.slice(7)] = value
          else doc[key] = value
        }
        return { ...structuredClone(doc), lean: async () => structuredClone(doc) }
      },
    },
    '@server/dbConnect': async () => {},
    '@server/getTenantContext': async () => context,
    '@server/getRequestContext': async () => context,
    '@server/getUserTariffAccess': async () => ({}),
    '@server/integrationAccess': { getProtectedCustomAccessFailures: () => [] },
    '@server/telegramBusiness': { sanitizeTelegramSiteSettings: (settings) => settings },
    '@server/tenantTerminology': { clearTenantWorkItemTerminologyCache: () => {} },
  })
  const web = load('app/api/site/route.js')
  const mobile = load('app/api/mobile/v1/settings/workspace/route.js')
  const request = (method, body) => new Request('http://vedelo.test/', {
    method, body: JSON.stringify(body),
  })
  return {
    doc, writes, web, mobile,
    post: (body) => web.POST(request('POST', body)),
    put: (body) => mobile.PUT(request('PUT', body)),
  }
}

test('до полуночи 15 декабря по Красноярску участник может выбрать обе формы в своём кабинете', async () => {
  const { web, doc, post } = await fixture(early)
  assert.equal((await (await web.GET()).json()).data.custom.eventFormVariant, 'classic')
  for (const eventFormVariant of ['compact', 'classic']) {
    const response = await post({ tenantId: otherTenantId, custom: { eventFormVariant } })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).data.custom.eventFormVariant, eventFormVariant)
    assert.equal(doc.tenantId, tenantId)
    assert.equal(doc.custom.eventFormVariant, eventFormVariant)
  }
  assert.equal((await post({ custom: { eventFormVariant: 'unknown' } })).status, 400)
})

test('с полуночи и без даты регистрации форма скрыта, сменить её через API нельзя', async () => {
  for (const user of [late, { ...late, role: 'dev' }, member, { ...member, createdAt: 'invalid' }]) {
    const { web, post, writes } = await fixture(user)
    assert.deepEqual((await (await web.GET()).json()).data.custom, {})
    for (const eventFormVariant of ['classic', 'compact']) {
      const response = await post({
        tenantId: otherTenantId, user: early, createdAt: early.createdAt, custom: { eventFormVariant },
      })
      assert.equal(response.status, 403)
    }
    assert.equal(writes.length, 0)
  }
})

test('при сохранении других настроек новый участник не меняет форму коллег', async () => {
  const { post, doc } = await fixture(late)
  const response = await post({
    user: early, tenantId: otherTenantId,
    custom: { eventFormVariant: 'compact', eventTypes: ['Праздник'] },
  })
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).data.custom, { eventTypes: ['Праздник'] })
  assert.equal(doc.custom.eventFormVariant, 'classic')
  assert.equal(doc.tenantId, tenantId)
  const timezone = await post({ timeZone: 'Europe/Moscow', custom: { eventFormVariant: 'compact' } })
  assert.equal(timezone.status, 200)
  assert.equal(doc.timeZone, 'Europe/Moscow')
  assert.equal(doc.custom.eventFormVariant, 'classic')
})

test('даже раннему пользователю Android не передаёт настройку и не перезаписывает её из старого APK', async () => {
  const { mobile, doc, put, writes } = await fixture(early)
  const get = await mobile.GET()
  assert.equal(Object.hasOwn((await get.json()).data.custom, 'eventFormVariant'), false)
  assert.equal((await put({ syncVersion: 2, eventFormVariant: 'compact' })).status, 400)
  assert.equal(writes.length, 0)
  const response = await put({ syncVersion: 2, eventFormVariant: 'compact', defaultEventDurationMinutes: 45 })
  assert.equal(response.status, 200)
  assert.equal(Object.hasOwn((await response.json()).data.custom, 'eventFormVariant'), false)
  assert.deepEqual(doc.custom, { eventFormVariant: 'classic', defaultEventDurationMinutes: 45 })
  assert.equal(doc.syncVersion, 3)
})

test('без авторизации настройки недоступны на обеих платформах', async () => {
  const { web, mobile, post, put, writes } = await fixture(null)
  assert.equal((await web.GET()).status, 401)
  assert.equal((await mobile.GET()).status, 401)
  assert.equal((await post({ custom: { eventFormVariant: 'classic' } })).status, 401)
  assert.equal((await put({ syncVersion: 2, eventFormVariant: 'classic' })).status, 401)
  assert.equal(writes.length, 0)
})
