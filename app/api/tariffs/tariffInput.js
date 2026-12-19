import { NextResponse } from 'next/server'
import { TARIFF_MONTHS, isValidTariffMonths } from '@helpers/tariffMonths.mjs'
import tariffsSchema from '../../../schemas/tariffsSchema.js'

const invalid = (error) => ({
  error: NextResponse.json({ success: false, error }, { status: 400 }),
})

// A partial update from an older client must leave the saved periods alone.
export async function readTariffInput(request) {
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return invalid('Некорректные данные тарифа')

  const fields = {}
  for (const [key, value] of Object.entries(body)) {
    if (key.startsWith('$') || key.includes('.')) return invalid('Недопустимое поле тарифа')
    if (!Object.hasOwn(tariffsSchema, key)) continue
    if (key === 'allowCallCoach' && typeof value !== 'boolean')
      return invalid('Укажите, включён ли «Помощник разговора» в тариф')
    if (key === 'allowedMonths') {
      if (!isValidTariffMonths(value))
        return invalid('Укажите сроки оплаты без повторов. Допустимые значения — 1, 3, 6 и 12 месяцев')
      fields.allowedMonths = TARIFF_MONTHS.filter((months) => value.includes(months))
    } else {
      if (value !== null && typeof value === 'object') return invalid('Некорректное значение поля тарифа')
      fields[key] = value
    }
  }
  if (!Object.keys(fields).length) return invalid('Укажите параметры тарифа')
  return { fields }
}
