import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PRIMARY_WEB_BILLING_PROVIDER,
  getVisibleWebBillingProviders,
  getWebBillingProvider,
} from './billingProviders.mjs'

test('обычному web-пользователю доступна только Точка', () => {
  assert.deepEqual(
    getVisibleWebBillingProviders().map((provider) => provider.id),
    ['tochka']
  )
  assert.equal(PRIMARY_WEB_BILLING_PROVIDER.id, 'tochka')
})

test('разработчик видит Точку и ЮKassa', () => {
  assert.deepEqual(
    getVisibleWebBillingProviders({ isDeveloper: true }).map(
      (provider) => provider.id
    ),
    ['tochka', 'yookassa']
  )
})

test('клиент использует только выбранного провайдера оплаты Ведело', () => {
  assert.deepEqual(getVisibleWebBillingProviders({ paymentProvider: 'ozon-pay' }).map(({ id }) => id), ['ozon-pay'])
  assert.deepEqual(getVisibleWebBillingProviders({ paymentProvider: 'yookassa' }).map(({ id }) => id), ['yookassa'])
  assert.equal(getWebBillingProvider('__proto__'), null)
  assert.equal(getWebBillingProvider('ozon-pay').paymentButtonLabel, 'Оплатить через Ozon Pay')
})
