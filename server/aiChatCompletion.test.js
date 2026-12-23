import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getAiAnalysisProviderConfig,
  requestAiChatCompletion,
} from './aiChatCompletion.js'

test('DeepSeek использует пользовательский ключ и актуальную модель по умолчанию', () => {
  const config = getAiAnalysisProviderConfig({
    aiAnalysisProvider: 'deepseek',
    deepseekKey: 'tenant-deepseek-key',
  })

  assert.equal(config.name, 'deepseek')
  assert.equal(config.apiKey, 'tenant-deepseek-key')
  assert.equal(config.model, 'deepseek-v4-flash')
  assert.equal(config.apiUrl, 'https://api.deepseek.com/chat/completions')
})

test('личный AITunnel не использует общий серверный ключ', () => {
  const originalKey = process.env.AITUNNEL_KEY
  process.env.AITUNNEL_KEY = 'shared-platform-key'
  try {
    const personal = getAiAnalysisProviderConfig({
      aiAnalysisProvider: 'aitunnel',
    })
    const platform = getAiAnalysisProviderConfig({
      aiAnalysisProvider: 'artistcrm',
    })

    assert.equal(personal.apiKey, '')
    assert.equal(platform.apiKey, 'shared-platform-key')
  } finally {
    if (originalKey === undefined) delete process.env.AITUNNEL_KEY
    else process.env.AITUNNEL_KEY = originalKey
  }
})

test('выключенная пользовательская интеграция не вызывает внешний AI', async () => {
  const originalFetch = global.fetch
  let fetchCalled = false
  global.fetch = async () => {
    fetchCalled = true
    throw new Error('fetch не должен вызываться')
  }

  try {
    const result = await requestAiChatCompletion({
      settings: {
        aiIntegrationEnabled: false,
        aiAnalysisProvider: 'deepseek',
        deepseekKey: 'tenant-deepseek-key',
      },
      messages: [{ role: 'user', content: 'Тест' }],
    })
    assert.equal(result, null)
    assert.equal(fetchCalled, false)
  } finally {
    global.fetch = originalFetch
  }
})

test('DeepSeek V4 получает JSON-режим с отключённым thinking', async () => {
  const originalFetch = global.fetch
  let requestBody = null
  global.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body)
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  }

  try {
    const result = await requestAiChatCompletion({
      settings: {
        aiAnalysisProvider: 'deepseek',
        deepseekKey: 'tenant-deepseek-key',
      },
      messages: [{ role: 'user', content: 'Верни JSON' }],
    })
    assert.equal(result.provider, 'deepseek')
    assert.deepEqual(requestBody.response_format, { type: 'json_object' })
    assert.deepEqual(requestBody.thinking, { type: 'disabled' })
  } finally {
    global.fetch = originalFetch
  }
})

const cloudSettings = { aiAnalysisProvider: 'aitunnel', aitunnelKey: 'fixture-cloud-key' }
const completionResponse = message => Response.json({ choices: [{ message }] })

test('Отправляются только разрешённые поля текста и изображения, ключ остаётся в заголовке', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => completionResponse({ content: '  Заметка на русском.  ' }))
  const url = 'data:image/jpeg;base64,test'
  const answer = await requestAiChatCompletion({
    settings: cloudSettings, jsonResponse: false, requireVision: true,
    messages: [
      { role: 'system', content: 'Перепиши заметку', name: cloudSettings.aitunnelKey },
      { role: 'user', content: [
        { type: 'text', text: 'Уточни, кто внёс задаток.', metadata: { key: cloudSettings.aitunnelKey } },
        { type: 'image_url', image_url: { url, detail: 'high', token: cloudSettings.aitunnelKey }, extra: true },
      ], tool_calls: [], extra: true },
    ],
  })
  assert.equal(answer.content, 'Заметка на русском.')
  assert.equal(fetchMock.mock.callCount(), 1)
  const [, request] = fetchMock.mock.calls[0].arguments
  assert.equal(request.redirect, 'error')
  assert.equal(request.headers.Authorization, `Bearer ${cloudSettings.aitunnelKey}`)
  assert.ok(!request.body.includes(cloudSettings.aitunnelKey))
  assert.deepEqual(JSON.parse(request.body).messages, [
    { role: 'system', content: 'Перепиши заметку' },
    { role: 'user', content: [{ type: 'text', text: 'Уточни, кто внёс задаток.' }, { type: 'image_url', image_url: { url, detail: 'high' } }] },
  ])
})

test('Неизвестные роли и форматы сообщений отклоняются до отправки', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => completionResponse({ content: '{}' }))
  for (const messages of [
    { role: 'user', content: 'Текст' },
    [{ role: 'tool', content: 'Текст' }],
    [{ role: 'user', content: { text: 'Текст' } }],
    [{ role: 'user', content: [{ type: 'audio', text: 'Текст' }] }],
    [{ role: 'user', content: [{ type: 'text', text: {} }] }],
    [{ role: 'user', content: [{ type: 'image_url', image_url: { url: {} } }] }],
    [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://image.example/note.jpg' } }] }],
    [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,test', detail: {} } }] }],
  ]) {
    await assert.rejects(requestAiChatCompletion({ settings: cloudSettings, messages }), { code: 'AI_PROVIDER_INVALID_MESSAGES' })
  }
  assert.equal(fetchMock.mock.callCount(), 0)
})

test('Облачный ответ должен содержать непустой текст без вызова инструментов', async t => {
  const responses = [
    completionResponse({ content: {} }),
    completionResponse({ content: [{ type: 'text', text: '{}' }] }),
    completionResponse({ content: '  ' }),
    completionResponse({ content: '{}', tool_calls: [{ type: 'function', function: { name: 'fixture' } }] }),
    completionResponse({ content: '{}', function_call: { name: 'fixture' } }),
    Response.json({ choices: [{ message: { content: '{}' }, finish_reason: 'tool_calls' }] }),
    new Response('Не JSON'),
  ]
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => responses.shift())
  const invalidResponses = responses.length
  for (let i = 0; i < invalidResponses; i += 1) {
    await assert.rejects(requestAiChatCompletion({ settings: cloudSettings, messages: [] }), { code: 'AI_PROVIDER_EMPTY_RESPONSE' })
  }
  assert.equal(fetchMock.mock.callCount(), invalidResponses)
})

test('Локальный ответ с инструментом включает облачный резерв, допустимый локальный ответ не включает', async t => {
  const settings = {
    ...cloudSettings, aiAnalysisProvider: 'local', aiAnalysisFallbackProvider: 'aitunnel',
    isDeveloper: true, localAiEnabled: true, localAiBaseUrl: 'http://127.0.0.1:18019/v1',
    localAiModel: 'fixture', localAiKey: 'fixture-local-key',
  }
  const calls = []
  const localResponses = [
    { content: '{}', tool_calls: [{ type: 'function', function: { name: 'fixture' } }] },
    { content: '{"text":"Локальная заметка"}', tool_calls: [] },
  ]
  const localUrl = `${settings.localAiBaseUrl}/chat/completions`
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    calls.push([url, request])
    return completionResponse(url === localUrl ? localResponses.shift() : { content: '{"text":"Облачная заметка"}' })
  })
  const content = 'Уточни дату записи.'
  const request = () => requestAiChatCompletion({ settings, messages: [{ role: 'user', content, extra: settings.localAiKey }] })
  assert.equal((await request()).provider, 'aitunnel')
  const local = await request()
  assert.equal(local.provider, 'local')
  assert.equal(local.content, '{"text":"Локальная заметка"}')
  assert.deepEqual(calls.map(([url]) => url === localUrl), [true, false, true])
  for (const [url, options] of calls) {
    const key = url === localUrl ? settings.localAiKey : settings.aitunnelKey
    assert.equal(options.headers.Authorization, `Bearer ${key}`)
    assert.equal(options.redirect, 'error')
    assert.deepEqual(JSON.parse(options.body).messages, [{ role: 'user', content }])
  }
})

test('Ошибка локальной отметки отправки предоплаченного импорта не маскируется и запроса нет', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => completionResponse({ content: '{}' }))
  const error = Object.assign(new Error('Резерв импорта исчерпан'), { code: 'AI_BUDGET_EXHAUSTED' })
  await assert.rejects(requestAiChatCompletion({
    settings: cloudSettings, messages: [], prepaidImport: true,
    onDispatch: async () => { throw error },
  }), actual => actual === error)
  assert.equal(fetchMock.mock.callCount(), 0)
})
