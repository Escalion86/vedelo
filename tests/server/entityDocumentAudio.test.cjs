const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')

const wav = Buffer.from('524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000', 'hex')
const audioMp4 = fs.readFileSync('tests/android-proposals/fixtures.stageH/audio-only.mp4')
const videoMp4 = fs.readFileSync('tests/android-proposals/fixtures.stageH/regular.mp4')
const oggPage = (codec) => Buffer.concat([Buffer.from('OggS'), Buffer.from([0, 2]), Buffer.alloc(20), Buffer.from([1, 19]), Buffer.from(codec), Buffer.alloc(11)])

test('call audio matches its named format and rejects arbitrary files and video', async () => {
  const loader = await createLoader()
  const { matchesEntityAudioFormat } = loader.load('server/entityDocumentAudio.js')
  const fixtures = {
    wav,
    m4a: audioMp4,
    mp3: Buffer.from([0xff, 0xfb, 0x90, 0x44, 0, 0, 0, 0]),
    aac: Buffer.from([0xff, 0xf1, 0x50, 0x80, 1, 0x1f, 0xfc, 0]),
    amr: Buffer.from('#!AMR\n\u0004\u0000'),
    ogg: oggPage('OpusHead'),
    opus: oggPage('OpusHead'),
  }
  for (const [extension, bytes] of Object.entries(fixtures)) {
    assert.equal(matchesEntityAudioFormat(bytes, extension), true, extension)
    assert.equal(matchesEntityAudioFormat(Buffer.from('fake audio'), extension), false, extension)
  }
  assert.equal(matchesEntityAudioFormat(videoMp4, 'm4a'), false)
  assert.equal(matchesEntityAudioFormat(wav, 'mp3'), false)
  assert.equal(matchesEntityAudioFormat(Buffer.from('ID3 only'), 'mp3'), false)
  assert.equal(matchesEntityAudioFormat(oggPage('\u0001vorbis'), 'ogg'), true)
  assert.equal(matchesEntityAudioFormat(oggPage('\u0001vorbis'), 'opus'), false)
})

const binary = process.env.ENTITY_AUDIO_TEST_MONGOD
test('private audio attachment works through real GridFS and existing mobile upload route', { skip: !binary, timeout: 90000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vedelo-entity-audio-'))
  const probe = net.createServer()
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  const mongo = spawn(binary, ['--dbpath', dir, '--bind_ip', '127.0.0.1', '--port', String(port), '--quiet'], { stdio: 'ignore', windowsHide: true })
  const exited = once(mongo, 'exit')
  const originalDomain = process.env.DOMAIN
  process.env.DOMAIN = 'https://vedelo.example'
  const id = () => String(new mongoose.Types.ObjectId())
  const tenantId = id()
  const foreignTenant = id()
  const userId = id()
  const foreignUser = id()
  let allowDocuments = true
  const forbiddenCloud = () => assert.fail('Audio must not reach Escalion Cloud')
  try {
    await mongoose.connect(`mongodb://127.0.0.1:${port}/entity_audio_test`, { serverSelectionTimeoutMS: 30000 })
    const connect = async () => undefined
    const getContext = async (req) => {
      const actor = req.headers.get('x-fixture-actor')
      if (!actor) return { user: null, tenantId: null }
      return { user: { _id: actor === 'owner' ? userId : foreignUser }, tenantId: actor === 'owner' ? tenantId : foreignTenant }
    }
    const loader = await createLoader({
      '@server/getRequestContext': getContext,
      '@server/dbConnect': connect,
      './getAuthSecret.js': () => 'isolated-audio-test-secret',
      '@server/getUserTariffAccess': async (actor) => ({ user: { _id: actor, tenantId: actor === userId ? tenantId : foreignTenant }, allowDocuments }),
      '@server/escalionCloud': { uploadPrivateFileToEscalionCloud: forbiddenCloud, createPrivateFileAccessUrl: forbiddenCloud, deletePrivateFileFromEscalionCloud: forbiddenCloud },
    })
    const Clients = loader.load('models/Clients.js').default
    const Events = loader.load('models/Events.js').default
    const client = await Clients.create({ tenantId, firstName: 'Тестовый клиент' })
    const event = await Events.create({ tenantId, status: 'draft', eventType: 'Тестовая работа' })
    const fileCollection = mongoose.connection.db.collection('entityDocumentAudio.files')
    const contentRoute = loader.load('app/api/entity-document-audio/[id]/route.js')
    const api = (entityType, entityId, segment, method, payload, actor = 'owner') => {
      const handler = loader.load(`app/api/mobile/v1/${entityType}/[id]/files${segment}/route.js`)[method]
      const headers = actor ? { 'x-fixture-actor': actor } : {}
      const body = payload instanceof FormData ? payload : JSON.stringify(payload)
      return handler(new Request(`https://untrusted-request.example/api/mobile/v1/${entityType}/${entityId}/files${segment}`, { method, headers, body }), { params: Promise.resolve({ id: String(entityId) }) })
    }
    const form = (uploadId, bytes = wav, name = 'Запись.wav', mime = 'audio/x-wav') => {
      const data = new FormData()
      data.set('uploadId', uploadId)
      data.set('file', new File([bytes], name, { type: mime }))
      return data
    }
    const content = (url, method = 'GET', range) => contentRoute[method](new Request(url, { method, headers: range ? { range } : undefined }), {
      params: Promise.resolve({ id: new URL(url).pathname.split('/').at(-1) }),
    })
    const sign = (owner, record, documentId, actor) => api(owner, record._id, '/access-url', 'POST', { documentId, disposition: 'inline' }, actor)

    await t.test('auth, tariff and foreign tenant reject before putting any file in GridFS', async () => {
      assert.equal((await api('clients', client._id, '', 'POST', form('guest'), null)).status, 401)
      assert.equal((await api('clients', client._id, '', 'POST', form('foreign'), 'foreign')).status, 404)
      allowDocuments = false
      assert.equal((await api('events', event._id, '', 'POST', form('tariff'))).status, 403)
      allowDocuments = true
      assert.equal((await api('events', event._id, '', 'POST', form('wrong-bytes', videoMp4, 'fake.m4a', 'audio/mp4'))).status, 415)
      assert.equal((await api('events', event._id, '', 'POST', form('wrong-mime', wav, 'fake.wav', 'text/html'))).status, 415)
      assert.equal(await fileCollection.countDocuments(), 0)
    })

    await t.test('parallel replay creates one attachment, URLs are scoped, consumable and revocable', async (subtest) => {
      const responses = await Promise.all(Array.from({ length: 3 }, () => api('clients', client._id, '', 'POST', form('same-call'))))
      assert.ok(responses.every((response) => response.status === 200))
      const payloads = await Promise.all(responses.map((response) => response.json()))
      const key = payloads[0].data.document.file.storageKey
      assert.match(key, /^vedelo\/audio\/[a-f0-9]{24}$/)
      assert.equal(payloads[0].data.document.file.contentType, 'audio/wav')
      assert.equal(new Set(payloads.map(({ data }) => data.document.file.storageKey)).size, 1)
      assert.equal(await fileCollection.countDocuments(), 1)
      assert.equal((await sign('clients', client, 'same-call', 'foreign')).status, 404)
      assert.equal((await api('clients', client._id, '', 'DELETE', { documentId: 'same-call' }, 'foreign')).status, 404)
      const signed = await sign('clients', client, 'same-call')
      assert.equal(signed.status, 200)
      const { data: { url, expiresAt } } = await signed.json()
      assert.equal(new URL(url).origin, 'https://vedelo.example')
      assert.ok(Date.parse(expiresAt) > Date.now())
      const tampered = new URL(url)
      tampered.searchParams.set('token', `x${tampered.searchParams.get('token')}`)
      assert.equal((await content(tampered)).status, 404)
      const clock = subtest.mock.method(Date, 'now', () => Date.parse(expiresAt) + 1000)
      try {
        assert.equal((await content(url)).status, 404)
      } finally {
        clock.mock.restore()
      }
      const whole = await content(url)
      assert.equal(whole.status, 200)
      assert.equal(whole.headers.get('cache-control'), 'private, no-store')
      assert.match(whole.headers.get('content-disposition'), /^inline; filename\*=UTF-8''/)
      assert.deepEqual(Buffer.from(await whole.arrayBuffer()), wav)
      const chunk = await content(url, 'GET', 'bytes=6-12')
      assert.equal(chunk.status, 206)
      assert.equal(chunk.headers.get('content-range'), `bytes 6-12/${wav.length}`)
      assert.deepEqual(Buffer.from(await chunk.arrayBuffer()), wav.subarray(6, 13))
      const tail = await content(url, 'HEAD', 'bytes=-2')
      assert.equal(tail.status, 206)
      assert.equal(tail.headers.get('content-length'), '2')
      assert.equal((await content(url, 'GET', 'bytes=99-')).status, 416)
      allowDocuments = false
      assert.equal((await content(url)).status, 404)
      allowDocuments = true
      assert.equal((await api('clients', client._id, '', 'DELETE', { documentId: 'same-call' })).status, 200)
      assert.equal(await fileCollection.countDocuments(), 0)
      assert.equal((await content(url)).status, 404)
    })

    await t.test('deleting the whole work also revokes previously issued audio links', async () => {
      const response = await api('events', event._id, '', 'POST', form('event-call', audioMp4, 'call.m4a', 'audio/mp4'))
      assert.equal(response.status, 200, await response.text())
      const signed = await sign('events', event, 'event-call')
      assert.equal(signed.status, 200)
      const { data: { url } } = await signed.json()
      assert.equal((await content(url, 'HEAD')).status, 200)
      await Events.deleteOne({ _id: event._id, tenantId })
      assert.equal((await content(url)).status, 404)
    })
  } finally {
    if (originalDomain === undefined) delete process.env.DOMAIN
    else process.env.DOMAIN = originalDomain
    await mongoose.disconnect()
    mongo.kill()
    await exited.catch(() => undefined)
    if (path.dirname(dir) === path.resolve(os.tmpdir()) && path.basename(dir).startsWith('vedelo-entity-audio-')) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})
