const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

async function harness(now) {
  const counters = new Map(), calls = []
  let context = { tenantId: 'tenant-a', user: { _id: 'user-a', role: 'user' } }
  let access = { allowAi: true, hasTariff: true }
  const ok = data => Response.json(data)
  const run = name => async args => { calls.push({ name, args }); return { ok: true } }
  const prepare = run('prepare')
  const draft = run('draft')
  const photo = run('photo')
  const voice = run('voice')
  const { load } = await createLoader({
    'next/server': { NextResponse: Response },
    '@server/getRequestContext': async () => context,
    '@server/getUserTariffAccess': async () => access,
    '@server/dbConnect': async () => {},
    '@models/RateLimitCounters': { findOneAndUpdate(query, update, options) {
      assert.deepEqual(options, { upsert: true, returnDocument: 'after' })
      const key = JSON.stringify(query)
      return { lean: async () => {
        const count = (counters.get(key) || 0) + update.$inc.count
        counters.set(key, count)
        return { count }
      } }
    } },
    '@server/aiEdit': {
      prepareAiEdit: prepare, searchAiEditEvents: prepare, applyAiEdit: run('apply'),
      getAiEditPlan: async args => ({ ...await run('status')(args), done: true }),
    },
    '@server/aiActions': { aiActionTarget: () => null, reviseAiPlan: run('revise') },
    '@server/aiBilling': { isAiBalanceError: () => false },
    '@server/aiEventIntent': { resolveAiEventIntent: async args => ({ ...await run('intent')(args), intent: 'create' }) },
    '@server/aiRecordDraft': {},
    '@server/eventAiDraft': { processEventAiDraft: async args => ok(await draft(args)) },
    '@server/aiPhotoDraft': { handleAiPhotoDraft: async req => { await photo(await req.json()); return ok(await draft({ fromPhoto: true })) } },
    '@server/aiSettings': { getTenantAiSettings: async (tenantId, actor) => ({ tenantId, ...actor }) },
    '@server/callTranscription': { transcribeAudioBlob: async (_file, _name, settings) => {
      await voice(settings)
      return { transcript: 'Добавь заявку на завтра' }
    } },
  })
  now()
  const web = name => load(`app/api/events/${name}/route.js`)
  const mobile = name => load(`app/api/mobile/v1/events/${name}/route.js`)
  const send = async (handler, body, ip = '192.0.2.1') => handler.POST(new Request('http://test/events', {
    method: 'POST', headers: { 'x-forwarded-for': ip }, body: body instanceof FormData ? body : JSON.stringify(body),
  }))
  const audio = () => {
    const form = new FormData()
    form.append('audio', new Blob(['синтетическая запись']), 'test.webm')
    return form
  }
  return { web, mobile, send, audio, calls, counters, setContext: value => { context = value }, setAccess: value => { access = value } }
}

const scope = (tenantId, id) => ({ tenantId, user: { _id: id, role: 'user' } })

test('одно окно для текста, голоса, фото и мобильного помощника; вложенный анализ не тратит второй вход', async t => {
  const h = await harness(() => t.mock.timers.enable({ apis: ['Date'], now: 600_000 }))
  const draftBody = { text: 'Подготовь заявку на завтра', tenantId: 'другой', userId: 'другой', role: 'dev' }
  assert.equal((await h.send(h.mobile('voice-transcript'), h.audio())).status, 200)
  assert.equal((await h.send(h.mobile('ai-assistant'), { ...draftBody, inputSource: 'voice' })).status, 200)
  assert.equal((await h.send(h.mobile('ai-photo-draft'), { image: 'синтетическое фото' })).status, 200)
  assert.equal((await h.send(h.mobile('ai-assistant'), { ...draftBody, supportsActionPlan: true, revisePlanId: 'plan' })).status, 200)
  assert.deepEqual(h.calls.map(call => call.name), ['voice', 'intent', 'draft', 'photo', 'draft', 'revise'])
  assert.equal(h.calls[0].args.tenantId, 'tenant-a')
  assert.equal(h.calls[0].args.user._id, 'user-a')
  assert.equal(h.calls[1].args.inputSource, 'voice')
  assert.equal(h.calls[1].args.tenantId, 'tenant-a')
  assert.equal(h.calls[1].args.userId, 'user-a')
  for (let n = 4; n < 24; n++) assert.equal((await h.send(h.mobile('ai-draft'), draftBody)).status, 200)
  assert.equal(h.calls.at(-1).args.tenantId, 'tenant-a')
  assert.equal(h.calls.at(-1).args.userId, 'user-a')
  const count = h.calls.length
  for (const [route, body] of [
    [h.web('ai-draft'), draftBody], [h.web('ai-photo-draft'), { image: 'фото' }],
    [h.web('voice-transcript'), h.audio()], [h.web('ai-edit'), { mode: 'create', text: draftBody.text }],
    [h.mobile('ai-assistant'), { ...draftBody, inputSource: 'voice' }],
    [h.mobile('ai-assistant'), { ...draftBody, supportsActionPlan: true, revisePlanId: 'plan' }],
  ]) {
    const denied = await h.send(route, body, '198.51.100.2')
    assert.equal(denied.status, 429)
    assert.equal(denied.headers.get('retry-after'), '60')
    assert.match((await denied.json()).error, /позже/)
  }
  assert.equal(h.calls.length, count)
  for (const [name, field] of [['ai-photo-draft', 'body'], ['voice-transcript', 'formData']]) {
    const request = Object.defineProperty({ headers: new Headers() }, field, {
      get() { assert.fail('лимит должен проверяться до чтения вложения') },
    })
    assert.equal((await h.web(name).POST(request)).status, 429)
  }
  const edit = h.web('ai-edit')
  assert.equal((await h.send(edit, { mode: 'auto', text: 'Добавь клиента, телефон из буфера' })).status, 200)
  const before = [...h.counters]
  assert.equal((await h.send(edit, { mode: 'apply', planId: 'plan' })).status, 200)
  assert.equal((await h.send(edit, { mode: 'apply', planId: 'plan' })).status, 200)
  assert.equal((await edit.GET(new Request('http://test?planId=plan'))).status, 200)
  assert.deepEqual([...h.counters], before)
  assert.deepEqual(h.calls.slice(count).map(call => call.name), ['apply', 'apply', 'status'])
  t.mock.timers.tick(60_000)
  assert.equal((await h.send(edit, { mode: 'create', text: draftBody.text })).status, 200)
})

test('свой лимит у каждого пользователя и общий лимит кабинета, независимо от адреса и роли из тела', async t => {
  const h = await harness(() => t.mock.timers.enable({ apis: ['Date'], now: 600_000 }))
  const route = h.web('ai-draft')
  const body = { text: 'Заявка на среду', tenantId: 'tenant-b', userId: 'user-b', role: 'admin' }
  for (let user = 0; user < 5; user++) {
    h.setContext(scope('tenant-a', `user-${user}`))
    for (let n = 0; n < 24; n++) assert.equal((await h.send(route, body)).status, 200)
    assert.equal((await h.send(route, body)).status, 429)
  }
  h.setContext(scope('tenant-a', 'ещё один коллега'))
  assert.equal((await h.send(route, body, '203.0.113.1')).status, 429)
  h.setContext(scope('tenant-b', 'user-0'))
  assert.equal((await h.send(route, body)).status, 200)
  assert.equal(h.calls.length, 121)
})

test('потеря тарифа оставляет чтение своего статуса, но не подготовку и применение', async () => {
  const h = await harness(() => {})
  const route = h.web('ai-edit')
  h.setAccess({ allowAi: false, hasTariff: false, user: { _id: 'user-a', tenantId: 'tenant-a' } })
  assert.equal((await route.GET(new Request('http://test?planId=plan&tenantId=foreign&userId=foreign'))).status, 200)
  assert.equal((await route.GET(new Request('http://test?pendingActions=1'))).status, 403)
  assert.deepEqual(h.calls[0].args, { planId: 'plan', tenantId: 'tenant-a', userId: 'user-a' })
  assert.equal((await h.send(route, { mode: 'apply', planId: 'plan', role: 'dev' })).status, 403)
  assert.equal((await h.send(route, { mode: 'auto', text: 'Создай заявку' })).status, 403)
  h.setAccess({ allowAi: true, hasTariff: true, user: { _id: 'user-a', tenantId: 'tenant-b' } })
  assert.equal((await route.GET(new Request('http://test?planId=plan'))).status, 403)
  assert.equal((await h.send(route, { mode: 'apply', planId: 'plan', tenantId: 'tenant-b' })).status, 403)
  assert.deepEqual(h.calls.map(call => call.name), ['status'])
  assert.equal(h.counters.size, 0)
})

test('обычный участник кабинета работает с ИИ, настройки голоса учитывают текущую роль', async () => {
  const h = await harness(() => {})
  h.setContext({ tenantId: 'tenant-a', user: { _id: 'user-a', role: 'dev' } })
  h.setAccess({ allowAi: true, hasTariff: true, user: { _id: 'user-a', tenantId: 'tenant-a', role: 'user' } })
  const audio = h.audio()
  audio.set('role', 'dev')
  audio.set('tenantId', 'tenant-b')
  assert.equal((await h.send(h.web('voice-transcript'), audio)).status, 200)
  assert.equal(h.calls[0].args.user.role, 'user')
  assert.equal(h.calls[0].args.tenantId, 'tenant-a')
  const before = [...h.counters]
  h.setAccess({ allowAi: true, hasTariff: true, user: { _id: 'user-a', tenantId: 'tenant-b' } })
  for (const [name, body] of [['ai-draft', { text: 'Заявка на среду' }], ['ai-photo-draft', { image: 'фото' }], ['voice-transcript', audio]]) {
    assert.equal((await h.send(h.web(name), body)).status, 403)
  }
  assert.equal(h.calls.length, 1)
  assert.deepEqual([...h.counters], before)
})

test('фактический счётчик Mongo ограничивает одновременные входы, но не подтверждение', {
  skip: !process.env.AI_EDIT_TEST_MONGOD, timeout: 60_000,
}, async t => {
  await startTestMongo(t, process.env.AI_EDIT_TEST_MONGOD)
  const context = scope('test-cabinet', 'test-person')
  let drafts = 0, writes = 0
  const { load } = await createLoader({
    'next/server': { NextResponse: Response },
    '@server/dbConnect': async () => {},
    '@server/getRequestContext': async () => context,
    '@server/getUserTariffAccess': async () => ({ allowAi: true, hasTariff: true, user: { ...context.user, tenantId: context.tenantId } }),
    '@server/aiEdit': { applyAiEdit: async () => ({ done: true, writes: ++writes }) },
    '@server/aiBilling': { isAiBalanceError: () => false },
    '@server/aiActions': { aiActionTarget: () => null },
    '@server/aiEventIntent': {},
    '@server/aiRecordDraft': {},
    '@server/eventAiDraft': { processEventAiDraft: async () => Response.json({ drafts: ++drafts }) },
  })
  const Counters = load('models/RateLimitCounters.js').default
  await Counters.init()
  const now = Math.floor(Date.now() / 60_000) * 60_000
  t.mock.timers.enable({ apis: ['Date'], now })
  const { POST: draft } = load('app/api/events/ai-draft/route.js')
  const { POST: edit } = load('app/api/events/ai-edit/route.js')
  const req = body => new Request('http://test', { method: 'POST', body: JSON.stringify(body) })
  const responses = await Promise.all(Array.from({ length: 28 }, () => draft(req({ text: 'Заявка на среду' }))))
  assert.equal(drafts, 24)
  assert.equal(responses.filter(r => r.status === 200).length, 24)
  assert.equal(responses.filter(r => r.status === 429 && r.headers.get('retry-after') === '60').length, 4)
  assert.equal((await edit(req({ mode: 'apply', planId: 'план' }))).status, 200)
  assert.equal(writes, 1)
  const rows = await Counters.find().select('scope count -_id').sort({ scope: 1 }).lean()
  assert.deepEqual(rows, [{ scope: 'ai_assistant_tenant', count: 24 }, { scope: 'ai_assistant_user', count: 28 }])
})
