import test from 'node:test'
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { statisticsResponse } from './statisticsResponse.mjs'
const payload = { success: true, data: { transactions: Array.from({ length: 3000 }, (_, i) => ({ _id: String(i), amount: i, comment: 'Исходная операция' })) } }
for (const encoding of ['', 'identity', 'gzip;q=0', 'br, gzip;q=0']) test(`Несжатый ответ: ${encoding}`, async () => {
  const response = await statisticsResponse(payload, encoding)
  assert.equal(response.headers.get('content-encoding'), null)
  assert.deepEqual(await response.json(), payload)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
})
test('Gzip сохраняет весь DTO побайтно и согласует кодирование', async () => {
  const response = await statisticsResponse(payload, 'gzip, deflate, br')
  assert.equal(response.headers.get('content-encoding'), 'gzip')
  assert.equal(response.headers.get('vary'), 'Accept-Encoding')
  const bytes = Buffer.from(await response.arrayBuffer())
  const plain = Buffer.from(JSON.stringify(payload))
  assert.deepEqual(gunzipSync(bytes), plain)
  assert.ok(bytes.length < plain.length)
})
