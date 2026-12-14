const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { NextRequest } = require('next/server')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

const userId = String(new mongoose.Types.ObjectId())
const tenantId = String(new mongoose.Types.ObjectId())
const session = { user: { _id: userId }, tenantId }
const { ObjectId } = mongoose.Schema.Types
const defaults = {
  '@helpers/constants': { DEFAULT_GOOGLE_CALENDAR_REMINDERS: { useDefault: true, overrides: [] } },
  '@helpers/maxContact': { isValidMaxContact: () => true },
  googleapis: { google: {} },
}
const request = body => ({ json: async () => body })
const optIn = { syncPersonalItems: true, calendarId: 'target' }
const webPath = 'app/api/google-calendar'
const mobilePath = 'app/api/mobile/v1/integrations/google-calendar'

test('экспорт задач по умолчанию выключен, счётчики требуют сессию и тариф', async () => {
  let context = {}
  const { load } = await createLoader({
    ...defaults,
    '@server/getTenantContext': async () => context,
    '@server/getRequestContext': async () => context,
    '@server/getUserTariffAccess': async () => ({ allowCalendarSync: false }),
    '@server/dbConnect': async () => assert.fail('denied before DB access'),
    '@models/Users': {},
    '@server/personalCalendarSync': {},
  })
  const { normalizeCalendarSettings } = load('server/googleUserCalendarClient.js')
  assert.equal(normalizeCalendarSettings({}).syncPersonalItems, false)
  assert.equal(normalizeCalendarSettings({ googleCalendar: { syncPersonalItems: 'true' } }).syncPersonalItems, false)
  const web = load(webPath + '/personal-items/route.js')
  for (const [identity, status] of [[{}, 401], [{ user: session.user }, 401], [session, 403]]) {
    context = identity
    for (const handler of [web.GET, web.POST]) {
      const response = await handler(request(optIn))
      assert.equal(response.status, status)
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
    }
  }
})

test('Google Calendar — согласие на задачи и события привязано к пользователю и текущему календарю', {
  skip: !process.env.GOOGLE_IMPORT_TEST_MONGOD, timeout: 90000,
}, async t => {
  await startTestMongo(t, process.env.GOOGLE_IMPORT_TEST_MONGOD)
  const source = (await createLoader(defaults)).load
  const { googleCalendar } = source('schemas/usersSchema.js').default
  const calendar = source('server/googleUserCalendarClient.js')
  const Users = mongoose.model('CalendarPersonalTestUsers', new mongoose.Schema({
    tenantId: ObjectId, archive: Boolean, googleCalendar,
  }))
  const person = await Users.create({
    _id: userId, tenantId, googleCalendar: {
      enabled: true, calendarId: 'target', connectedAt: new Date(), refreshToken: 'fixture-private',
    },
  })
  assert.equal(person.googleCalendar.syncPersonalItems, false)
  const owner = { tenantId, _id: userId }
  const stored = async () => (await Users.findOne(owner).lean()).googleCalendar
  let context = session
  let quotaError = false
  const queued = []
  let calendars = async () => [
    { id: 'target', accessRole: 'owner', primary: true }, { id: 'team', accessRole: 'writer' },
  ]
  const checkOwner = ({ tenantId: tenant, ownerUserId, user }) => {
    assert.equal(String(tenant), tenantId)
    assert.equal(String(ownerUserId), userId)
    assert.equal(String(user._id), userId)
    assert.ok(user.googleCalendar.syncPersonalItems)
  }
  const oauthState = {
    isMobileOAuthState: () => false,
    verifyMobileOAuthState: () => ({ userId, tenantId, sessionId: 'fixture', purpose: 'sync' }),
    hashMobileOAuthState: () => 'fixture-hash',
  }
  const { load } = await createLoader({
    ...defaults,
    '@models/Users': Users,
    '@server/getTenantContext': async () => context,
    '@server/getRequestContext': async () => context,
    '@server/dbConnect': async () => {},
    '@server/getUserTariffAccess': async () => ({ allowCalendarSync: true }),
    '@server/googleUserCalendarClient': {
      ...calendar,
      listUserCalendars: () => calendars(),
      getOAuthClient: () => ({ getToken: async () => ({ tokens: { refresh_token: 'fixture-next' } }) }),
    },
    '@server/trustedOrigin': { resolveTrustedRequestOrigin: () => 'https://vedelo.test' },
    '@server/mobile/oauthState': oauthState,
    './oauthState.js': oauthState,
    '@server/getAuthSecret': () => 'fixture',
    '@models/MobileSessions': {
      findOneAndUpdate: () => ({ lean: async () => ({}) }), exists: async () => true,
    },
    '@server/personalCalendarSync': {
      queuePersonalCalendarBackfill: async input => {
        checkOwner(input)
        if (quotaError) throw new Error('fixture-private')
        queued.push(input.user.googleCalendar.calendarId)
      },
      getPersonalCalendarCounts: async input => {
        checkOwner(input)
        return { pending: 2, failed: 1, title: 'fixture-private' }
      },
    },
  })
  const web = load(webPath + '/personal-items/route.js')
  const mobile = load(mobilePath + '/route.js')
  const webSelect = load(webPath + '/select/route.js').POST
  const mobileSelect = load(mobilePath + '/select/route.js').POST

  await t.test('отклоняет чужую организацию, устаревший календарь и неверное значение', async () => {
    context = { ...session, tenantId: userId }
    for (const handler of [web.GET, web.POST, mobile.PATCH])
      assert.equal((await handler(request(optIn))).status, 404)
    context = session
    for (const handler of [web.POST, mobile.PATCH]) {
      assert.equal((await handler(request({ ...optIn, calendarId: 'old' }))).status, 409)
      assert.equal((await handler(request({ ...optIn, syncPersonalItems: 'on' }))).status, 400)
      assert.equal((await handler(request({ syncPersonalItems: true }))).status, 400)
    }
    assert.equal((await stored()).syncPersonalItems, false)
    assert.equal(queued.length, 0)
  })

  await t.test('ручной повтор и счётчики не раскрывают содержимое записей и токены', async () => {
    assert.deepEqual(await (await web.POST(request(optIn))).json(), {
      success: true, data: { syncPersonalItems: true },
    })
    assert.equal((await web.POST(request(optIn))).status, 200)
    assert.equal((await mobile.PATCH(request(optIn))).status, 200)
    assert.deepEqual(queued, ['target', 'target', 'target'])
    const counts = await web.GET()
    assert.equal(counts.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(await counts.json(), { success: true, data: { pending: 2, failed: 1 } })
    context = { ...session, user: await Users.findOne(owner).lean() }
    for (const handler of [load(webPath + '/status/route.js').GET, mobile.GET]) {
      const response = await (await handler(request())).json()
      assert.equal(response.data.syncPersonalItems, true)
      assert.ok(!JSON.stringify(response).includes('fixture-private'))
    }
    context = session
    quotaError = true
    for (const handler of [web.POST, mobile.PATCH]) {
      const response = await handler(request(optIn))
      assert.equal(response.status, 503)
      assert.ok(!(await response.text()).includes('fixture-private'))
    }
    quotaError = false
  })

  await t.test('другие настройки и пауза сохраняют согласие, возобновление запускает очередь', async () => {
    const reminders = load(webPath + '/reminders/route.js').POST
    assert.equal((await reminders(request({ syncPersonalItems: false, useDefault: true }))).status, 200)
    assert.equal((await mobile.PATCH(request({ enabled: false }))).status, 200)
    assert.equal((await web.POST(request(optIn))).status, 409)
    assert.equal((await stored()).syncPersonalItems, true)
    assert.equal(queued.length, 3)
    assert.equal((await mobile.PATCH(request({ enabled: true }))).status, 200)
    assert.equal(queued.length, 4)
    assert.equal((await webSelect(request(optIn))).status, 200)
    assert.equal((await stored()).syncPersonalItems, true)
    assert.equal((await stored()).calendarIsPrimary, true)
    assert.equal((await mobileSelect(request({ calendarId: 'team' }))).status, 200)
    assert.equal((await stored()).calendarIsPrimary, false)
    assert.equal((await stored()).syncPersonalItems, false)
    assert.equal((await mobile.PATCH(request({ ...optIn, calendarId: 'team' }))).status, 200)
    assert.equal((await webSelect(request(optIn))).status, 200)
    assert.equal((await stored()).syncPersonalItems, false)
    assert.equal(queued.length, 5)
  })

  await t.test('переподключение сбрасывает согласие в обоих клиентах, старая форма не меняет календарь', async () => {
    assert.equal((await web.POST(request(optIn))).status, 200)
    const state = Buffer.from(JSON.stringify({ nonce: 'fixture' })).toString('base64url')
    const req = new NextRequest('https://vedelo.test/?code=fixture&state=' + state)
    req.cookies.set('gc_oauth_state', 'fixture')
    assert.equal((await load(webPath + '/callback/route.js').GET(req)).status, 307)
    assert.equal((await stored()).syncPersonalItems, false)
    assert.equal((await web.POST(request(optIn))).status, 200)
    const mobileCallback = load('server/mobile/googleCalendarOAuth.js').handleMobileGoogleCalendarCallback
    const result = await mobileCallback({ code: 'fixture', state: 'fixture' })
    assert.match(result.headers.get('location'), /gc_connected=1/)
    assert.equal((await stored()).syncPersonalItems, false)
    calendars = async () => {
      await Users.updateOne(owner, { $set: { 'googleCalendar.connectedAt': new Date(0) } })
      return [{ id: 'team', accessRole: 'owner' }]
    }
    assert.equal((await webSelect(request({ calendarId: 'team' }))).status, 409)
    assert.equal((await stored()).calendarId, 'target')
  })

  await t.test('полное отключение очищает согласие и токены', async () => {
    for (const disconnect of [mobile.DELETE, load(webPath + '/disconnect/route.js').POST]) {
      await Users.updateOne(owner, { $set: {
        'googleCalendar.enabled': true, 'googleCalendar.calendarId': 'target',
        'googleCalendar.refreshToken': 'fixture-private',
      } })
      assert.equal((await web.POST(request(optIn))).status, 200)
      assert.equal((await disconnect(request())).status, 200)
      assert.equal((await stored()).syncPersonalItems, false)
      assert.equal((await stored()).refreshToken, '')
      assert.equal((await web.GET()).status, 409)
    }
  })
})
