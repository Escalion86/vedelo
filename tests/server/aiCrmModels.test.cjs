const assert = require('node:assert/strict')
const test = require('node:test')
const { createLoader } = require('./loadWithAliases.cjs')

const tenantId = 'a'.repeat(24)
const callId = 'b'.repeat(24)
const transcript = 'Бюджет двадцать тысяч рублей. Задаток четыре тысячи.'
const summary = { summary: 'Согласована стоимость', budget: 20000, waitDeposit: true, depositExpectedAmount: 4000 }
const providerErrorText = 'МЕТКА_СЫРОГО_ОТВЕТА_ПРОВАЙДЕРА'

async function setup(t) {
  const env = {
    AITUNNEL_KEY: 'synthetic-key', AITUNNEL_CRM_ANALYSIS_MODEL: '',
    AITUNNEL_CALL_TRANSCRIPTION_MODEL: '', AITUNNEL_TRANSCRIPTION_MODEL: 'whisper-1',
    AITUNNEL_CALL_ANALYSIS_MODEL: 'gpt-4o-mini', AI_ANALYSIS_API_URL: '',
    ARTISTCRM_API_URL: '', AI_TRANSCRIPTION_API_URL: '',
  }
  for (const [key, value] of Object.entries(env)) {
    const saved = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (saved === undefined) delete process.env[key]
      else process.env[key] = saved
    })
  }
  const state = {
    call: { _id: callId, tenantId, status: 'processing' },
    actor: { tenantId, user: { _id: tenantId, role: 'user' }, ok: true },
    requests: [], bills: [], settled: [], failed: [], answer: summary,
  }
  const billing = {
    reservePlatformAiUsage: async input => {
      assert.equal(input.tenantId, tenantId)
      assert.equal(input.userId, tenantId)
      state.bills.push(input)
      return input
    },
    settlePlatformAiUsage: async (reservation, usage) => { state.settled.push([reservation.model, usage.cost_rub]) },
    markPlatformAiDispatched: async (reservation) => assert.ok(state.bills.includes(reservation)),
    failPlatformAiUsage: async (reservation, code) => { state.failed.push([reservation.model, code]) },
    isAiBalanceError: () => false,
  }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer synthetic-key')
    if (url === 'https://api.aitunnel.ru/v1/audio/transcriptions') {
      state.requests.push(options.body)
      return Response.json({ text: transcript, usage: { seconds: 7, cost_rub: 0.1 } })
    }
    assert.equal(url, 'https://api.aitunnel.ru/v1/chat/completions')
    state.requests.push(JSON.parse(options.body))
    if (state.unavailable) return Response.json({ error: providerErrorText }, { status: 503 })
    return Response.json({
      choices: [{ message: { content: JSON.stringify(state.answer) } }], usage: { cost_rub: 0.2 },
    })
  })
  const query = value => ({ select() { return this }, lean: async () => structuredClone(value) })
  const { load } = await createLoader({
    'next/server': { NextResponse: Response },
    '@server/aiBilling': billing, './aiBilling.js': billing,
    '@server/dbConnect': async () => {},
    '@server/telephonyAccess': { requireAiTariffAccess: async () => state.actor },
    '@models/Clients': {}, '@models/Events': {},
    '@models/Services': { find: () => query([]) },
    '@models/Users': { findById: () => query(state.actor.user) },
    '@models/SiteSettings': { findOne: () => query({ custom: { aiAnalysisProvider: 'artistcrm' } }) },
    '@models/Calls': {
      findOne: scope => query(scope.tenantId === tenantId && scope._id === callId ? state.call : null),
      findOneAndUpdate(scope, patch) {
        assert.equal(scope._id, callId)
        assert.equal(scope.tenantId, tenantId)
        Object.assign(state.call, patch)
        return query(state.call)
      },
    },
  })
  state.load = load
  state.upload = () => load('server/calls.js').processClaimedCallRecording({
    tenantId, call: state.call, actor: { user: state.actor.user },
    upload: { name: 'recording.wav', audio: new Blob(['synthetic'], { type: 'audio/wav' }), operationId: 'upload' },
  })
  state.reanalyze = () => load('app/api/calls/[id]/analyze/route.js').POST(
    new Request('http://test/api/calls/' + callId + '/analyze', { method: 'POST' }),
    { params: Promise.resolve({ id: callId }) })
  return state
}

test('запись звонка проходит через две модели, фактические модели попадают в карточку и расходы', async t => {
  const h = await setup(t)
  const call = await h.upload()
  assert.equal(call.status, 'ready')
  assert.equal(call.transcript, transcript)
  assert.equal(call.transcriptionModel, 'gpt-transcribe')
  assert.equal(call.analysisModel, 'gpt-5.4-mini')
  assert.equal(call.aiExtractedFields.budget, 20000)
  assert.equal(call.aiExtractedFields.depositExpectedAmount, 4000)
  assert.deepEqual(h.bills.map(b => [b.feature, b.model, b.groupId]), [
    ['call_transcription', 'gpt-transcribe', 'call:' + callId],
    ['call_analysis', 'gpt-5.4-mini', 'call:' + callId],
  ])
  assert.deepEqual(h.settled, [['gpt-transcribe', 0.1], ['gpt-5.4-mini', 0.2]])
  const [audio, analysis] = h.requests
  assert.equal(audio.get('model'), call.transcriptionModel)
  assert.equal(analysis.model, call.analysisModel)
  assert.ok(analysis.messages.at(-1).content.includes(transcript))
  assert.equal(analysis.reasoning_effort, 'none')
  assert.equal(analysis.max_completion_tokens, 2000)
  assert.equal('max_tokens' in analysis, false)
  assert.equal('temperature' in analysis, false)
  assert.deepEqual(analysis.response_format, { type: 'json_object' })
})

test('при ошибке анализа текст сохранён, повтор не распознаёт аудио заново и проверяет организацию', async t => {
  const h = await setup(t)
  h.unavailable = true
  await assert.rejects(h.upload(), {
    code: 'AI_PROVIDER_HTTP_FAILED',
    message: 'AI_PROVIDER_HTTP_FAILED',
    providerStatus: 503,
  })
  assert.equal(h.call.transcript, transcript)
  assert.equal(h.call.status, 'failed')
  assert.match(h.call.processingError, /Текст сохранён/)
  assert.ok(!h.call.processingError.includes(providerErrorText))
  assert.deepEqual(h.failed, [['gpt-5.4-mini', 'AI_PROVIDER_HTTP_503']])
  h.actor.tenantId = 'c'.repeat(24)
  assert.equal((await h.reanalyze()).status, 404)
  assert.equal(h.requests.length, 2)
  h.actor.tenantId = tenantId
  h.unavailable = false
  assert.equal((await h.reanalyze()).status, 200)
  assert.equal(h.call.status, 'ready')
  assert.equal(h.requests.length, 3)
  assert.equal(h.requests[2].model, 'gpt-5.4-mini')
  assert.deepEqual(h.settled, [['gpt-transcribe', 0.1], ['gpt-5.4-mini', 0.2]])
})

test('GPT-5.4 mini выбирается по назначению, личные ключи и другие сценарии сохраняют свою модель', async t => {
  const h = await setup(t)
  h.answer = { intent: 'edit', needsClipboardPhone: false }
  const { resolveAiEventIntent } = h.load('server/aiEventIntent.js')
  const result = await resolveAiEventIntent({ tenantId, userId: tenantId, text: 'Перенеси заказ Анны' })
  assert.equal(result.intent, 'edit')
  assert.equal(h.requests[0].model, 'gpt-5.4-mini')
  assert.equal(h.requests[0].max_completion_tokens, 400)
  assert.equal(h.bills[0].feature, 'event_draft')
  const { getAiAnalysisProviderConfig, requestAiChatCompletion } = h.load('server/aiChatCompletion.js')
  const platform = { tenantId, userId: tenantId, aiAnalysisProvider: 'artistcrm', aiAnalysisModel: 'gpt-4o-mini' }
  for (const feature of ['call_analysis', 'event_photo_ocr', 'event_draft', 'calendar_import']) {
    await requestAiChatCompletion({ settings: platform, messages: [], feature, requireVision: feature === 'event_photo_ocr' })
    assert.equal(h.requests.at(-1).model, 'gpt-4o-mini')
    assert.equal(h.requests.at(-1).max_tokens, 2000)
  }
  process.env.AITUNNEL_CRM_ANALYSIS_MODEL = 'custom-crm'
  for (const purpose of ['command', 'recorded_call']) {
    assert.equal(getAiAnalysisProviderConfig(platform, { purpose }).model, 'custom-crm')
    for (const aiAnalysisProvider of ['aitunnel', 'deepseek', 'openai']) {
      const own = { aiAnalysisProvider, aiAnalysisModel: 'personal-choice' }
      assert.equal(getAiAnalysisProviderConfig(own, { purpose }).model, 'personal-choice')
    }
  }
})
