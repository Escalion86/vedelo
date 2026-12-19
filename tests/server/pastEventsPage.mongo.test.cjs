const assert = require('node:assert/strict')
const test = require('node:test')
const { spawnSync } = require('node:child_process')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

const mongod = process.env.MONGOD_BINARY || 'mongod'
const installed =
  spawnSync(mongod, ['--version'], {
    stdio: 'ignore',
    windowsHide: true,
  }).status === 0

test(
  'API и SSR одинаково разделяют и листают работы без дат',
  {
    skip: installed ? false : 'Для проверки нужен mongod или MONGOD_BINARY',
    timeout: 60000,
  },
  async (t) => {
    await startTestMongo(t, mongod)
    const { ObjectId } = mongoose.Types
    const tenantId = new ObjectId()
    const other = new ObjectId()
    const user = { _id: String(tenantId), tenantId: String(tenantId) }
    const { load } = await createLoader({
      '@server/dbConnect': async () => {},
      './dbConnect': async () => {},
      '@server/getRequestContext': async () => ({
        tenantId: user.tenantId,
        user,
      }),
      '@server/tenantTerminology': {
        getTenantWorkItemTerminology: async () => ({}),
      },
      '@server/documentPaymentLinks': {},
      '@server/googleCalendarSyncQueue': {},
      '@server/activityHistory': {},
      '@server/getUserTariffAccess': {},
      '@server/taskPushNotifications': {},
      '@server/acquisitionFunnel': {},
      '@server/userMutationActivity': {},
      '@server/aiIncludedEstimate': {
        withAiIncludedEstimates: async (items) => items,
      },
      '@server/telegramBusiness': {
        sanitizeTelegramSiteSettings: (value) => value,
      },
      '@helpers/constants': { DEFAULT_GOOGLE_CALENDAR_REMINDERS: {} },
      '@helpers/maxContact': { isValidMaxContact: () => true },
    })
    const Events = load('models/Events.js').default
    const { GET } = load('app/api/events/route.js')
    const fetchProps = load('server/fetchProps.js').default
    const get = async (params = {}) => {
      const query = new URLSearchParams({
        scope: 'past',
        tenantId: String(other),
        ...params,
      })
      const response = await GET({
        url: 'http://localhost/api/events?' + query,
      })
      assert.equal(response.status, 200)
      return response.json()
    }
    const work = (eventType, fields = {}) => ({
      _id: new ObjectId(),
      tenantId,
      status: 'canceled',
      eventType,
      ...fields,
    })
    const sameDate = Array.from({ length: 123 }, (_, i) =>
      work('Отмена ' + i, {
        requestCreatedAt: new Date('2020-06-01'),
        createdAt: new Date('2020-11-01'),
        eventDate: null,
        dateEnd: null,
        aiEditReceipts: ['private'],
        calendarSyncJob: { generation: 'private' },
      })
    )
    const past = [
      work('Только окончание', { dateEnd: new Date('2020-08-01') }),
      work('Только создание', { createdAt: new Date('2020-07-01') }),
      ...sameDate.reverse(),
      work('С началом и концом', {
        eventDate: new Date('2020-05-01'),
        dateEnd: new Date('2020-09-01'),
        status: 'closed',
      }),
      work('Без дат вообще'),
    ]
    const upcoming = [
      work('Будущая отмена', { eventDate: new Date('2099-01-01') }),
      work('Ещё идёт', {
        eventDate: new Date('2020-02-01'),
        dateEnd: new Date('2099-02-01'),
      }),
      ...['draft', 'active', 'closed'].map((status) =>
        work(status, { status })
      ),
    ]
    await Events.collection.insertMany([
      ...[...past].reverse(),
      ...upcoming,
      work('Чужая отмена', { tenantId: other }),
      work('Чужая заявка', { tenantId: other, status: 'draft' }),
    ])
    const ids = (rows) => rows.map((row) => String(row._id))
    const first = await get()
    const ssr = await fetchProps(user, 'eventsPast')
    assert.deepEqual(ssr.eventsPaging, first.meta)
    assert.deepEqual(ssr.events, first.data)
    assert.equal(first.data.length, 120)
    assert.equal(first.meta.totalCount, past.length)
    assert.equal(first.meta.hasMore, true)
    assert.ok(first.meta.nextBefore)
    const next = await get({ before: ssr.eventsPaging.nextBefore })
    assert.equal(next.meta.hasMore, false)
    assert.equal(next.meta.totalCount, past.length)
    const combined = [...first.data, ...next.data]
    assert.deepEqual(ids(combined), ids(past))
    assert.ok(
      combined.every(
        (item) =>
          !(
            'sortDate' in item ||
            'aiEditReceipts' in item ||
            'calendarSyncJob' in item
          )
      )
    )

    const future = await get({ scope: 'upcoming' })
    assert.deepEqual(ids(future.data).sort(), ids(upcoming).sort())
    const initial = await fetchProps(user, 'eventsUpcoming')
    assert.deepEqual(ids(initial.events).sort(), ids(upcoming).sort())

    const count = await get({ statusCanceled: true, countOnly: 1 })
    assert.deepEqual(count.data, [])
    assert.equal(count.meta.totalCount, past.length - 1)
    assert.equal(count.meta.nextBefore, null)
    const range = await get({ dateFrom: '2020-01-01', dateTo: '2021-01-01' })
    assert.deepEqual(
      range.data.map((item) => item.eventType),
      ['С началом и концом']
    )
    const legacy = await get({ before: '2020-08-15T00:00:00.000Z' })
    const rest = await get({ before: legacy.meta.nextBefore })
    assert.deepEqual(
      ids([...legacy.data, ...rest.data]),
      ids(past.filter((row) => row.status !== 'closed'))
    )
  }
)
