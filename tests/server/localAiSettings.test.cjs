const assert = require('node:assert/strict')
const test = require('node:test')
const { createLoader } = require('./loadWithAliases.cjs')

const ownerId = 'a'.repeat(24)
const memberId = 'b'.repeat(24)
const baseUrl = 'http://127.0.0.1:18010/v1'
const secret = 'test-only-local-key'
const ownerUser = { _id: ownerId, role: 'dev' }
const requester = { user: ownerUser, tenantId: ownerId }
const savedCustom = {
  aiAnalysisProvider: 'deepseek',
  aiAnalysisModel: 'deepseek-chat',
  aiTranscriptionProvider: 'aitunnel',
  aiTranscriptionModel: 'whisper-1',
  aitunnelKey: 'cloud-key',
  eventTypes: ['Съёмка'],
}

const request = (path, method, body) => new Request(`http://vedelo.test/api/${path}`, {
  method,
  ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
})

async function fixture({ context = requester, owner = ownerUser, initial = savedCustom, allowAi = true } = {}) {
  const doc = { _id: 'c'.repeat(24), tenantId: ownerId, syncVersion: 1, updatedAt: new Date(0), custom: { ...initial } }
  const platform = { aiBilling: { markupCoefficient: 1.5 } }
  const writes = []
  const reads = []
  const reservations = [], settlements = []
  const query = (value) => ({
    select: () => query(value),
    lean: async () => value && structuredClone(value),
    then: (resolve, reject) => Promise.resolve(value && structuredClone(value)).then(resolve, reject),
  })
  const { load } = await createLoader({
    '@models/SiteSettings': {
      findOne({ tenantId }) {
        reads.push(tenantId)
        assert.ok(tenantId === ownerId || tenantId === null)
        return query(tenantId ? doc : platform)
      },
      findOneAndUpdate(filter, update) {
        writes.push({ filter, update })
        assert.ok(filter.tenantId === ownerId || filter.tenantId === null)
        for (const [key, value] of Object.entries(update.$set)) {
          if (key.startsWith('custom.')) doc.custom[key.slice(7)] = value
          else if (key === 'aiBilling.markupCoefficient') platform.aiBilling.markupCoefficient = value
          else if (filter.tenantId) doc[key] = value
        }
        return query(filter.tenantId ? doc : platform)
      },
    },
    '@models/Users': {
      findById(id) {
        assert.equal(id, ownerId)
        return query(owner)
      },
    },
    '@server/aiBilling': {
      DEFAULT_AI_MARKUP_COEFFICIENT: 1.5,
      failPlatformAiUsage: async () => {},
      isAiBalanceError: () => false,
      markPlatformAiDispatched: async (reservation) => assert.equal(reservation.id, 'test-reservation'),
      normalizeAiMarkupCoefficient: (value) => Number(value ?? 1.5),
      reservePlatformAiUsage: async input => {
        reservations.push(input)
        return { id: 'test-reservation' }
      },
      settlePlatformAiUsage: async (reservation, usage) => { settlements.push({ reservation, usage }) },
    },
    '@server/dbConnect': async () => {},
    '@server/getRequestContext': async () => context,
    '@server/rateLimit': { checkRateLimit: async () => ({ ok: true }) },
    '@server/getTenantContext': async () => context,
    '@server/getUserTariffAccess': async (tenantId) => {
      assert.equal(tenantId, ownerId)
      return { allowAi }
    },
    '@server/telegramBusiness': { sanitizeTelegramSiteSettings: (settings) => settings },
    '@server/tenantTerminology': { clearTenantWorkItemTerminologyCache: () => {} },
  })
  const settings = load('app/api/ai/settings/route.js')
  const site = load('app/api/site/route.js')
  return {
    doc, reads, writes, settings, load, reservations, settlements,
    patch: (body) => settings.PATCH(request('ai/settings', 'PATCH', body)),
    probe: (body) => load('app/api/ai/local-test/route.js').POST(request('ai/local-test', 'POST', body)),
    siteGet: () => site.GET(),
    sitePost: (custom) => site.POST(request('site', 'POST', { custom })),
  }
}

test('PATCH и local-test закрыты для обычного аккаунта, impersonation, архива и сменённой роли владельца', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw Error('Нежелательный сетевой запрос') })
  for (const options of [
    { context: { ...requester, user: { ...ownerUser, role: 'user' } } },
    { context: { ...requester, user: { _id: memberId, role: 'dev' } } },
    { context: { ...requester, user: { ...ownerUser, impersonation: { active: true } } } },
    { context: { ...requester, user: { ...ownerUser, archive: true } } },
    { owner: { ...ownerUser, archive: true } },
    { owner: { ...ownerUser, role: 'user' } },
  ]) {
    const { patch, probe, writes, reads } = await fixture(options)
    const response = await patch({ aiAnalysisProvider: 'local', localAiEnabled: true })
    assert.equal(response.status, 403)
    assert.match((await response.json()).error, /владельцу с ролью разработчика/)
    assert.equal((await patch({ aiTranscriptionProvider: 'fu02', localAiEnabled: true })).status, 403)
    assert.equal((await probe({ localAiBaseUrl: baseUrl })).status, 403)
    assert.deepEqual(writes, [])
    assert.deepEqual(reads, [])
  }
  assert.equal(fetchMock.mock.callCount(), 0)
})

test('PATCH владельца сохраняет локальный выбор и адреса отдельно от облачных провайдеров', async () => {
  const { patch, doc, writes, load, settings } = await fixture()
  const response = await patch({
    aiAnalysisProvider: 'local',
    aiTranscriptionProvider: 'local',
    localAiEnabled: true,
    localAiBaseUrl: `${baseUrl}/`,
    localAiTranscriptionUrl: 'http://127.0.0.1:18011',
    localAiVoiceCardUrl: 'http://127.0.0.1:18012',
    localAiModel: 'Qwen',
    localAiKey: secret,
    localAiTimeoutMs: 25000,
  })
  assert.equal(response.status, 200)
  const { data } = await response.json()
  assert.equal(data.localAiEnabled, true)
  assert.equal(data.localAiBaseUrl, baseUrl)
  assert.equal(data.localAiTimeoutMs, 25000)
  assert.equal(data.aiAnalysisProvider, 'local')
  assert.equal(data.aiAnalysisFallbackProvider, 'deepseek')
  assert.equal(data.aiAnalysisModel, 'deepseek-chat')
  assert.equal(data.aiTranscriptionProvider, 'local')
  assert.equal(data.aiTranscriptionFallbackProvider, 'aitunnel')
  assert.equal(data.localAiKey, undefined)
  assert.equal(doc.custom.localAiKey, secret)
  assert.equal(doc.custom.aiAnalysisProvider, 'deepseek')
  assert.equal(doc.custom.aiTranscriptionProvider, 'aitunnel')
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0].filter, { tenantId: ownerId })
  const { getTenantAiSettings } = load('server/aiSettings.js')
  const dev = await getTenantAiSettings(ownerId, { userId: ownerId })
  const member = await getTenantAiSettings(ownerId, { user: { _id: memberId, role: 'user' } })
  assert.equal(dev.localAiKey, secret)
  assert.equal(member.aiAnalysisProvider, 'deepseek')
  assert.equal(member.aiTranscriptionProvider, 'aitunnel')
  assert.equal(Object.keys(member).some((key) => key.startsWith('localAi')), false)
  const readResponse = await settings.GET(request('ai/settings', 'GET'))
  assert.equal(readResponse.headers.get('Cache-Control'), 'no-store')
  const read = await readResponse.json()
  assert.equal(read.data.localAiBaseUrl, baseUrl)
  assert.equal(read.data.localAiKey, undefined)
})

test('Fu02 processes voice input only on the developer node and platform selection restores AITunnel', async (t) => {
  const initial = { ...savedCustom, localAiAnalysisSelected: true, localAiTranscriptionSelected: true }
  const { patch, doc, load, settings } = await fixture({ initial })
  const localEndpoint = 'http://127.0.0.1:18011/v1/audio/transcriptions'
  const cloudEndpoint = 'https://api.aitunnel.ru/v1/audio/transcriptions'
  const env = {
    AITUNNEL_KEY: 'test-platform-key',
    AITUNNEL_TRANSCRIPTION_MODEL: 'whisper-1',
    AITUNNEL_VOICE_TRANSCRIPTION_MODEL: '',
    AI_TRANSCRIPTION_API_URL: cloudEndpoint,
    LOCAL_AI_TRANSCRIPTION_MODEL: 'gigaam',
    VEDELO_SILERO_DEV_OWNER: ownerId,
  }
  const savedEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
  Object.assign(process.env, env)
  t.after(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  let localAvailable = true
  const destinations = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    destinations.push(url)
    if (url === localEndpoint) {
      assert.equal(options.redirect, 'error')
      assert.equal(options.body.get('language'), 'ru')
      assert.equal(options.body.get('model'), 'gigaam')
      if (!localAvailable) return Response.json({}, { status: 503 })
    } else {
      assert.equal(url, cloudEndpoint)
      assert.equal(options.headers.Authorization, 'Bearer test-platform-key')
    }
    return Response.json({ text: 'Свадьба в субботу' })
  })

  assert.equal((await patch({ localAiSileroVoice: 'bad' })).status, 400)
  const selected = await patch({
    localAiSileroVoice: 'eugene',
    aiTranscriptionProvider: 'fu02', localAiEnabled: true, localAiTranscriptionUrl: localEndpoint,
  })
  assert.equal(selected.status, 200)
  assert.equal((await selected.json()).data.aiTranscriptionProvider, 'fu02')
  const { data } = await (await settings.GET(request('ai/settings', 'GET'))).json()
  assert.equal(data.aiTranscriptionProvider, 'fu02')
  assert.equal(data.localAiSileroVoice, 'eugene')
  assert.equal(data.aiAnalysisProvider, 'artistcrm')
  assert.equal(doc.custom.aiAnalysisProvider, 'deepseek')
  assert.equal(doc.custom.localAiTranscriptionSelected, true)

  const { getTenantAiSettings } = load('server/aiSettings.js')
  const member = await getTenantAiSettings(ownerId, { user: { _id: memberId, role: 'dev' } })
  assert.equal(member.localAiFu02Selected, undefined)
  assert.equal(member.aiTranscriptionProvider, 'aitunnel')
  assert.equal(member.aiAnalysisProvider, 'deepseek')

  const audio = new Blob(['synthetic audio'], { type: 'audio/webm' })
  const submit = (path) => {
    const form = new FormData()
    form.set('audio', audio, 'voice.webm')
    return load(`app/api/${path}/route.js`).POST(new Request(`http://vedelo.test/api/${path}`, {
      method: 'POST', body: form,
    }))
  }
  const web = await submit('events/voice-transcript')
  const mobile = await submit('mobile/v1/events/voice-transcript')
  for (const response of [web, mobile]) {
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      success: true, transcript: 'Свадьба в субботу', provider: 'fu02', model: 'gigaam',
    })
  }

  const { transcribeAudioBlob } = load('server/callTranscription.js')
  const call = await transcribeAudioBlob(audio, 'call.webm', await getTenantAiSettings(ownerId, { user: ownerUser }), {
    feature: 'call_transcription', includeProvider: true,
  })
  assert.equal(call.provider, 'local')

  localAvailable = false
  const unavailable = await submit('events/voice-transcript')
  assert.equal(unavailable.status, 503)
  assert.match((await unavailable.json()).error, /Fu02 сейчас недоступно/)
  assert.deepEqual(destinations, Array(4).fill(localEndpoint))

  const switched = await patch({ aiAnalysisProvider: 'artistcrm', aiTranscriptionProvider: 'artistcrm' })
  assert.equal(switched.status, 200)
  assert.equal((await switched.json()).data.aiTranscriptionProvider, 'artistcrm')
  assert.equal(doc.custom.localAiFu02Selected, false)
  const cloud = await submit('events/voice-transcript')
  assert.equal(cloud.status, 200)
  assert.deepEqual(await cloud.json(), {
    success: true, transcript: 'Свадьба в субботу', provider: 'artistcrm', model: 'gpt-transcribe',
  })
  assert.deepEqual(destinations, [...Array(4).fill(localEndpoint), cloudEndpoint])
})

test('голосовые команды Web и Android используют модель AITunnel отдельно от звонков', async (t) => {
  const { load, reservations, settlements } = await fixture({ initial: { aiAnalysisProvider: 'artistcrm' } })
  const endpoint = 'https://api.aitunnel.ru/v1/audio/transcriptions'
  const env = {
    AITUNNEL_KEY: 'test-platform-key', AI_TRANSCRIPTION_API_URL: endpoint,
    AITUNNEL_TRANSCRIPTION_MODEL: 'whisper-1', AITUNNEL_VOICE_TRANSCRIPTION_MODEL: '',
    AITUNNEL_CALL_TRANSCRIPTION_MODEL: '',
  }
  for (const [key, value] of Object.entries(env)) {
    const saved = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (saved === undefined) delete process.env[key]
      else process.env[key] = saved
    })
  }
  const text = 'Две транзакции к мероприятию. Доход 20 тысяч, расход 4 тысячи.'
  const audio = new Blob(['synthetic'], { type: 'audio/webm' })
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://example.test/recording.mp3')
      return new Response('synthetic', { headers: { 'Content-Type': 'audio/mpeg' } })
    calls.push({ url, options })
    return Response.json({ text, usage: { cost_rub: 0.1, seconds: 5 } })
  })
  const submit = async path => {
    const form = new FormData()
    form.set('audio', audio, 'voice.webm')
    form.set('model', 'untrusted-model')
    const response = await load('app/api/' + path + '/route.js').POST(
      new Request('http://vedelo.test/api/' + path, { method: 'POST', body: form }))
    assert.equal(response.status, 200)
    return response.json()
  }
  for (const path of ['events/voice-transcript', 'mobile/v1/events/voice-transcript']) {
    assert.deepEqual(await submit(path), { success: true, transcript: text, provider: 'artistcrm', model: 'gpt-transcribe' })
    const { url, options } = calls.at(-1)
    assert.equal(url, endpoint)
    assert.equal(options.headers.Authorization, 'Bearer test-platform-key')
    assert.equal(options.body.get('model'), 'gpt-transcribe')
    assert.deepEqual(options.body.getAll('languages[]'), ['ru'])
    assert.equal(options.body.has('language'), false)
    assert.equal(options.body.get('response_format'), 'json')
    assert.match(options.body.get('prompt'), /рублях/)
    for (const term of ['транзакция', 'доход', 'расход'])
      assert.ok(options.body.getAll('keywords[]').includes(term))
    assert.equal(reservations.at(-1).tenantId, ownerId)
    assert.equal(reservations.at(-1).feature, 'voice_transcription')
    assert.equal(reservations.at(-1).model, 'gpt-transcribe')
    assert.equal(settlements.at(-1).usage.cost_rub, 0.1)
  }
  const settings = await load('server/aiSettings.js').getTenantAiSettings(ownerId, { user: ownerUser })
  const { transcribeAudioBlob, transcribeCallRecording } = load('server/callTranscription.js')
  await transcribeAudioBlob(audio, 'call.webm', settings)
  const recording = calls.at(-1).options.body
  assert.equal(recording.get('model'), 'gpt-transcribe')
  assert.deepEqual(recording.getAll('languages[]'), ['ru'])
  assert.equal(recording.has('language'), false)
  assert.match(recording.get('prompt'), /Телефонный разговор/)
  assert.ok(recording.getAll('keywords[]').includes('задаток'))
  assert.equal(reservations.at(-1).model, 'gpt-transcribe')
  assert.equal(reservations.at(-1).feature, 'call_transcription')
  await transcribeAudioBlob(audio, 'fragment.wav', settings, { live: true, feature: 'call_transcription' })
  assert.equal(calls.at(-1).options.body.get('model'), 'whisper-1')
  assert.equal(calls.at(-1).options.body.has('prompt'), false)
  assert.equal(reservations.at(-1).feature, 'call_transcription')
  process.env.AITUNNEL_VOICE_TRANSCRIPTION_MODEL = 'whisper-1'
  assert.equal((await submit('events/voice-transcript')).model, 'whisper-1')
  assert.equal(calls.at(-1).options.body.get('language'), 'ru')
  assert.equal(calls.at(-1).options.body.has('languages[]'), false)
  const result = await transcribeCallRecording('https://example.test/recording.mp3', settings, {
    feature: 'call_transcription', includeProvider: true, groupId: 'call:test',
  })
  assert.equal(result.model, 'gpt-transcribe')
  assert.equal(calls.at(-1).options.body.get('file').name, 'recording.mp3')
  assert.equal(reservations.at(-1).groupId, 'call:test')
  process.env.AITUNNEL_CALL_TRANSCRIPTION_MODEL = 'custom-stt'
  await transcribeAudioBlob(audio, 'call.webm', settings)
  assert.equal(calls.at(-1).options.body.get('model'), 'custom-stt')
  assert.equal(calls.length, 7)
  assert.equal(reservations.length, calls.length)
  assert.equal(settlements.length, calls.length)
})

test('без организации или доступа к ИИ голос не отправляется провайдеру', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected network') })
  for (const [options, status] of [[{ context: { tenantId: null } }, 401], [{ allowAi: false }, 403]]) {
    const { load, reservations } = await fixture(options)
    const response = await load('app/api/events/voice-transcript/route.js').POST(request('events/voice-transcript', 'POST'))
    assert.equal(response.status, status)
    assert.equal(reservations.length, 0)
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('PATCH отклоняет адреса вне loopback, неподходящий таймаут и чужой tenant', async () => {
  const { patch, writes } = await fixture()
  for (const body of [
    { localAiBaseUrl: 'http://user:password@127.0.0.1:18010/v1' },
    { localAiBaseUrl: 'https://example.test' },
    { localAiTranscriptionUrl: 'ftp://127.0.0.1:18011' },
    { localAiVoiceCardUrl: 'http://127.0.0.1:18012?secret=x' },
    ...[999, 1000.5, 120001, true].map((localAiTimeoutMs) => ({ localAiTimeoutMs })),
    { localAiEnabled: 'true' },
    { tenantId: memberId, localAiBaseUrl: baseUrl },
  ]) {
    assert.equal((await patch(body)).status, 400)
  }
  assert.deepEqual(writes, [])
})

test('PATCH переключает анализ на облако атомарно и учитывает тариф', async () => {
  const initial = { ...savedCustom, localAiAnalysisSelected: true, localAiEnabled: true }
  const change = {
    localAiEnabled: false,
    aiAnalysisProvider: 'aitunnel',
    aiAnalysisModel: 'gpt-4o-mini',
    aiTranscriptionProvider: 'aitunnel',
    aiTranscriptionModel: 'whisper-1',
    aitunnelEnabled: true,
  }
  const allowed = await fixture({ initial })
  const response = await allowed.patch(change)
  assert.equal(response.status, 200)
  const { data } = await response.json()
  assert.equal(data.aiAnalysisProvider, 'aitunnel')
  assert.equal(data.aiAnalysisModel, 'gpt-4o-mini')
  assert.equal(data.localAiEnabled, false)
  assert.equal(allowed.doc.custom.localAiAnalysisSelected, false)
  assert.equal(allowed.writes.length, 1)
  assert.deepEqual(allowed.writes[0].filter, { tenantId: ownerId, updatedAt: new Date(0) })
  const denied = await fixture({ initial, allowAi: false })
  assert.equal((await denied.patch(change)).status, 403)
  assert.deepEqual(denied.writes, [])
})

test('local-test проверяет /models без редиректа и возвращает ошибку недоступного сервиса без 500', async (t) => {
  const { probe } = await fixture({
    initial: { ...savedCustom, localAiBaseUrl: baseUrl, localAiKey: secret },
  })
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw TypeError('fetch failed') })
  const unavailable = await probe()
  assert.equal(unavailable.status, 200)
  assert.deepEqual(await unavailable.json(), { success: false, error: 'fetch failed' })
  assert.equal((await probe({ localAiBaseUrl: 'http://localhost:18010/v1' })).status, 400)

  fetchMock.mock.mockImplementation(async () => Response.json({
    data: [{ id: 'model-1' }, { id: 'model-2' }],
  }))
  const response = await probe({ localAiBaseUrl: `${baseUrl}/chat/completions`, localAiModel: 'model-2' })
  assert.equal(response.status, 200)
  const { success, model, latencyMs } = await response.json()
  assert.equal(success, true)
  assert.equal(model, 'model-2')
  assert.equal(Number.isInteger(latencyMs) && latencyMs >= 0, true)
  assert.equal(fetchMock.mock.callCount(), 2)
  const [url, options] = fetchMock.mock.calls[1].arguments
  assert.equal(url, `${baseUrl}/models`)
  assert.equal(options.redirect, 'error')
  assert.equal(options.method, 'GET')
  assert.ok(options.signal instanceof AbortSignal)
  assert.equal(options.headers.Authorization, `Bearer ${secret}`)
})

test('общие настройки удаляют localAi* из ответа, блокируют прямую запись и сохраняют закрытые поля в БД', async () => {
  const { siteGet, sitePost, doc, writes, load } = await fixture({
    context: { ...requester, user: { _id: memberId, role: 'user' } },
    initial: { ...savedCustom, localAiAnalysisSelected: true, localAiBaseUrl: baseUrl, localAiKey: secret },
  })
  const before = await (await siteGet()).json()
  assert.equal(before.data.custom.aiAnalysisProvider, 'deepseek')
  assert.equal(Object.keys(before.data.custom).some((key) => key.startsWith('localAi')), false)
  for (const custom of [
    { aiAnalysisProvider: 'local' },
    { aiTranscriptionProvider: ' LOCAL ' },
    { aiTranscriptionProvider: ' FU02 ' },
    { localAiFu02Selected: true },
    { 'localAiEnabled.enabled': true },
    { localAiKey: 'changed' },
  ]) {
    assert.equal((await sitePost(custom)).status, 403)
  }
  assert.deepEqual(writes, [])
  const updated = await (await sitePost({ eventTypes: ['Ведущий'] })).json()
  assert.equal(updated.success, true)
  assert.deepEqual(updated.data.custom.eventTypes, ['Ведущий'])
  assert.equal(updated.data.custom.localAiBaseUrl, undefined)
  assert.equal(doc.custom.localAiKey, secret)
  assert.equal(doc.custom.localAiBaseUrl, baseUrl)
  assert.equal(doc.custom.localAiAnalysisSelected, true)
  const { sanitizeMobileSettings } = load('server/mobile/settings.js')
  assert.deepEqual(sanitizeMobileSettings(doc).custom.eventTypes, ['Ведущий'])
  assert.equal(JSON.stringify(sanitizeMobileSettings(doc)).includes('localAi'), false)
  const { sanitizeLocalAiSiteSettings } = load('helpers/siteSettingsCustom.mjs')
  assert.deepEqual(
    sanitizeLocalAiSiteSettings({ custom: new Map(Object.entries(doc.custom)) }).custom,
    { ...savedCustom, eventTypes: ['Ведущий'] }
  )
})

test('обновления Telegram, Avito и VK сохраняют другие настройки и очищают поля прежними значениями', async () => {
  const { load } = await createLoader({
    '@models/SiteSettings': {
      findOneAndUpdate(filter, update) {
        assert.deepEqual(filter, { tenantId: ownerId })
        assert.equal(Object.hasOwn(update.$set, 'custom'), false)
        return { lean: async () => update.$set }
      },
    },
    '@models/Clients': {},
    '@models/Events': {},
    '@models/AvitoConversations': {},
    '@models/AvitoMessages': {},
    '@models/VkConversations': {},
    '@models/VkMessages': {},
    '@models/TelegramConversations': {},
    '@models/TelegramMessages': {},
    '@server/publicLeadService': {},
    '@server/messengerPush': {},
  })
  for (const [file, method, field, value] of [
    ['avito', 'updateAvitoCustom', 'avitoWebhookId', ''],
    ['vkGroup', 'updateVkCustom', 'vkGroupWebhookSecret', ''],
    ['telegramBusiness', 'updateTelegramCustom', 'telegramBusinessRights', null],
  ]) {
    const store = load(`server/${file}.js`)[method]
    const update = await store({ tenantId: ownerId, patch: { [field]: value } })
    assert.deepEqual(update, { tenantId: ownerId, [`custom.${field}`]: value })
  }
})
