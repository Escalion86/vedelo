const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const test = require('node:test')

// One second of synthetic, mono, signed 16-bit PCM at 8 kHz.
function makeWav() {
  const pcm = Buffer.alloc(8000 * 2)
  for (let i = 0; i < 8000; i++) {
    pcm.writeInt16LE(Math.round(4096 * Math.sin((2 * Math.PI * 440 * i) / 8000)), i * 2)
  }
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(8000, 24)
  header.writeUInt32LE(16000, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return new File([header, pcm], 'synthetic.wav', { type: 'audio/wav' })
}

function uploadForm(fields = {}, audio = makeWav()) {
  const form = new FormData()
  for (const [key, value] of Object.entries({ operationId: randomUUID(), ...fields })) {
    form.set(key, String(value))
  }
  if (audio !== null) form.set('audio', audio)
  return form
}

test('Загрузка записи через Web и APK изолирует звонки и защищает от повторного анализа', {
  skip: !process.env.MONGOD_BINARY && 'Укажите MONGOD_BINARY для отдельной тестовой базы',
}, async (t) => {
  const { fixture } = require('./apiCycleFixture.cjs')
  const transcript = 'Синтетическая реплика о встрече.'
  const summary = 'Уточнить место встречи.'
  let recognitions = 0
  let analyses = 0
  let failure
  const f = await fixture('upload-audio', {
    async transcribeAudioBlob(audio, name, settings, options) {
      recognitions++
      assert.ok(audio instanceof Blob && audio.size === 16044)
      assert.ok(Buffer.from(await audio.slice(0, 4).arrayBuffer()).equals(Buffer.from('RIFF')))
      assert.ok(settings.tenantId === String(f.user._id))
      assert.equal(options.includeProvider, true)
      if (failure === 'transcription') throw new Error('Synthetic recognition error')
      return { transcript, provider: 'synthetic', model: 'test-asr' }
    },
    async analyzeCallTranscript(text, settings) {
      analyses++
      assert.ok(text === transcript)
      assert.ok(settings.tenantId === String(f.user._id))
      if (failure === 'analysis') throw new Error('Synthetic analysis error')
      return { summary, extractedFields: { budget: 1200 }, provider: 'synthetic', model: 'test-llm' }
    },
  })
  t.after(f.teardown)
  const Calls = f.model('Calls')
  await Calls.init()
  const scope = { tenantId: f.user._id }
  const own = await Calls.create({ ...scope, status: 'new', direction: 'outgoing' })
  const foreign = await Calls.create({ tenantId: f.foreign._id, status: 'new' })
  const counts = () => [recognitions, analyses]
  const upload = (actor, form) => f.request(actor,
    actor === 'web' ? '/calls/upload-audio' : '/mobile/v1/calls/upload-audio', 'POST', form
  )
  const setFlags = async (allowAi, allowTelephony) => {
    const result = await f.model('Tariffs').updateOne({ _id: f.tariff._id }, {
      $set: { allowAi, allowTelephony, allowCallCoach: false },
    })
    assert.equal(result.matchedCount, 1)
  }
  const checkFlag = async (expected) => {
    for (const path of ['/mobile/v1/calls', '/mobile/v1/calls/' + own._id]) {
      const response = await f.request('new', path)
      assert.equal(response.status, 200)
      assert.equal(response.body.canUploadAudio, expected)
    }
  }
  const checkReady = ({ status, body }) => {
    assert.equal(status, 200)
    assert.equal(body.success, true)
    assert.equal(body.data.status, 'ready')
    assert.equal('audioUpload' in body.data, false)
    assert.ok(body.data.transcript === transcript)
    assert.ok(body.data.aiSummary === summary)
    assert.equal(body.data.aiExtractedFields.budget, 1200)
  }

  await t.test('для загрузки нужны и телефония, и ИИ. Смена тарифа учитывается сразу', async () => {
    for (const route of ['/calls/upload-audio', '/mobile/v1/calls/upload-audio']) {
      assert.equal((await f.request('anonymous', route, 'POST', uploadForm())).status, 401)
    }
    await setFlags(false, true)
    await checkFlag(false)
    for (const actor of ['web', 'new']) {
      assert.equal((await upload(actor, uploadForm())).status, 403)
    }
    await setFlags(true, false)
    for (const actor of ['web', 'new']) {
      assert.equal((await upload(actor, uploadForm())).status, 403)
    }
    await setFlags(true, true)
    await checkFlag(true)
    assert.deepEqual(counts(), [0, 0])
  })

  await t.test('чужой звонок недоступен, подмена владельца и неверная форма отклоняются до ИИ', async () => {
    const staleTab = await f.request('web', '/calls/upload-audio', 'POST', uploadForm(), {
      'X-Call-Owner': String(f.foreign._id),
    })
    assert.equal(staleTab.status, 403)
    for (const actor of ['web', 'new']) {
      const denied = await upload(actor, uploadForm({ callId: foreign._id }))
      assert.equal(denied.status, 404)
      assert.equal(denied.body.success, false)
      assert.equal(denied.body.data, undefined)
    }
    const duplicate = uploadForm()
    duplicate.append('audio', makeWav())
    for (const form of [
      uploadForm({ tenantId: f.foreign._id }),
      uploadForm({ operationId: 'invalid' }),
      uploadForm({ callId: own._id, phone: '79000000011' }),
      uploadForm({}, null),
      duplicate,
    ]) {
      assert.equal((await upload('new', form)).status, 400)
    }
    const fakeWav = new File([new Uint8Array(1000)], 'invalid.wav', { type: 'audio/wav' })
    assert.equal((await upload('web', uploadForm({}, fakeWav))).status, 415)
    const tooBig = new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'large.wav', { type: 'audio/wav' })
    assert.equal((await upload('new', uploadForm({}, tooBig))).status, 413)
    assert.equal(await Calls.countDocuments(scope), 1)
    const untouched = await Calls.findOne({ tenantId: f.foreign._id, _id: foreign._id }).lean()
    assert.equal(untouched.status, 'new')
    assert.equal(untouched.transcript, '')
    assert.deepEqual(counts(), [0, 0])
  })

  await t.test('новая запись из Web видна в APK, повтор той же операции не вызывает ИИ', async () => {
    const fields = { operationId: randomUUID(), phone: '79000000011' }
    const created = await upload('web', uploadForm(fields))
    checkReady(created)
    const id = created.body.data._id
    const saved = await Calls.findOne({ ...scope, _id: id }).lean()
    assert.ok(saved && saved.normalizedPhone === fields.phone)
    const repeated = await upload('new', uploadForm(fields))
    checkReady(repeated)
    assert.ok(repeated.body.data._id === id)
    assert.equal('tenantId' in repeated.body.data, false)
    assert.equal('recordingStorageKey' in repeated.body.data, false)
    assert.equal('audioUpload' in repeated.body.data, false)
    const changed = await upload('web', uploadForm({ ...fields, phone: '79000000012' }))
    assert.equal(changed.status, 409)
    assert.equal(await Calls.countDocuments(scope), 2)
    assert.deepEqual(counts(), [1, 1])
  })

  await t.test('загрузка в существующий звонок сохраняет его поля и не заменяет готовый анализ', async () => {
    const [beforeSpeech, beforeAi] = counts()
    const fields = { operationId: randomUUID(), callId: own._id }
    const result = await upload('new', uploadForm(fields))
    checkReady(result)
    assert.ok(result.body.data._id === String(own._id))
    assert.equal(result.body.data.direction, 'outgoing')
    checkReady(await upload('new', uploadForm(fields)))
    const conflict = await upload('web', uploadForm({ callId: own._id }))
    assert.equal(conflict.status, 409)
    const saved = await Calls.findOne({ ...scope, _id: own._id }).lean()
    assert.ok(saved.transcript === transcript && saved.aiSummary === summary)
    assert.equal(await Calls.countDocuments(scope), 2)
    assert.deepEqual(counts(), [beforeSpeech + 1, beforeAi + 1])
  })

  await t.test('в готовый звонок можно загрузить запись, только если в нём ещё нет результатов', async () => {
    const [beforeSpeech, beforeAi] = counts()
    const empty = await Calls.create({ ...scope, status: 'ready' })
    const result = await upload('web', uploadForm({ callId: empty._id }))
    checkReady(result)
    assert.ok(result.body.data._id === String(empty._id))
    const analyzed = await Calls.create({ ...scope, status: 'ready', aiSummary: summary })
    assert.equal((await upload('new', uploadForm({ callId: analyzed._id }))).status, 409)
    assert.deepEqual(counts(), [beforeSpeech + 1, beforeAi + 1])
  })

  await t.test('звонок с заявкой, расшифровкой или незавершённой обработкой защищён от перезаписи', async () => {
    const before = counts()
    for (const fields of [
      { status: 'new', linkedEventId: f.event._id },
      { status: 'failed', transcript },
      { status: 'failed', aiExtractedFields: { budget: 1200 } },
      { status: 'processing' },
      { status: 'ignored' },
    ]) {
      const call = await Calls.create({ ...scope, ...fields })
      assert.equal((await upload('new', uploadForm({ callId: call._id }))).status, 409)
    }
    assert.deepEqual(counts(), before)
  })

  await t.test('ошибку распознавания можно исправить, при ошибке анализа текст остаётся в звонке', async () => {
    const [beforeSpeech, beforeAi] = counts()
    failure = 'transcription'
    const failed = await upload('new', uploadForm())
    assert.equal(failed.status, 502)
    assert.equal(failed.body.success, false)
    assert.equal(failed.body.data.status, 'failed')
    assert.equal(failed.body.data.transcript, '')
    assert.deepEqual(counts(), [beforeSpeech + 1, beforeAi])
    failure = 'analysis'
    const callId = failed.body.data._id
    const fields = { operationId: randomUUID(), callId }
    const retry = await upload('new', uploadForm(fields))
    assert.equal(retry.status, 502)
    assert.equal(retry.body.success, false)
    assert.ok(retry.body.data._id === callId)
    assert.ok(retry.body.data.transcript === transcript)
    assert.equal(retry.body.data.status, 'failed')
    const saved = await Calls.findOne({ ...scope, _id: callId }).lean()
    assert.ok(saved.transcript === transcript)
    assert.equal(saved.status, 'failed')
    assert.equal((await upload('new', uploadForm(fields))).status, 502)
    assert.equal((await upload('web', uploadForm({ callId }))).status, 409)
    assert.deepEqual(counts(), [beforeSpeech + 2, beforeAi + 1])
    failure = null
    const detail = await f.request('new', '/mobile/v1/calls/' + callId)
    assert.equal(detail.body.canUploadAudio, false)
    checkReady(await f.request('web', '/calls/' + callId + '/analyze', 'POST', {}))
    assert.deepEqual(counts(), [beforeSpeech + 2, beforeAi + 2])
  })

  await t.test('два одновременных запроса к одному звонку запускают обработку один раз', async () => {
    const before = counts()
    const call = await Calls.create({ ...scope, status: 'new' })
    const results = await Promise.all(['new', 'web'].map((actor) =>
      upload(actor, uploadForm({ callId: call._id }))
    ))
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
    assert.deepEqual(counts(), before.map(n => n + 1))
  })
  await t.test('позднее событие Novofon сохраняет разбор из файла и не получает текст', async () => {
    const secret = randomUUID()
    await f.model('SiteSettings').updateOne(scope, { $set: {
      'custom.novofonEnabled': true,
      'custom.novofonWebhookSecret': secret,
    } }, { upsert: true })
    const body = { tenantId: String(f.user._id), call_id: randomUUID(), direction: 'incoming' }
    const notify = (extra) => f.request('web', '/telephony/novofon/webhook', 'POST',
      { ...body, ...extra }, { 'X-Novofon-Secret': secret })
    const first = await notify({})
    assert.equal(first.status, 200)
    const callId = first.body.data._id
    checkReady(await upload('web', uploadForm({ callId })))
    const before = counts()
    const late = await notify({ duration: '45', recording_url: 'https://example.test/recording.wav' })
    assert.equal(late.status, 200)
    assert.deepEqual(late.body.data, { _id: callId })
    const saved = await Calls.findOne({ ...scope, _id: callId }).lean()
    assert.equal(saved.durationSec, 45)
    assert.equal(saved.status, 'ready')
    assert.ok(saved.transcript === transcript && saved.aiSummary === summary)
    assert.deepEqual(counts(), before)
  })
  assert.equal(f.cloudCalls.length, 0)
  assert.equal(f.telegramCalls.length, 0)
})
