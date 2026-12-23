const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { loadBindings, transformSync } = require('next/dist/build/swc')

async function adapter(mode = 'ok') {
  await loadBindings()
  const localAi = await import('../../server/localAiProvider.mjs')
  const calls = []
  const reservation = { id: 'reservation' }
  const reserveError = Object.assign(new Error('Недостаточно средств'), { code: 'AI_BALANCE_INSUFFICIENT' })
  const markError = Object.assign(new Error('Операция уже отправлена или закрыта'), { code: 'AI_OPERATION_INTERRUPTED' })
  const billing = {
    reservePlatformAiUsage: async value => { calls.push(['reserve', value]); if (mode === 'balance') throw reserveError; return reservation },
    markPlatformAiDispatched: async value => { assert.equal(value, reservation); calls.push(['mark']); if (mode === 'mark') throw markError },
    failPlatformAiUsage: async (value, code) => { assert.equal(value, reservation); calls.push(['fail', code]) },
    settlePlatformAiUsage: async (value, usage) => { assert.equal(value, reservation); calls.push(['settle', usage]) },
  }
  const { code } = transformSync(fs.readFileSync('server/aiChatCompletion.js', 'utf8'), { filename: 'server/aiChatCompletion.js', jsc: { parser: { syntax: 'ecmascript' }, target: 'es2022' }, module: { type: 'commonjs' } })
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', 'process', 'fetch', code)(
    name => {
      if (name === './localAiProvider.mjs') return localAi
      assert.equal(name, './aiBilling.js')
      return billing
    }, loaded, loaded.exports,
    { env: { AITUNNEL_KEY: 'test-platform-key' } }, async (_url, options) => {
      calls.push(['fetch', options])
      if (mode === 'network') throw new Error('network-private-detail', { cause: new Error('test-platform-key') })
      if (mode === 'http') return Response.json({ error: { message: 'test-platform-key' } }, { status: 500 })
      const content = mode === 'empty' ? '' : mode === 'invalid' ? { text: 'test-platform-key' } : '{"text":"Заметка"}'
      return Response.json({ choices: [{ message: { content } }], usage: { total_tokens: 123 } })
    })
  return { ...loaded.exports, calls, reserveError, markError }
}
for (const mode of ['ok', 'network', 'http', 'empty', 'invalid', 'balance', 'mark']) test(`Учёт платформенного распознавания фото: ${mode}`, async () => {
  const { requestAiChatCompletion, calls, reserveError, markError } = await adapter(mode)
  const messages = [
    { role: 'system', content: 'Распознай заметку.' },
    { role: 'user', content: [{ type: 'text', text: 'Сохрани строки.' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,test', detail: 'high' } }] },
  ]
  const options = { settings: { tenantId: 'tenant-a', userId: 'user-a', aiAnalysisProvider: 'artistcrm' }, requireVision: true, feature: 'event_photo_ocr', messages }

  if (mode === 'ok') assert.equal((await requestAiChatCompletion(options)).content, '{"text":"Заметка"}')
  else if (mode === 'balance' || mode === 'mark') {
    await assert.rejects(requestAiChatCompletion(options), error => error === (mode === 'balance' ? reserveError : markError))
  } else {
    const code = { network: 'AI_PROVIDER_NETWORK_FAILED', http: 'AI_PROVIDER_HTTP_FAILED', empty: 'AI_PROVIDER_EMPTY_RESPONSE', invalid: 'AI_PROVIDER_EMPTY_RESPONSE' }[mode]
    await assert.rejects(requestAiChatCompletion(options), error => {
      assert.equal(error.code, code)
      assert.equal(error.message, code)
      assert.equal(error.cause, undefined)
      assert.equal(error.providerStatus, mode === 'http' ? 500 : undefined)
      return true
    })
  }
  assert.equal(calls[0][0], 'reserve')
  assert.equal(calls[0][1].tenantId, 'tenant-a'); assert.equal(calls[0][1].userId, 'user-a'); assert.equal(calls[0][1].feature, 'event_draft')
  const failCode = { mark: 'AI_PROVIDER_NETWORK_FAILED', network: 'AI_PROVIDER_NETWORK_FAILED', http: 'AI_PROVIDER_HTTP_500', empty: 'AI_PROVIDER_EMPTY_RESPONSE', invalid: 'AI_PROVIDER_EMPTY_RESPONSE' }[mode]
  if (mode === 'balance') assert.deepEqual(calls.map(c => c[0]), ['reserve'])
  else if (mode === 'mark') {
    assert.deepEqual(calls.map(c => c[0]), ['reserve', 'mark', 'fail'])
    assert.deepEqual(calls.at(-1), ['fail', failCode])
  } else {
    assert.deepEqual(calls.map(c => c[0]), ['reserve', 'mark', 'fetch', mode === 'ok' ? 'settle' : 'fail'])
    assert.deepEqual(calls.at(-1), mode === 'ok' ? ['settle', { total_tokens: 123 }] : ['fail', failCode])
    const request = calls[2][1]
    assert.equal(request.redirect, 'error')
    assert.equal(request.headers.Authorization, 'Bearer test-platform-key')
    assert.doesNotMatch(request.body, /test-platform-key/)
    assert.deepEqual(JSON.parse(request.body).messages, messages)
  }
})
for (const settings of [{ aiAnalysisProvider: 'deepseek', deepseekKey: 'key' }, { aiAnalysisProvider: 'artistcrm', aiAnalysisModel: 'unknown-model' }, { aiAnalysisProvider: 'unknown' }]) test(`unsupported vision ${settings.aiAnalysisProvider}/${settings.aiAnalysisModel || ''} without billing/fetch`, async () => {
  const { requestAiChatCompletion, calls } = await adapter()
  await assert.rejects(requestAiChatCompletion({ settings, messages: [], requireVision: true }), e => e.code === 'AI_VISION_UNSUPPORTED')
  assert.equal(calls.length, 0)
})
test('personal AITunnel vision uses personal key and no platform billing', async () => {
  const { requestAiChatCompletion, calls } = await adapter()
  await requestAiChatCompletion({ settings: { aiAnalysisProvider: 'aitunnel', aitunnelKey: 'personal-key' }, messages: [], requireVision: true })
  assert.deepEqual(calls.map(c => c[0]), ['fetch'])
})

test('selecting local keeps OCR and prepaid imports on their existing cloud paths', async () => {
  const { requestAiChatCompletion, calls } = await adapter()
  const settings = {
    tenantId: 'tenant-a', userId: 'user-a',
    aiAnalysisProvider: 'local', aiAnalysisFallbackProvider: 'artistcrm',
    isDeveloper: true, localAiEnabled: true,
    localAiBaseUrl: 'http://127.0.0.1:18010/v1', localAiModel: 'local-model',
  }
  assert.equal((await requestAiChatCompletion({ settings, messages: [], requireVision: true })).provider, 'artistcrm')
  assert.deepEqual(calls.map(c => c[0]), ['reserve', 'mark', 'fetch', 'settle'])
  assert.equal((await requestAiChatCompletion({ settings, messages: [], prepaidImport: true })).provider, 'artistcrm')
  assert.deepEqual(calls.map(c => c[0]), ['reserve', 'mark', 'fetch', 'settle', 'fetch'])
})
