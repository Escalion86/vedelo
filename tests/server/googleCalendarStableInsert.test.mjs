import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { loadBindings } from 'next/dist/build/swc/index.js'
import { chain, loader } from './stageFLoader.cjs'
import {
  googleCalendarConnectionKey,
  googleCalendarResourceKey,
  insertOrReadGoogleCalendarResource,
} from '../../server/googleCalendarStableInsert.mjs'

const calendarId = 'fixture-calendar'
const key = googleCalendarResourceKey('tenant-a', calendarId, 'work-id')
const duplicate = () => Object.assign(Error('duplicate'), { response: { status: 409 } })

test('resource IDs are stable, Google-compatible, and scoped to work, task, calendar and tenant', () => {
  assert.match(key, /^[0-9a-v]{5,1024}$/)
  assert.equal(googleCalendarResourceKey('tenant-a', calendarId, 'work-id'), key)
  assert.equal(new Set([
    key,
    googleCalendarResourceKey('tenant-b', calendarId, 'work-id'),
    googleCalendarResourceKey('tenant-a', 'other-calendar', 'work-id'),
    googleCalendarResourceKey('tenant-a', calendarId, 'other-work'),
    googleCalendarResourceKey('tenant-a', calendarId, 'work-id', 'task-id'),
  ]).size, 5)
  const user = { _id: 'user' }, connection = { refreshToken: 'fixture' }
  assert.notEqual(googleCalendarConnectionKey(user, connection, calendarId), googleCalendarConnectionKey(user, connection, 'new-calendar'))
  assert.notEqual(googleCalendarConnectionKey(user, connection, calendarId), googleCalendarConnectionKey(user, { refreshToken: 'rotated' }, calendarId))
})

test('lost insert response and parallel callers reconcile one existing provider resource', async () => {
  const resources = new Map()
  let loseResponse = true
  const events = {
    async insert({ resource }) {
      if (resources.has(resource.id)) throw duplicate()
      resources.set(resource.id, resource)
      if (loseResponse) { loseResponse = false; throw Error('lost response') }
      return { data: resource }
    },
    async get({ eventId }) { return { data: resources.get(eventId) } },
    async update({ eventId, resource }) {
      const data = { ...resource, id: eventId }
      resources.set(eventId, data)
      return { data }
    },
  }
  const send = () => insertOrReadGoogleCalendarResource(events, calendarId, { summary: 'Work' }, key)
  await assert.rejects(send(), /lost response/)
  const responses = await Promise.all([send(), send()])
  assert.deepEqual(responses.map(response => response.data.id), [key, key])
  assert.equal(resources.size, 1)
  assert.equal(resources.get(key).extendedProperties.private.vedeloKey, key)
})

test('a collision without ownership is rejected and an owned replay rechecks authorization', async () => {
  let writes = 0
  let existing = { id: key, extendedProperties: { private: { vedeloKey: 'foreign' } } }
  const events = {
    async insert() { throw duplicate() },
    async get() { return { data: existing } },
    async update() { writes += 1 },
  }
  await assert.rejects(insertOrReadGoogleCalendarResource(events, calendarId, {}, key), /duplicate/)
  existing = { id: key, extendedProperties: { private: { vedeloKey: key } } }
  let checked = 0
  await assert.rejects(insertOrReadGoogleCalendarResource(events, calendarId, {}, key, async () => {
    if (++checked === 2) throw Error('connection changed')
  }), /connection changed/)
  assert.equal(writes, 0)
})

test('cancellation reaches the original calendar before Google Tasks reconciliation', async () => {
  await loadBindings()
  const tenantId = 'tenant-a'
  const user = { _id: tenantId, role: 'dev', googleCalendar: {
    enabled: true, refreshToken: 'fixture', tasksBeta: { enabled: true },
    deleteCanceledFromCalendar: true, statusColors: { canceled: '11' },
  } }
  const work = {
    _id: 'work-id', tenantId, status: 'canceled', eventDate: new Date('2030-10-01T12:00:00Z'),
    googleCalendarId: key, googleCalendarCalendarId: calendarId,
  }
  const removed = { _id: 'removed' }
  const previous = { ...work, status: 'draft', additionalEvents: [removed] }
  const guard = { syncVersion: 4 }
  const options = { eventGuard: guard, requestOptions: { retry: false } }
  const calls = []
  let taskFailure = true
  let missing = false
  const db = async () => {}
  const events = {
    async delete(params) {
      assert.deepEqual(params, { calendarId, eventId: key })
      calls.push('delete')
      if (missing) throw Object.assign(Error('gone'), { code: 410 })
    },
    async update(params) {
      assert.equal(params.calendarId, calendarId)
      assert.equal(params.eventId, key)
      assert.match(params.resource.summary, /^\[ОТМЕНЕНО\] /)
      assert.equal(params.resource.colorId, '11')
      assert.deepEqual(params.resource.reminders, { useDefault: false, overrides: [] })
      calls.push('update')
      return { data: { id: key } }
    },
  }
  const load = loader({
    '@server/dbConnect': db, 'server\\dbConnect.js': db, 'server/dbConnect.js': db,
    '@server/googleAdditionalSync': {
      async syncGoogleAdditionalEvents(account, params) {
        assert.equal(account, user)
        assert.equal(params.previousEvent.additionalEvents[0]._id, removed._id)
        assert.equal(params.requestOptions, options.requestOptions)
        calls.push('tasks')
        if (taskFailure) throw Object.assign(Error('tasks rate limit'), { code: 429 })
        return { errors: [] }
      },
    },
    '@server/googleEventDescription': {
      buildGoogleEventDescription: async () => {
        calls.push('description')
        return { preparedText: '' }
      },
      sanitizeToPlainText: value => value,
      isValidDateValue: date => date instanceof Date && Number.isFinite(date.getTime()),
    },
    '@server/googleUserCalendarClient': {
      getUserCalendarClient: () => ({ events }),
      getUserCalendarId: () => 'another-calendar',
      normalizeCalendarSettings: account => account.googleCalendar,
    },
    '@models/Events': { updateOne: async (filter, update) => {
      assert.deepEqual(filter, { _id: work._id, tenantId, googleCalendarId: key, ...guard })
      assert.deepEqual(update, { googleCalendarId: '', googleCalendarCalendarId: '' })
      calls.push('unlink')
      return { matchedCount: 1 }
    } },
    '@models/SiteSettings': { findOne: () => chain(null) },
    '@models/Histories': {}, '@models/Services': {}, '@models/Clients': {}, '@models/Transactions': {},
  })
  const { updateEventInCalendar } = load('server/CRUD.js')
  const run = (event = { ...work }, check = async () => {}) =>
    updateEventInCalendar(event, null, user, previous, check, options)

  assert.equal(await run({ ...work, tenantId: 'other' }), undefined)
  await assert.rejects(run(undefined, async () => { throw Error('obsolete') }), /obsolete/)
  assert.deepEqual(calls, [])
  await assert.rejects(run(), { code: 429 })
  assert.deepEqual(calls.splice(0), ['delete', 'tasks'])
  taskFailure = false
  missing = true
  assert.equal(await run(), null)
  assert.deepEqual(calls.splice(0), ['delete', 'tasks', 'unlink'])
  user.googleCalendar.deleteCanceledFromCalendar = false
  taskFailure = true
  await assert.rejects(run(), { code: 429 })
  assert.deepEqual(calls, ['description', 'update', 'tasks'])
})

test('calendar sync keeps ownership when writing or cleaning Mongoose task links', async () => {
  await loadBindings()
  const Work = mongoose.model('CalendarLinkFixture', new mongoose.Schema({
    tenantId: mongoose.Schema.Types.ObjectId,
    eventDate: Date,
    additionalEvents: [{ title: String, date: Date, googleSyncMode: String }],
  }))
  const tenantId = new mongoose.Types.ObjectId()
  const when = new Date('2030-10-01T12:00:00Z')
  const work = new Work({ tenantId, eventDate: when, additionalEvents: [
    { title: 'Call back', date: when, googleSyncMode: 'event' },
    { title: 'Do not export', date: when, googleSyncMode: 'none' },
  ] })
  const removedTaskId = new mongoose.Types.ObjectId()
  const collidingTaskId = new mongoose.Types.ObjectId()
  const removedKey = googleCalendarResourceKey(tenantId, calendarId, work._id, removedTaskId)
  const collidingKey = googleCalendarResourceKey(tenantId, calendarId, work._id, collidingTaskId)
  const inserted = [], inspected = [], deleted = [], writes = []
  const db = async () => {}
  const load = loader({
    '@server/dbConnect': db,
    'server\\dbConnect.js': db,
    'server/dbConnect.js': db,
    '@server/googleAdditionalSync': {},
    '@server/googleEventDescription': {
      buildGoogleEventDescription: async () => ({ preparedText: '', clientContactLines: [], colleagueContactLines: [] }),
      sanitizeToPlainText: value => value,
      isValidDateValue: date => date instanceof Date && Number.isFinite(date.getTime()),
    },
    '@server/googleUserCalendarClient': {
      getUserCalendarClient: () => ({ events: {
        insert: async ({ resource }) => {
          inserted.push(resource)
          return { data: resource }
        },
        get: async ({ eventId }) => {
          inspected.push(eventId)
          return { data: {
            id: eventId,
            extendedProperties: { private: { vedeloKey: eventId === removedKey ? removedKey : 'unowned' } },
          } }
        },
        delete: async ({ eventId }) => { deleted.push(eventId) },
      } }),
      getUserCalendarId: () => calendarId,
      normalizeCalendarSettings: () => ({ enabled: true, refreshToken: 'fixture' }),
    },
    '@models/Events': { updateOne: async (filter, update) => { writes.push({ filter, update }); return { matchedCount: 1 } } },
    '@models/SiteSettings': { findOne: () => chain(null) },
    '@models/Histories': {},
    '@models/Services': {},
    '@models/Clients': {},
    '@models/Transactions': {},
  })
  await load('server/CRUD.js').updateEventInCalendar(
    work,
    null,
    { _id: tenantId },
    { additionalEvents: [{ _id: removedTaskId }, { _id: collidingTaskId }] },
    undefined,
    { eventGuard: {} },
  )
  const task = work.additionalEvents[0]
  const taskKey = googleCalendarResourceKey(tenantId, calendarId, work._id, task._id)
  assert.deepEqual(inserted.map(item => item.id), [
    googleCalendarResourceKey(tenantId, calendarId, work._id), taskKey,
  ])
  assert.deepEqual(inspected, [removedKey, collidingKey])
  assert.deepEqual(deleted, [removedKey])
  const taskWrite = writes.find(({ filter }) => filter.additionalEvents)
  assert.equal(taskWrite.filter.tenantId, tenantId)
  assert.equal(taskWrite.filter.additionalEvents.$elemMatch._id, task._id)
  assert.deepEqual(taskWrite.update, { $set: { 'additionalEvents.$.googleCalendarEventId': taskKey } })
})
