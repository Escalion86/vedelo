const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { runInNewContext } = require('node:vm')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

test('service worker opens a personal item on the receiving origin', async () => {
  const { SERVICE_WORKER_SCRIPT } = await import('../../server/serviceWorkerScript.js')
  const url = '/cabinet/tasks?personalItemId=' + new mongoose.Types.ObjectId()
  for (const host of ['vedelo.ru', 'artistcrm.ru']) {
    const listeners = {}
    let notification, opened, pending
    const self = {
      location: new URL('https://' + host),
      addEventListener(name, fn) { listeners[name] = fn },
      registration: {
        async showNotification(_title, options) { notification = options },
      },
      clients: {
        async matchAll() { return [] },
        async openWindow(path) { opened = new URL(path, self.location.origin).href },
      },
    }
    runInNewContext(SERVICE_WORKER_SCRIPT, { self, URL })
    const waitUntil = promise => { pending = promise }
    listeners.push({
      data: { json: () => ({ data: { type: 'personal_item_reminder', url } }) }, waitUntil,
    })
    await pending
    listeners.notificationclick({ notification: { ...notification, close() {} }, waitUntil })
    await pending
    assert.equal(opened, self.location.origin + url)
  }
})

test('only the authorized cron can dispatch personal reminders', async () => {
  let runs = 0
  const { load } = await createLoader({
    '@server/dbConnect': async () => {},
    '@server/getTenantContext': async () => ({ user: { role: 'admin' } }),
    '@server/aiEdit': { pruneAbandonedAiEditPlans: async () => 0 },
    '@server/additionalEventsPushReminders': { sendAdditionalEventsPushReminders: async () => ({}) },
    '@server/personalItemPushReminders': { sendPersonalItemPushReminders: async () => ++runs },
    '../cronAccess': { canRunPushReminderCron: req => ({ ok: req.cron }) },
  })
  const { POST } = load('app/api/push/reminders/additional-events/route.js')
  await POST({ cron: false })
  assert.equal(runs, 0)
  await POST({ cron: true })
  assert.equal(runs, 1)
})

test('web subscription uses the authenticated owner, never the supplied ID or an impersonation', async () => {
  const saved = []
  const user = { _id: 'owner' }
  const { load } = await createLoader({
    '@server/dbConnect': async () => {},
    '@server/getTenantContext': async () => ({ tenantId: 'tenant', user }),
    '@server/pushNotifications': {
      parseSubscription: input => input,
      savePushSubscription: async subscription => saved.push(subscription),
    },
  })
  const { POST } = load('app/api/push/subscribe/route.js')
  const req = { headers: new Headers(), json: async () => ({ userId: 'foreign', subscription: {} }) }
  await POST(req)
  user.impersonation = { originalUserId: 'developer' }
  await POST(req)
  assert.deepEqual(saved.map(item => item.userId), ['owner', null])
})

test('personal reminders target only the owner and are claimed once per schedule', {
  skip: !process.env.PERSONAL_ITEMS_TEST_MONGOD, timeout: 90000,
}, async t => {
  await startTestMongo(t, process.env.PERSONAL_ITEMS_TEST_MONGOD)
  const id = () => new mongoose.Types.ObjectId()
  const tenantId = id(), ownerUserId = id(), colleague = id(), foreign = id(), archived = id()
  const Users = mongoose.model('ReminderUsers', new mongoose.Schema({
    tenantId: mongoose.Schema.Types.ObjectId, archive: Boolean,
  }))
  const web = [], mobile = []
  let offline = false
  process.env.VAPID_PUBLIC_KEY = 'test'
  process.env.VAPID_PRIVATE_KEY = 'test'
  const { load } = await createLoader({
    '@models/Users': Users,
    'web-push': {
      setVapidDetails() {},
      async sendNotification(subscription, payload) {
        if (offline) throw Error('offline')
        web.push({ endpoint: subscription.endpoint, ...JSON.parse(payload) })
        return { statusCode: 201 }
      },
    },
    'expo-server-sdk': {
      Expo: class {
        async sendPushNotificationsAsync(messages) {
          if (offline) throw Error('offline')
          mobile.push(...messages)
          return [{ status: 'ok' }]
        }
      },
    },
  })
  const model = name => load('models/' + name + '.js').default
  const PersonalItems = model('PersonalItems')
  await PersonalItems.init()
  const { sendPersonalItemPushReminders: run } = load('server/personalItemPushReminders.js')
  const { savePushSubscription } = load('server/pushNotifications.js')
  await Users.create([
    { _id: ownerUserId, tenantId }, { _id: colleague, tenantId },
    { _id: archived, tenantId, archive: true }, { _id: foreign, tenantId: foreign },
  ])
  await model('SiteSettings').collection.insertMany([
    { tenantId, custom: { publicLeadPushEnabled: true, additionalEventsPushEnabled: false } },
    { tenantId: foreign, custom: { publicLeadPushEnabled: false } },
  ])
  const subscribe = async (tenant, userId, name) => {
    await savePushSubscription({
      tenantId: tenant, userId, webAppOrigin: 'vedelo',
      subscription: { endpoint: 'https://push.invalid/' + name, keys: { p256dh: 'key', auth: 'auth' } },
    })
    if (!userId) return
    const session = await model('MobileSessions').create({
      tenantId: tenant, userId, refreshTokenHash: randomUUID(),
      expiresAt: new Date(Date.now() + 120000), revokedAt: name === 'revoked' ? new Date() : null,
    })
    await model('MobilePushSubscriptions').create({
      tenantId: tenant, userId, sessionId: session._id, installationId: randomUUID(),
      revision: 1, deliveryId: randomUUID(), provider: 'expo', pushToken: name,
      applicationId: 'ru.escalion.vedelo', showDetails: true,
    })
  }
  await subscribe(tenantId, ownerUserId, 'owner')
  await subscribe(tenantId, colleague, 'colleague')
  await subscribe(tenantId, null, 'legacy')
  await subscribe(foreign, ownerUserId, 'foreign')
  await subscribe(tenantId, archived, 'archived')
  await subscribe(tenantId, ownerUserId, 'revoked')
  await model('PushSubscriptions').updateOne({ tenantId, endpoint: 'https://push.invalid/revoked' }, { isActive: false })
  await model('ExpoPushTokens').collection.insertOne({ tenantId, isActive: true, pushToken: 'ExpoPushToken[legacy]' })
  const now = new Date(), future = new Date(+now + 3600000)
  const create = (override = {}) => PersonalItems.create({
    tenantId, ownerUserId, kind: 'task', title: 'Private title', requestId: randomUUID(),
    creationFingerprint: randomUUID(), remindAt: now, ...override,
  })
  const task = await create()
  await Promise.all([
    create({ deletedAt: now }), create({ status: 'completed' }), create({ remindAt: null }),
    create({ remindAt: future }), create({ ownerUserId: archived }),
    create({ ownerUserId: foreign }), create({ tenantId: foreign, ownerUserId: foreign }),
  ])
  await Promise.all([run({ now }), run({ now })])
  await run({ now })
  assert.deepEqual(web.map(item => item.endpoint), ['https://push.invalid/owner'])
  assert.deepEqual(mobile.map(item => item.to), ['owner'])
  assert.equal(web[0].title, 'Задача')
  assert.equal(mobile[0].data.title, 'Задача')
  assert.equal(mobile[0].data.body, task.title)
  assert.equal(mobile[0].data.url, '/cabinet/tasks?personalItemId=' + task._id)
  assert.equal(web[0].data.url, mobile[0].data.url)
  assert.equal(web[0].tag, mobile[0].data.messageId)
  assert.equal(web[0].body.includes(task.title), false)
  assert.equal(await model('PushDeliveryLogs').countDocuments({ tenantId, payloadType: 'personal_item_reminder' }), 0)
  const filter = { tenantId, ownerUserId, _id: task._id }
  const after = await PersonalItems.findOne(filter)
  assert.deepEqual(after.updatedAt, task.updatedAt)
  assert.deepEqual(after.reminderSentAt, now)

  // A new schedule, including one set to the same wall clock time, has a new key.
  await PersonalItems.updateOne(filter, {
    $inc: { reminderVersion: 1 }, $set: { reminderSentAt: null, remindAt: now },
  })
  offline = true
  assert.equal((await run({ now })).pending, 1)
  offline = false
  await run({ now })
  assert.equal(web.length, 1)
  assert.equal((await run({ now: new Date(+now + 6 * 60000) })).sent, 1)
  assert.notEqual(web[1].tag, web[0].tag)
  assert.equal(web[1].tag, mobile[1].data.messageId)
  await create({ kind: 'event', startAt: future })
  assert.equal((await run({ now: new Date(+now + 7 * 60000) })).sent, 1)
  assert.equal(web[2].title, 'Событие')
  assert.equal(mobile[2].data.title, 'Событие')
})
