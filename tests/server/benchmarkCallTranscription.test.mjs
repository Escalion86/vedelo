import test from 'node:test'
import assert from 'node:assert/strict'
import { benchmark, scoreNumbers } from '../../scripts/benchmarkCallTranscription.mjs'

const synthesize = () => Buffer.alloc(44 + 32000)
const paid = ['--confirm-two-paid-requests']

test('проверка без флага не читает ключ, не отправляет звук и не принимает файлы', async () => {
  const options = { synthesize, readKey: assert.fail, send: assert.fail }
  assert.deepEqual(await benchmark([], options), {
    mode: 'offline', models: ['whisper-1', 'gpt-transcribe'], durationMs: 1000, requests: 0,
  })
  for (const flags of [['--live'], [...paid, '--wav', 'recording.wav'], [...paid, ...paid]]) {
    await assert.rejects(benchmark(flags, options), /параметр/)
  }
  await assert.rejects(benchmark(paid, { ...options, readKey: () => '' }), /AITUNNEL_KEY/)
})

test('оценка проверяет время и привязку каждой суммы к доходу или расходу', () => {
  for (const text of [
    'Начало в девятнадцать двадцать. Доход двадцать тысяч. Расход четыре тысячи.',
    'Начало в 19:20. Доход — 20 000. Расход 4 000.',
  ]) assert.equal(scoreNumbers(text).correct, 3)
  assert.equal(scoreNumbers('В 19:20. Расход 20000, доход 4000').correct, 1)
  assert.equal(scoreNumbers('В 19:30. Доход 2000, расход 40000').correct, 0)
})

test('обе модели получают один синтетический фрагмент, в отчёте только метрики', async () => {
  let ms = 0
  const files = []
  const report = await benchmark(paid, {
    synthesize, readKey: () => 'synthetic-key', now: () => ms,
    send: async (url, { body, redirect }) => {
      assert.equal(url, 'https://api.aitunnel.ru/v1/audio/transcriptions')
      assert.equal(redirect, 'error')
      assert.equal(body.get(files.length ? 'languages[]' : 'language'), 'ru')
      assert.equal(body.has('prompt'), false)
      files.push(Buffer.from(await body.get('file').arrayBuffer()))
      ms += 250
      return Response.json({ text: 'Тестовая запись 19:20, доход 20000, расход 4000', usage: { cost_rub: '0.15' } })
    },
  })
  assert.equal(files.length, 2)
  assert.deepEqual(files[0], files[1])
  assert.deepEqual(report.results.map(row => [row.model, row.numbers.correct, row.elapsedMs, row.costRub]), [
    ['whisper-1', 3, 250, 0.15], ['gpt-transcribe', 3, 250, 0.15],
  ])
  assert.doesNotMatch(JSON.stringify(report), /synthetic-key|Тестовая запись/)
})

test('ошибка одной модели не мешает измерению второй, повторной отправки нет', async () => {
  let count = 0
  const report = await benchmark(paid, {
    synthesize, readKey: () => 'synthetic-key',
    send: async () => {
      if (++count === 1) throw Error('private data')
      return Response.json({ text: '19:20' })
    },
  })
  assert.equal(count, 2)
  assert.equal(report.results[0].error, 'NETWORK')
  assert.equal(report.results[1].costRub, null)
  assert.doesNotMatch(JSON.stringify(report), /private data/)
})
