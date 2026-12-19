import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'

import tariffsSchema from './tariffsSchema.js'
import { DEFAULT_TARIFF } from '../helpers/constants.js'

const TariffsSchemaTest =
  mongoose.models.TariffsSchemaTest ||
  mongoose.model(
    'TariffsSchemaTest',
    new mongoose.Schema(tariffsSchema, { timestamps: true })
  )

test('сроки оплаты по умолчанию открыты, выбранные сроки сохраняются по возрастанию', async () => {
  const legacy = TariffsSchemaTest.hydrate({ title: 'Базовый', price: 250 })
  assert.deepEqual([...legacy.allowedMonths], [1, 3, 6, 12])
  const paid = new TariffsSchemaTest({ title: 'Профи', price: 500, allowedMonths: [12, 6] })
  await paid.validate()
  assert.deepEqual([...paid.allowedMonths], [6, 12])
  paid.allowedMonths = [6]
  await paid.validate()
  assert.deepEqual([...paid.allowedMonths], [6])
})

test('схема отклоняет несуществующие, дублирующиеся и пустые сроки оплаты', async () => {
  for (const allowedMonths of [[], [4], [6, 6], [1, '6'], 6, null, [true], { $in: [1] }]) {
    const paid = new TariffsSchemaTest({ title: 'Профи', price: 500, allowedMonths })
    await assert.rejects(paid.validate(), /allowedMonths/)
  }
})

test('tariffsSchema: лимит включённого ИИ по умолчанию равен нулю', async () => {
  const doc = new TariffsSchemaTest({ title: 'Профи' })
  await doc.validate()
  assert.equal(doc.aiIncludedRubPerMonth, 0)
})

test('tariffsSchema: лимит включённого ИИ сохраняется числом', async () => {
  const doc = new TariffsSchemaTest({
    title: 'Профи',
    allowAi: true,
    aiIncludedRubPerMonth: 500,
  })
  await doc.validate()
  assert.equal(doc.aiIncludedRubPerMonth, 500)
})

test('tariffsSchema: отрицательный лимит включённого ИИ не проходит валидацию', async () => {
  const doc = new TariffsSchemaTest({
    title: 'Профи',
    allowAi: true,
    aiIncludedRubPerMonth: -1,
  })
  await assert.rejects(doc.validate())
})

test('DEFAULT_TARIFF: лимит включённого ИИ выключен по умолчанию', () => {
  assert.equal(DEFAULT_TARIFF.aiIncludedRubPerMonth, 0)
  assert.equal(DEFAULT_TARIFF.allowAi, false)
})

test('помощник разговора по умолчанию отключён, включая тарифы с ИИ и телефонией', async () => {
  assert.equal(DEFAULT_TARIFF.allowCallCoach, false)
  const legacy = TariffsSchemaTest.hydrate({ title: 'Профи', allowTelephony: true, allowAi: true })
  assert.equal(legacy.allowCallCoach, false)
  const personal = new TariffsSchemaTest({ title: 'Персональный', hidden: true, allowCallCoach: true })
  await personal.validate()
  assert.equal(personal.toObject().allowCallCoach, true)
})

test('Интернет-эквайринг Ozon Pay требует явного включения в тарифе', async () => {
  const legacy = new TariffsSchemaTest({ title: 'Профи' })
  const enabled = new TariffsSchemaTest({ title: 'Бизнес', allowOzonPayIntegration: true })
  await Promise.all([legacy.validate(), enabled.validate()])
  assert.equal(DEFAULT_TARIFF.allowOzonPayIntegration, false)
  assert.equal(legacy.allowOzonPayIntegration, false)
  assert.equal(enabled.allowOzonPayIntegration, true)
})
