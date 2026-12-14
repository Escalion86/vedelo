import assert from 'node:assert/strict'
import test from 'node:test'
import {
  creditWallet,
  debitWallet,
  releaseWalletHold,
  reverseWalletCredit,
  settleBankWalletCredit,
  walletFields,
  walletFunding,
} from './billingWallet.mjs'

const source = (paymentId, amountKopecks) => ({ paymentId, amountKopecks })
const wallet = {
  balance: 101.15,
  bonusBalance: 10.01,
  walletSources: [source('first', 5000), source('second', 3000)],
}

test('бонусы и неразмеченные средства расходуются до банковских пополнений', () => {
  const debit = debitWallet(wallet, 7300)
  assert.deepEqual(walletFunding(debit), {
    bonusKopecks: 1001,
    untrackedKopecks: 1114,
    sources: [source('first', 5000), source('second', 185)],
  })
  assert.deepEqual(walletFields(debit), {
    balance: 28.15, bonusBalance: 0, walletSources: [source('second', 2815)],
  })
  assert.equal(debitWallet(wallet, 10116), null)
  assert.equal(debitWallet(wallet, 10115).balance, 0)
})

test('исторический остаток и резерв без разбивки не становятся банковским пополнением', () => {
  const legacy = { balance: 30 }
  const debit = debitWallet(legacy, 1101)
  assert.deepEqual(walletFunding(debit), {
    bonusKopecks: 0, untrackedKopecks: 1101, sources: [],
  })
  assert.deepEqual(releaseWalletHold(debit, undefined, 1101), {
    balance: 30, bonusBalance: 0, walletSources: [],
  })
})

test('закрытие резерва сохраняет разбивку и исходные платежи до копейки', () => {
  for (const reserved of [1, 1001, 1002, 2115, 5500, 7115, 10115]) {
    const debit = debitWallet(wallet, reserved)
    const funding = walletFunding(debit)
    for (const spent of [0, Math.floor(reserved / 2), reserved]) {
      assert.deepEqual(
        releaseWalletHold(debit, funding, reserved, spent),
        walletFields(debitWallet(wallet, spent))
      )
    }
  }
})

test('пополнение между резервом и расчётом не заменяет источники списания', () => {
  const hold = debitWallet(wallet, 8500)
  const updated = creditWallet(hold, { bonusKopecks: 500, sources: [source('third', 120)] })
  const released = releaseWalletHold(updated, walletFunding(hold), 8500, 5000)
  assert.deepEqual(released, {
    balance: 57.35, bonusBalance: 5,
    walletSources: [source('first', 2115), source('second', 3000), source('third', 120)],
  })
})

test('отмена начисления не расходует чужую категорию остатка', () => {
  assert.equal(reverseWalletCredit(wallet, 1002, true), null)
  assert.equal(reverseWalletCredit(wallet, 1115, false), null)
  assert.deepEqual(reverseWalletCredit(wallet, 1001, true), {
    ...wallet, balance: 91.14, bonusBalance: 0,
  })
  assert.deepEqual(reverseWalletCredit(wallet, 1114, false), {
    ...wallet, balance: 90.01,
  })
})

test('некорректная разбивка, дробные копейки и подмена ключа платежа отклоняются', async () => {
  assert.throws(() => debitWallet({ ...wallet, balance: 20 }, 1))
  assert.throws(() => debitWallet(wallet, -1))
  assert.throws(() => creditWallet(wallet, { sources: [source('bad', 0.1)] }))
  assert.throws(() => releaseWalletHold(wallet, { bonusKopecks: 1 }, 2))
  assert.throws(() => releaseWalletHold(wallet, {}, 0, 1))
  await assert.rejects(
    settleBankWalletCredit({ payment: { _id: 'bad.$operator', amount: 10 } }),
    /Некорректный банковский платёж/
  )
})
