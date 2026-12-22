const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { readFileSync } = require('node:fs')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { loadBindings, transformSync } = require('next/dist/build/swc')

// Настоящие выделенные модули. Подменены только оболочки полей и пиктограмм;
// данные, нормализация, JSX строк и месячных итогов не заменяются.
function loader(mocks = {}) {
  const cache = new Map()
  function load(file) {
    const filename = path.resolve(file)
    if (filename.endsWith('.json')) return JSON.parse(readFileSync(filename, 'utf8'))
    if (filename.endsWith('.css')) return {}
    if (cache.has(filename)) return cache.get(filename).exports
    const mod = { exports: {} }
    cache.set(filename, mod)
    const { code } = transformSync(readFileSync(filename, 'utf8'), {
      filename,
      jsc: { parser: { syntax: 'ecmascript', jsx: true }, transform: { react: { runtime: 'automatic' } } },
      module: { type: 'commonjs' },
    })
    new Function('require', 'module', 'exports', code)(id => {
      if (Object.hasOwn(mocks, id)) return mocks[id]
      if (id === '@components/CabinetIcon' || id === '@components/FieldHelp') return () => null
      if (id === '@components/Input') return props => React.createElement('input', { value: props.value, readOnly: true })
      if (id === 'next/image') return () => null
      let target
      if (id.startsWith('@helpers/')) target = path.resolve('helpers', id.slice(9))
      else if (id.startsWith('.')) target = path.resolve(path.dirname(filename), id)
      if (!target) return require(id)
      return load(path.extname(target) ? target : target + '.js')
    }, mod, mod.exports)
    return mod.exports
  }
  return load
}
let load
const modal = 'layouts/modals/modalsFunc/'
test.before(async () => { await loadBindings(); load = loader() })

test('значения формы: нормализация не меняет вход, сохраняет идентификаторы и настройки синхронизации', () => {
  const values = load(modal + 'eventFormValues.js')
  const defaults = load('helpers/constants.js').DEFAULT_ADDRESS
  assert.deepEqual(values.normalizeAddressValue(null), defaults)
  assert.deepEqual(values.normalizeAddressValue('Вход со двора'), { ...defaults, comment: 'Вход со двора' })
  const address = { ...defaults, comment: 'Звонок 2', unknown: 'не сохранять' }
  assert.deepEqual(values.normalizeAddressValue(address), { ...defaults, comment: 'Звонок 2' })
  assert.equal(address.unknown, 'не сохранять')
  assert.deepEqual(values.normalizeOtherContacts([null, 'строка', { clientId: 'c', comment: 123 }, {}]), [
    { clientId: 'c', comment: '' }, { clientId: null, comment: '' },
  ])
  const source = [{ _id: 'task', kind: 'task', done: true, doneAt: '2026-01-02', date: null, googleSyncMode: 'tasks', googleDurationMinutes: 45, googleCalendarEventId: 'g', title: 'Связаться' }, { _id: 'meeting', kind: 'event', done: true, doneAt: 'old' }]
  const before = structuredClone(source)
  assert.deepEqual(values.normalizeAdditionalEvents([null, ...source]), [
    { _id: 'task', kind: 'task', done: true, doneAt: '2026-01-02', date: null, googleSyncMode: 'tasks', googleDurationMinutes: 45, googleCalendarEventId: 'g', title: 'Связаться', description: '' },
    { _id: 'meeting', kind: 'event', done: false, doneAt: null, date: null, googleSyncMode: undefined, googleDurationMinutes: undefined, googleCalendarEventId: '', title: '', description: '' },
  ])
  assert.deepEqual(source, before)
})

test('значения формы: прежние правила даты для заявки, отмены и прошлого дня', () => {
  const values = load(modal + 'eventFormValues.js')
  for (const status of ['draft', 'canceled']) assert.equal(values.requiresStartDate(status), false)
  for (const status of ['active', 'closed', undefined]) assert.equal(values.requiresStartDate(status), true)
  const today = require('dayjs')('2026-12-22')
  assert.equal(values.getChangedPastDate('2026-12-21', null, today), '21.12.2026')
  assert.equal(values.getChangedPastDate('2026-12-21', '2026-12-21T18:00', today), null)
  assert.equal(values.getChangedPastDate('2026-12-22', null, today), null)
})

test('строка операции сохраняет назначение, обязательство, долю платежа и безопасный текст', () => {
  const Operation = load(modal + 'EventOperationRow.js').default
  const render = transaction => renderToStaticMarkup(React.createElement(Operation, { transaction }))
  const planned = render({ type: 'income', amount: 12000, category: 'deposit', customPurpose: '  Своя цель  ', paymentMethod: 'obligation', date: 'invalid', allocatedFromAmount: 24000, comment: '<script>не исполнять</script>' })
  assert.match(planned, /data-tone="planned"/)
  assert.match(planned, /Своя цель/)
  assert.match(planned, /Обязательство/)
  assert.match(planned, /Доля из платежа/)
  assert.match(planned, /не указана/)
  assert.match(planned, /&lt;script&gt;/)
  assert.doesNotMatch(planned, /<script>/)
  const expense = render({ type: 'expense', amount: NaN, category: 'новая категория', paymentMethod: 'cash', date: null })
  assert.match(expense, /data-tone="expense"/)
  assert.match(expense, /новая категория/)
  assert.doesNotMatch(expense, /NaN/)
})

test('месячные итоги не смешивают факт и обязательства, статусы сохраняют подписи и пустое состояние', () => {
  const { MonthMoney, MonthEventStatusCard, getEventStatusCountsTotal } = load('layouts/content/StatisticsMonthSummary.js')
  const summary = { totalIncome: 10000, totalExpense: 4000, profit: 6000, paymentLeft: 2000, forecast: 7500, promisedIncome: 1000, plannedExpense: 500 }
  const html = renderToStaticMarkup(React.createElement(MonthMoney, { summary, expected: true, title: 'Ожидаемая прибыль' }))
  assert.match(html, /Выручка/)
  assert.match(html, /10\s000/)
  assert.match(html, /7\s500/)
  assert.match(html, /В фактические доходы и расходы не входят/)
  const statusCounts = { draft: 1, confirmed: 2, finished: 3, canceled: 4, closed: 99 }
  assert.equal(getEventStatusCountsTotal(statusCounts), 10)
  const card = renderToStaticMarkup(React.createElement(MonthEventStatusCard, { title: 'Заказы', totalCount: 10, statusCounts, isPastMonth: true }))
  assert.match(card, /Без итога/)
  assert.match(card, /width:10%/)
  const empty = renderToStaticMarkup(React.createElement(MonthEventStatusCard, { title: 'Заказы', totalCount: 0, statusCounts: {}, emptyText: 'Нет заказов' }))
  assert.match(empty, /Нет заказов/)
})

test('подтверждение телефона: предварительный просмотр, звонок, ожидание СМС и завершение', () => {
  const Verification = load('app/login/VerificationBlock.js').default
  const props = { flow: 'register', phone: '79000000000', setVerifyState() {}, sendSmsFallback() {}, checkSmsCode() {}, primaryMethod: 'call', verifyState: {} }
  const render = overrides => renderToStaticMarkup(React.createElement(Verification, { ...props, ...overrides }))
  assert.equal(render({ previewOnly: true }), '')
  assert.match(render({}), /бесплатно позвонить/)
  const call = render({ verifyState: { callId: 'call', authPhone: '89001234567' } })
  assert.match(call, /href="tel:\+79001234567"/)
  assert.match(call, /\+7 \(900\) 123-45-67/)
  assert.match(call, /через 60 секунд/)
  assert.doesNotMatch(call, /Получить код по SMS/)
  const sms = render({ verifyState: { smsRequested: true, smsReady: true, smsCode: '1234', loadingSmsSend: true } })
  assert.match(sms, /Отправка SMS/)
  assert.match(sms, /disabled/)
  assert.doesNotMatch(sms, /href="tel:/)
  assert.match(render({ verifyState: { verified: true } }), /role="status">Телефон подтвержден/)
})
