import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addMonths,
  calculateBalanceRunway,
  calculateTariffChangeQuote,
  calculateTariffCredit,
  upgradePeriods,
} from './billingCalculations.js'

const now = new Date('2026-07-25T00:00:00.000Z')

test('повторное повышение сохраняет исходные даты и скидку, в зачёт идёт оплаченная часть', () => {
  const start = new Date('2026-01-01T00:00:00Z')
  const end = addMonths(start, 12)
  const half = new Date((+start + +end) / 2)
  const quarterLeft = new Date((+half + +end) / 2)
  const yearly = [{ startsAt: start, endsAt: end, months: 12, amount: 4800, discountPercent: 20 }]
  const first = upgradePeriods(yearly, 900, half)
  const next = calculateTariffChangeQuote({
    currentTariff: { _id: 'plus', price: 1000 }, targetTariff: { _id: 'max', price: 1200 },
    tariffActiveUntil: end, periods: first, now: quarterLeft, balance: 0,
    tariffDiscounts: { 12: 0 },
  })
  assert.equal(first[0].amount, 4320)
  assert.equal(next.creditAmount, 2160)
  assert.equal(next.chargeAmount, 2880)
  assert.equal(next.paymentAmount, 720)
  assert.equal(+next.activeUntil, +end)
})

test('billing forecast учитывает оплаченный период и полные месяцы баланса', () => {
  const result = calculateBalanceRunway({
    balance: 800,
    tariffPrice: 300,
    tariffActiveUntil: '2026-08-25T00:00:00.000Z',
    now,
  })
  assert.equal(result.fundedMonths, 2)
  assert.equal(result.fundedUntil, '2026-10-25T00:00:00.000Z')
  assert.equal(result.unlimited, false)
})

test('billing forecast отмечает бесплатный тариф без ограничения', () => {
  const result = calculateBalanceRunway({
    balance: 0,
    tariffPrice: 0,
    tariffActiveUntil: null,
    now,
  })
  assert.deepEqual(result, {
    fundedMonths: null,
    fundedUntil: null,
    unlimited: true,
  })
})

test('смена тарифа учитывает компенсацию и недостающую сумму', () => {
  const currentTariff = { _id: 'current', price: 300 }
  const periods = [{ startsAt: now, endsAt: '2026-08-25T00:00:00Z', amount: 240 }]
  const creditAmount = calculateTariffCredit({
    periods,
    now,
  })
  const quote = calculateTariffChangeQuote({
    periods,
    balance: 100,
    currentTariff,
    tariffActiveUntil: '2026-08-25T00:00:00.000Z',
    targetTariff: { _id: 'target', price: 500 },
    now,
  })
  assert.equal(creditAmount, 240)
  assert.equal(quote.creditAmount, creditAmount)
  assert.equal(quote.missingAmount, Math.max(500 - 100 - creditAmount, 0))
  assert.equal(quote.current, false)
})

test('предоплата считается по календарю, включая високосный февраль', () => {
  assert.equal(addMonths(new Date(2023, 10, 30), 3).getDate(), 29)
  assert.equal(addMonths(new Date(2023, 7, 31), 6).getDate(), 29)
  assert.equal(addMonths(new Date(2024, 1, 29), 12).getDate(), 28)
  const params = { targetTariff: { _id: 'plan', price: 333.33 }, tariffDiscounts: { 6: 10, 12: 25 } }
  for (const [months, total] of [[1, 333.33], [3, 999.99], [6, 1799.98], [12, 2999.97]]) {
    const quote = calculateTariffChangeQuote({ ...params, months, balance: total - 50 })
    assert.equal(quote.chargeAmount, total)
    assert.equal(quote.missingAmount, 50)
    assert.equal(quote.paymentAmount, 100)
    assert.equal(quote.balanceAfter, 50)
  }
})

test('зачёт не превосходит оплаченную сумму, не переоценивает продления и округляется до копейки вниз', () => {
  const periods = [
    { startsAt: 1000, endsAt: 3000, amount: 123.45 },
    { startsAt: 3000, endsAt: 5000, amount: 200 },
  ]
  const credit = (ms) => calculateTariffCredit({ periods, now: new Date(ms) })
  assert.equal(credit(500), 323.45)
  assert.equal(credit(2000), 261.72)
  assert.equal(credit(3000), 200)
  assert.equal(credit(5000), 0)
})

test('равный и дешёвый тарифы запрещены при оплате даже за год, пробный период не даёт денег', () => {
  const params = {
    currentTariff: { _id: 'old', price: 500 }, tariffActiveUntil: new Date(+now + 100),
    months: 12, now, periods: [{ startsAt: now, endsAt: new Date(+now + 100), amount: 400 }],
  }
  for (const price of [500, 300]) {
    const targetTariff = { _id: 'new', price }
    assert.match(calculateTariffChangeQuote({ ...params, targetTariff }).blockedReason, /дорогой/)
    const trial = calculateTariffChangeQuote({ ...params, targetTariff, trial: true })
    assert.equal(trial.blockedReason, '')
    assert.equal(trial.creditAmount, 0)
  }
})
