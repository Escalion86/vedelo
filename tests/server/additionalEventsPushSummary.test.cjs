const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

const loadSummary = async () => {
  const { load } = await createLoader({
    '@models/Events': {},
    '@models/SiteSettings': {},
    '@models/PushReminderLogs': {},
    '@server/pushNotifications': { logPushDelivery: async () => {} },
    '@server/multiChannelPush': { sendMultiChannelPushToTenant: async () => ({ ok: true }) },
  })
  return load('server/additionalEventsPushReminders.js')
}

test('daily summary builds all sections without ReferenceError', async () => {
  const { buildSummaryPayload } = await loadSummary()
  const payload = buildSummaryPayload({
    tenantSettings: { custom: { primaryEntityTerminology: 'events' } },
    timeZone: 'Asia/Krasnoyarsk',
    next24hEvents: [
      { eventId: 'e1', title: 'Свадьба', date: new Date('2026-12-20T03:00:00.000Z') },
    ],
    needsClosingCount: 1,
    overdueAdditionalEvents: [
      {
        eventId: 'e1',
        eventTitle: 'Свадьба',
        additionalTitle: 'Позвонить',
        date: new Date('2026-12-19T08:00:00.000Z'),
      },
    ],
    todayAdditionalEvents: [
      {
        eventId: 'e1',
        eventTitle: 'Свадьба',
        additionalTitle: 'Встреча',
        date: new Date('2026-12-20T08:30:00.000Z'),
      },
    ],
  })

  assert.ok(payload)
  assert.equal(payload.title, '📋 Сводка: 4 напоминаний')
  assert.equal(
    payload.body,
    [
      '📅 На сегодня: 1 мероприятий',
      '• Свадьба — 20.12 10:00',
      '',
      '📋 Закрыть: 1 мероприятий',
      '',
      '📌 Задачи/События: 1 просрочено, 1 сегодня',
      '• Позвонить — просрочено',
      '• Встреча — сегодня 15:30',
    ].join('\n')
  )
  assert.equal(payload.requireInteraction, true)
  assert.deepEqual(payload.data, {
    url: '/cabinet/attention',
    type: 'push_reminder_summary',
    totalCount: 4,
    needsClosingCount: 1,
    overdueAdditionalCount: 1,
    todayAdditionalCount: 1,
    next24hCount: 1,
  })
})

test('daily summary uses order terminology and omits empty sections', async () => {
  const { buildSummaryPayload } = await loadSummary()
  const payload = buildSummaryPayload({
    tenantSettings: { custom: { primaryEntityTerminology: 'orders' } },
    timeZone: 'Asia/Krasnoyarsk',
    todayAdditionalEvents: [
      {
        eventId: 'e2',
        eventTitle: 'Заказ',
        additionalTitle: 'Согласовать смету',
        date: new Date('2026-12-20T08:30:00.000Z'),
      },
    ],
  })

  assert.ok(payload)
  assert.equal(payload.title, '📋 Напоминания: 1 заказов')
  assert.equal(
    payload.body,
    ['📌 Задачи/События: 1 сегодня', '• Согласовать смету — сегодня 15:30'].join('\n')
  )
  assert.equal(payload.requireInteraction, false)
})

test('daily summary payload is null when there is nothing due', async () => {
  const { buildSummaryPayload } = await loadSummary()
  assert.equal(buildSummaryPayload({ tenantSettings: {} }), null)
})
