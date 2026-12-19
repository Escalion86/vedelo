const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

const owner = { _id: 'owner-a', role: 'user' }
const context = { tenantId: owner._id, user: owner }
const input = {
  script: 'Уточни время и площадку',
  transcript: 'Нужен ведущий в субботу с семи вечера',
  previousTip: 'На какое время планируете начало?',
}

function fragment(bytes = 512) {
  const form = new FormData()
  const wav = Buffer.alloc(bytes)
  wav.write('RIFF')
  wav.write('WAVE', 8)
  form.set('audio', new Blob([wav], { type: 'audio/wav' }), 'private.wav')
  return form
}

async function fixture(options = {}) {
  const ai = []
  const audio = []
  const writes = []
  const query = (value) => ({
    select() {
      return this
    },
    sort() {
      return this
    },
    lean: async () => value,
  })
  const { load } = await createLoader({
    '@server/getRequestContext': async () => options.context ?? context,
    '@server/dbConnect': async () => {},
    '@models/Users': {
      findById(id) {
        assert.equal(id, owner._id)
        return query(options.owner ?? owner)
      },
    },
    '@models/SiteSettings': {
      findOne(filter) {
        assert.deepEqual(filter, { tenantId: owner._id })
        return query({ custom: options.custom })
      },
    },
    '@server/getUserTariffAccess': async (id) => {
      assert.equal(id, owner._id)
      return {
        user: options.owner ?? owner,
        allowCallCoach: true,
        ...options.access,
      }
    },
    '@server/aiBilling': {
      isAiBalanceError: (error) => error?.code === 'AI_BALANCE_INSUFFICIENT',
      getAiBalanceErrorMessage: () => 'Недостаточно средств',
    },
    '@server/aiChatCompletion': {
      async requestAiChatCompletion(args) {
        ai.push(args)
        if (options.error) throw options.error
        return {
          content: options.completion ?? '{"tip":"Где пройдёт праздник?"}',
        }
      },
    },
    '@server/callTranscription': {
      async transcribeAudioBlob(file, name, settings, params) {
        audio.push({ file, name, settings, params })
        if (options.error) throw options.error
        return options.transcript ?? input.transcript
      },
    },
    '@models/Services': {
      find(filter) {
        assert.deepEqual(filter, { tenantId: owner._id })
        return query([])
      },
    },
    '@models/Clients': {
      find(filter) {
        assert.deepEqual(filter, { tenantId: owner._id })
        return query([])
      },
      create: async (data) => writes.push(data),
    },
  })
  const post = async (path, body, header = owner._id) => {
    const request = new Request('http://vedelo.test/api/calls/coach' + path, {
      method: 'POST',
      headers: header ? { 'X-Coach-Owner': header } : {},
      body: body instanceof FormData ? body : JSON.stringify(body),
    })
    const response = await load(
      'app/api/calls/coach' + path + '/route.js'
    ).POST(request)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    return { status: response.status, data: await response.json() }
  }
  return { post, ai, audio, writes }
}

test('Все операции требуют функцию тарифа, свою сессию и включённый ИИ', async () => {
  for (const options of [
    { context: {}, status: 401 },
    { access: { allowCallCoach: false, allowAi: true, allowTelephony: true } },
    { access: { allowCallCoach: 'true' } },
    { access: { user: null } },
    {
      context: { ...context, user: { ...owner, role: 'dev', allowCallCoach: true } },
      owner: { ...owner, role: 'dev' },
      access: { allowCallCoach: undefined },
    },
    { context: { ...context, user: { ...owner, registrationType: 'demo' } } },
    {
      context: {
        ...context,
        user: { ...owner, impersonation: { active: true } },
      },
    },
    { context: { ...context, tenantId: 'owner-b' } },
    { owner: { ...owner, archive: true } },
    { owner: { ...owner, tenantId: 'owner-b' } },
    { owner: { ...owner, registrationType: 'demo' } },
    { header: '' },
    { header: 'owner-b' },
    { custom: { aiIntegrationEnabled: false } },
  ]) {
    const { post, ai, audio, writes } = await fixture(options)
    for (const path of ['', '/transcribe', '/draft', '/live']) {
      const body =
        path === '/transcribe'
          ? fragment()
          : path === '/live'
            ? { action: 'read' }
            : input
      const result = await post(path, body, options.header)
      assert.equal(result.status, options.status ?? 403)
      assert.equal(result.data.success, false)
    }
    assert.deepEqual([ai, audio, writes], [[], [], []])
  }
})

test('Подсказка учитывает только сценарий и контекст разговора, допускает паузу', async () => {
  const { post, ai } = await fixture()
  const response = await post('', {
    ...input,
    tenantId: 'other',
    model: 'foreign',
  })
  assert.deepEqual(response, {
    status: 200,
    data: { success: true, tip: 'Где пройдёт праздник?' },
  })
  assert.equal(ai.length, 1)
  assert.equal(ai[0].feature, 'call_analysis')
  assert.equal(ai[0].timeoutMs, 12000)
  assert.equal(ai[0].settings.tenantId, owner._id)
  assert.equal(ai[0].settings.userId, owner._id)
  assert.deepEqual(JSON.parse(ai[0].messages[1].content), input)
  const quiet = await fixture({ completion: '{"tip":""}' })
  assert.deepEqual((await quiet.post('', input)).data, {
    success: true,
    tip: '',
  })
})

test('Распознавание передаёт один WAV без имени пользователя, учитывает выбор Fu02', async () => {
  for (const localAiFu02Selected of [false, true]) {
    const actor = localAiFu02Selected ? { ...owner, role: 'dev' } : owner
    const { post, audio } = await fixture({
      owner: actor,
      context: { ...context, user: actor },
      custom: { localAiFu02Selected: true },
    })
    const body = fragment()
    body.set('tenantId', 'other')
    const response = await post('/transcribe', body)
    assert.deepEqual(response, {
      status: 200,
      data: { success: true, transcript: input.transcript },
    })
    assert.equal(audio[0].file.size, 512)
    assert.equal(audio[0].name, 'fragment.wav')
    assert.equal(audio[0].settings.tenantId, owner._id)
    assert.equal(audio[0].settings.localAiFu02Selected === true, localAiFu02Selected)
    assert.deepEqual(audio[0].params, {
      feature: localAiFu02Selected
        ? 'voice_transcription'
        : 'call_transcription',
      timeoutMs: 12000,
      live: true,
      allowEmpty: true,
    })
  }
  const quiet = await fixture({ transcript: '' })
  assert.deepEqual((await quiet.post('/transcribe', fragment())).data, {
    success: true,
    transcript: '',
  })
  const malformed = await fixture({ error: new Error('TRANSCRIPTION_EMPTY') })
  assert.equal((await malformed.post('/transcribe', fragment())).status, 502)
})

test('Черновик оставляет создание клиента на подтверждение и игнорирует служебные поля', async () => {
  const { post, writes, ai } = await fixture({
    completion: '{"clientName":"Анна","clientId":"other"}',
  })
  const transcript = 'Звонила Анна, её телефон 79992222222'
  const { status, data } = await post('/draft', {
    transcript,
    tenantId: 'other',
    userId: 'other',
    deferClientCreation: false,
    strict: false,
  })
  assert.equal(status, 200)
  assert.equal(data.intent, 'create')
  assert.equal(data.clientCreated, false)
  assert.equal(data.fields.clientId, undefined)
  assert.equal(String(data.clientDraft.phone), '79992222222')
  assert.deepEqual(writes, [])
  assert.equal(ai[0].feature, 'event_draft')
  assert.equal(ai[0].settings.tenantId, owner._id)
  assert.equal(ai[0].settings.userId, owner._id)
  assert.equal(ai[0].messages[1].content, transcript)
  assert.equal(ai[0].timeoutMs, 45000)
})

test('Некорректный и чрезмерный ввод отклоняется до обращения к провайдеру', async () => {
  const { post, ai, audio } = await fixture()
  for (const [field, length] of [
    ['script', 4000],
    ['transcript', 12000],
    ['previousTip', 400],
  ]) {
    assert.equal((await post('', { ...input, [field]: {} })).status, 400)
    assert.equal(
      (await post('', { ...input, [field]: 'x'.repeat(length + 1) })).status,
      413
    )
  }
  assert.equal((await post('/draft', { transcript: '  ' })).status, 400)
  assert.equal(
    (await post('/draft', { transcript: 'x'.repeat(12001) })).status,
    413
  )
  assert.equal(
    (await post('', { ...input, extra: 'x'.repeat(140000) })).status,
    413
  )
  const invalid = new FormData()
  invalid.set('audio', new Blob(['not wav']), 'not.wav')
  assert.equal((await post('/transcribe', invalid)).status, 400)
  assert.equal((await post('/transcribe', new FormData())).status, 400)
  assert.equal(
    (await post('/transcribe', fragment(1024 * 1024 + 1))).status,
    413
  )
  assert.deepEqual([ai, audio], [[], []])
})

test('Ошибки модели и нехватка средств возвращаются без данных провайдера', async () => {
  const privateMessage = 'private upstream details'
  for (const completion of [
    privateMessage,
    '{}',
    '{"tip":true}',
    JSON.stringify({ tip: 'x'.repeat(401) }),
  ]) {
    const { post } = await fixture({ completion })
    const response = await post('', input)
    assert.equal(response.status, 502)
    assert.ok(!response.data.error.includes(privateMessage))
  }
  for (const [error, status] of [
    [new Error(privateMessage), 502],
    [
      Object.assign(new Error(privateMessage), {
        code: 'AI_BALANCE_INSUFFICIENT',
      }),
      402,
    ],
    [new DOMException(privateMessage, 'TimeoutError'), 504],
  ]) {
    const { post } = await fixture({ error })
    for (const path of ['', '/transcribe']) {
      const response = await post(path, path ? fragment() : input)
      assert.equal(response.status, status)
      assert.ok(!response.data.error.includes(privateMessage))
    }
  }
})
