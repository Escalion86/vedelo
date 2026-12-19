import test from 'node:test'
import assert from 'node:assert/strict'
import { getStatisticsChartScale } from '../helpers/statisticsChartScale.mjs'

test('График статистики всегда масштабируется в тысячах рублей, даже для миллионов', () => {
  assert.deepEqual(getStatisticsChartScale(1_093_448), { divisor: 1000, unit: 'тыс. ₽' })
  assert.deepEqual(getStatisticsChartScale(543_700), { divisor: 1000, unit: 'тыс. ₽' })
  assert.deepEqual(getStatisticsChartScale(1_000), { divisor: 1000, unit: 'тыс. ₽' })
  assert.deepEqual(getStatisticsChartScale(999.5), { divisor: 1, unit: '₽' })
  assert.deepEqual(getStatisticsChartScale(0), { divisor: 1, unit: '₽' })
  assert.deepEqual(getStatisticsChartScale(-2_500_000), { divisor: 1000, unit: 'тыс. ₽' })
})
