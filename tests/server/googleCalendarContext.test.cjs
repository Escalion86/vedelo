const test = require('node:test')
const assert = require('node:assert/strict')
const { loadBindings } = require('next/dist/build/swc')
const { loader } = require('./stageFLoader.cjs')

test('контекст календаря не создаёт клиент без пользователя, включения или разрешённого подключения', async () => {
  await loadBindings()
  const calls = []
  const context = loader({
    'server/dbConnect.js': async () => calls.push('db'),
    '@models/SiteSettings': {},
    '@server/googleUserCalendarClient': {
      normalizeCalendarSettings: user => user.googleCalendar || {},
      getUserCalendarClient: () => { calls.push('client'); return null },
      getUserCalendarId: () => { throw Error('Нет клиента — календарь не выбирается') },
    },
  })('server/googleCalendarContext.js')
  for (const user of [null, {}, { googleCalendar: { enabled: false, refreshToken: 'synthetic' } }, { googleCalendar: { enabled: true } }]) {
    assert.equal(await context.getCalendarContext(user), null)
    assert.equal(await context.addBlankEventToCalendar('tenant', user), null)
  }
  assert.deepEqual(calls, [])
  assert.equal(await context.getCalendarContext({ googleCalendar: { enabled: true, refreshToken: 'synthetic' } }), null)
  assert.deepEqual(calls, ['client'])
})

test('контекст календаря сохраняет tenant, параметры клиента, часовой пояс, напоминания и callback-ошибку', async () => {
  await loadBindings()
  const reads = []
  let error
  let inserted
  let selected
  const client = { events: { insert(options, callback) {
    inserted = options
    callback(error, error ? undefined : { data: { id: 'synthetic-calendar-event' } })
  } } }
  const user = { _id: 'owner', googleCalendar: { enabled: true, refreshToken: 'synthetic', reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] } } }
  const context = loader({
    'server/dbConnect.js': async () => reads.push('db'),
    '@models/SiteSettings': { findOne(filter) {
      reads.push(filter)
      return { select(value) { assert.equal(value, 'timeZone'); return this }, async lean() { return { timeZone: 'Europe/Moscow' } } }
    } },
    '@server/googleUserCalendarClient': {
      normalizeCalendarSettings: value => value.googleCalendar,
      getUserCalendarClient: (value, requestOptions) => { selected = { value, requestOptions }; return client },
      getUserCalendarId: value => { assert.equal(value, user); return 'synthetic-calendar' },
    },
  })('server/googleCalendarContext.js')
  assert.equal(await context.getSiteTimeZone(null), 'Asia/Krasnoyarsk')
  assert.deepEqual(reads, [])
  const requestOptions = { retry: false }
  assert.deepEqual(await context.getCalendarContext(user, requestOptions), { calendar: client, calendarId: 'synthetic-calendar' })
  assert.equal(selected.value, user)
  assert.equal(selected.requestOptions, requestOptions)
  assert.deepEqual(await context.addBlankEventToCalendar('tenant', user), { googleCalendarId: 'synthetic-calendar-event', googleCalendarCalendarId: 'synthetic-calendar' })
  assert.deepEqual(reads, ['db', { tenantId: 'tenant' }])
  assert.equal(inserted.resource.summary, '[blank]')
  assert.equal(inserted.resource.start.timeZone, 'Europe/Moscow')
  assert.equal(inserted.resource.end.timeZone, 'Europe/Moscow')
  assert.deepEqual(inserted.resource.reminders, { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] })
  assert(inserted.resource.start.dateTime instanceof Date)
  assert(inserted.resource.end.dateTime instanceof Date)
  error = Error('synthetic provider failure')
  await assert.rejects(context.addBlankEventToCalendar('tenant', user), value => value === error)
})
