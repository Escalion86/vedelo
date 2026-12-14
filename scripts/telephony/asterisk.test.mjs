import assert from 'node:assert/strict'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import test from 'node:test'
import { WebSocketServer } from 'ws'
import { createLoader } from '../../tests/server/loadWithAliases.cjs'
import { captureAsterisk } from './asterisk.mjs'

const channel = {
  id: 'target.123',
  name: 'PJSIP/test-in-000001af',
  state: 'Up',
  caller: { number: '+7 (000) 000-00-01' },
}
const line = {
  lineKey: '0123456789abcdef0123456789abcdef',
  did: '70000000003',
  mobile: '70000000004',
  callerId: '70000000002',
  displayMode: 'company',
}
const markedChannel = {
  ...channel,
  channelvars: {
    VEDELO_COACH_LINE: line.lineKey,
    VEDELO_COACH_DID: line.did,
    VEDELO_COACH_CID: line.callerId,
  },
}
const pcm = Buffer.from([1, 0, 0x7f, 0, 0x80, 0xff])

function frame(type, body) {
  const header = Buffer.alloc(3)
  header[0] = type
  header.writeUInt16BE(body.length, 1)
  return Buffer.concat([header, body])
}

// Use a real local WebSocket and TCP connection, with no external PBX.
async function fixture(t, channels = [markedChannel], mode = '') {
  const abort = new AbortController()
  const calls = []
  const data = []
  const ids = {}
  let audio
  let rtp
  let rtpTarget
  let ws
  let connected = 0
  let app
  const ready = (id) =>
    ws.send(JSON.stringify({ type: 'StasisStart', channel: { id } }))
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const path = url.pathname.slice('/ari'.length)
    const params = Object.fromEntries(url.searchParams)
    calls.push({
      method: req.method,
      path,
      params,
      auth: req.headers.authorization,
    })
    if (path === '/channels') return res.end(JSON.stringify(channels))
    if (rtp && path === '/channels/' + ids.media + '/variable') {
      const peer = {
        UNICASTRTP_LOCAL_ADDRESS:
          mode === 'wrong-address' ? '192.0.2.1' : '127.0.0.1',
        UNICASTRTP_LOCAL_PORT:
          mode === 'bad-port' ? '0' : String(rtp.address().port),
      }
      return res.end(JSON.stringify({ value: peer[params.variable] }))
    }
    if (req.method === 'POST') {
      if (path.startsWith('/bridges/') && !path.includes('/addChannel')) {
        ids.bridge = path
      } else if (path.includes('/snoop/')) {
        ids.snoop = path.split('/').pop()
        ready(ids.snoop)
      } else if (path === '/channels/externalMedia') {
        ids.media = params.channelId
        if (mode === 'reject') return res.writeHead(500).end('internal details')
        const [host, port] = params.external_host.split(':')
        assert.equal(host, '127.0.0.1')
        if (params.encapsulation === 'rtp') {
          rtp = createSocket('udp4')
          rtp.bind(0, host)
          await once(rtp, 'listening')
          rtpTarget = Number(port)
          ready(ids.media)
          ids.announced = true
          return res.end('{}')
        }
        audio = connect({ host, port: Number(port) })
        audio.on('error', () => {})
        await once(audio, 'connect')
        const uuid =
          mode === 'wrong'
            ? Buffer.alloc(16)
            : Buffer.from(params.data.replaceAll('-', ''), 'hex')
        const handshake = frame(1, uuid)
        audio.write(handshake.subarray(0, 2))
        audio.write(handshake.subarray(2))
        res.end('{}')
        // The ARI response can precede StasisStart. The bridge must wait for it.
        setTimeout(() => {
          ids.announced = true
          ready(ids.media)
        }, 25)
        return
      } else if (path.endsWith('/addChannel')) {
        if (!ids.announced) return res.writeHead(422).end()
      }
    }
    res.end('{}')
  })
  const events = new WebSocketServer({ server, path: '/ari/events' })
  events.on('connection', (socket, req) => {
    ws = socket
    app = new URL(req.url, 'http://127.0.0.1').searchParams.get('app')
    calls.push({ method: 'WS', path: req.url, auth: req.headers.authorization })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const timer = setTimeout(() => abort.abort(), 4000)
  t.after(() => {
    clearTimeout(timer)
    abort.abort()
    audio?.destroy()
    rtp?.close()
    ws?.terminate()
    events.close()
    server.closeAllConnections()
    server.close()
  })
  const env = {
    CALL_COACH_ARI_URL: 'http://127.0.0.1:' + server.address().port + '/ari',
    CALL_COACH_ARI_USER: 'demo',
    CALL_COACH_ARI_PASSWORD: 'example',
    CALL_COACH_ARI_CHANNEL_PREFIX: 'PJSIP/test-in-',
  }
  const capture = (options) =>
    captureAsterisk({
      env,
      signal: abort.signal,
      line: { ...line, displayMode: 'caller' },
      phone: '80000000001',
      onConnected() {
        connected++
        if (mode === 'end') return audio.write(frame(0x00, Buffer.alloc(0)))
        if (mode === 'rate') return audio.write(frame(0x12, pcm))
        const sample = frame(0x10, pcm)
        audio.write(sample.subarray(0, 4))
        audio.write(
          Buffer.concat([
            sample.subarray(4),
            frame(3, Buffer.from('1')),
            sample,
          ])
        )
      },
      onPcm(chunk) {
        data.push(chunk)
        if (mode === 'abort') abort.abort()
        if (data.length === 2)
          ws.send(
            JSON.stringify({ type: 'StasisEnd', channel: { id: ids.snoop } })
          )
      },
      ...options,
    })
  return {
    calls,
    ids,
    env,
    data,
    capture,
    connected: () => connected,
    sendRtp: (packet, sender = rtp) =>
      sender.send(packet, rtpTarget, '127.0.0.1'),
    stop: () => abort.abort(),
    sendAudio(buffer) {
      audio.write(frame(0x10, buffer))
    },
    app: () => app,
  }
}

test('mobile poll → Novofon trunk → two-way AudioSocket → STT and advice → detach', async (t) => {
  const f = await fixture(t, [markedChannel])
  const user = { _id: 'owner', role: 'user', tenantId: 'owner' }
  const settings = { tenantId: 'owner', userId: 'owner', isDeveloper: false }
  const script = 'Уточните время встречи'
  const phrase = 'Давайте встретимся завтра'
  const tip = 'Какое время вам удобно?'
  let audioRate, prompt
  const { load } = await createLoader({
    '@server/getRequestContext': async () => ({ user, tenantId: 'owner' }),
    '@server/getUserTariffAccess': async () => ({ user, allowCallCoach: true }),
    '@server/aiSettings': { getTenantAiSettings: async () => settings },
    '@server/aiBilling': { isAiBalanceError: () => false },
    '@server/callCoachLine': {
      getCoachLine: async () => ({
        ...line,
        tenantId: 'owner',
        userId: 'owner',
        enabled: true,
        approvedKey: line.lineKey,
      }),
    },
    '../scripts/telephony/asterisk.mjs': {
      captureAsterisk: (opts) => captureAsterisk({ ...opts, env: f.env }),
    },
    '@server/callTranscription': {
      async transcribeAudioBlob(audio) {
        audioRate = Buffer.from(await audio.arrayBuffer()).readUInt32LE(24)
        return phrase
      },
    },
    '@server/aiChatCompletion': {
      async requestAiChatCompletion({ messages }) {
        prompt = JSON.parse(messages[1].content)
        return { content: JSON.stringify({ tip }) }
      },
    },
  })
  const { POST } = load('app/api/calls/coach/live/route.js')
  const listenerId = 'c0d0a599-526b-4eab-a17a-45b920c8477c'
  const post = async (detach = false) => {
    const body = detach
      ? { action: 'detach', listenerId }
      : { action: 'read', listenerId, phone: line.callerId, script }
    const response = await POST(
      new Request('https://vedelo.test/api/calls/coach/live', {
        method: 'POST',
        headers: { 'X-Coach-Owner': 'owner' },
        body: JSON.stringify(body),
      })
    )
    assert.equal(response.status, 200)
    return response.json()
  }
  async function until(check) {
    for (let i = 0; i < 100; i++) {
      if (await check()) return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.fail('Timed out waiting for the local audio stream')
  }
  try {
    await until(async () => (await post()).active)
    f.sendAudio(Buffer.alloc(6400, 7))
    f.sendAudio(Buffer.alloc(10000))
    await until(async () => (await post()).tip === tip)
    assert.equal(audioRate, 16000)
    assert.deepEqual(prompt, { script, transcript: phrase, previousTip: '' })
  } finally {
    await post(true)
  }
  await until(() => f.calls.filter((c) => c.method === 'DELETE').length === 3)
  assert.equal((await post()).issue, 'ended')
})

test('ARI selects only the dedicated inbound channel and forwards both directions as PCM', async (t) => {
  const f = await fixture(t, [
    { ...markedChannel, state: 'Ringing' },
    { ...markedChannel, name: 'PJSIP/test-in-other-000001af' },
    { ...markedChannel, caller: { number: '70000000002' } },
    markedChannel,
  ])
  assert.equal(await f.capture(), 'ended')
  assert.equal(f.connected(), 1)
  assert.deepEqual(f.data, [pcm, pcm])
  const auth = 'Basic ' + Buffer.from('demo:example').toString('base64')
  assert.ok(
    f.calls.every(
      (call) => call.auth === auth && !call.path.includes('example')
    )
  )
  const [bridge, snoop, media, add] = f.calls.filter(
    (call) => call.method === 'POST'
  )
  assert.equal(bridge.params.type, 'mixing,proxy_media')
  assert.equal(snoop.path, '/channels/target.123/snoop/' + f.ids.snoop)
  assert.deepEqual(snoop.params, { app: f.app(), spy: 'both', whisper: 'none' })
  assert.equal(media.params.app, f.app())
  assert.equal(media.params.transport, 'tcp')
  assert.equal(media.params.encapsulation, 'audiosocket')
  assert.equal(media.params.format, 'slin')
  assert.equal(add.path, f.ids.bridge + '/addChannel')
  assert.equal(add.params.channel, f.ids.snoop + ',' + f.ids.media)
  assert.deepEqual(
    f.calls
      .filter((c) => c.method === 'DELETE')
      .map((c) => c.path)
      .sort(),
    [
      f.ids.bridge,
      '/channels/' + f.ids.snoop,
      '/channels/' + f.ids.media,
    ].sort()
  )
})

test('RTP принимает звук только с порта временного канала ARI', async (t) => {
  const f = await fixture(t)
  const other = createSocket('udp4')
  other.bind(0, '127.0.0.1')
  await once(other, 'listening')
  t.after(() => other.close())
  const got = []
  await f.capture({
    env: { ...f.env, CALL_COACH_ARI_MEDIA: 'rtp' },
    onConnected() {
      const packet = Buffer.alloc(14)
      packet[0] = 0x80
      packet[1] = 8
      f.sendRtp(Buffer.from(packet), other)
      packet[12] = 0xd5
      packet[13] = 0x55
      f.sendRtp(packet)
    },
    onPcm(buffer) {
      got.push(buffer)
      f.stop()
    },
  })
  assert.deepEqual(got, [Buffer.from([8, 0, 248, 255])])
  const media = f.calls.find((c) => c.path === '/channels/externalMedia')
  assert.equal(media.params.transport, 'udp')
  assert.equal(media.params.format, 'alaw')
  assert.equal(f.calls.filter((c) => c.method === 'DELETE').length, 3)
})

for (const mode of ['wrong-address', 'bad-port']) {
  test('Не подключать RTP при неверных параметрах ARI — ' + mode, async (t) => {
    const f = await fixture(t, [markedChannel], mode)
    await assert.rejects(
      f.capture({ env: { ...f.env, CALL_COACH_ARI_MEDIA: 'rtp' } })
    )
    assert.equal(f.connected(), 0)
    assert.ok(!f.calls.some((c) => c.path.endsWith('/addChannel')))
    assert.equal(f.calls.filter((c) => c.method === 'DELETE').length, 3)
  })
}

test('no attachment when the number is invalid, missing, or ambiguous', async (t) => {
  const f = await fixture(t, [markedChannel, { ...markedChannel, id: 'other' }])
  assert.equal(await f.capture({ phone: '' }), 'waiting')
  assert.equal(await f.capture({ phone: '70000000002' }), 'waiting')
  assert.equal(await f.capture(), 'busy')
  assert.equal(f.calls.length, 2)
  assert.ok(f.calls.every((call) => call.path === '/channels'))
})

for (const displayMode of ['company', 'caller']) {
  test(
    'Персональная линия проверяет все метки и номер для ' + displayMode,
    async (t) => {
      const vars = markedChannel.channelvars
      const others = [
        { VEDELO_COACH_LINE: 'a'.repeat(32) },
        { VEDELO_COACH_DID: line.callerId },
        { VEDELO_COACH_CID: line.did },
        { VEDELO_COACH_LINE: undefined },
        { VEDELO_COACH_DID: undefined },
        { VEDELO_COACH_CID: undefined },
      ].map((change, i) => ({
        ...channel,
        id: 'foreign-' + i,
        channelvars: { ...vars, ...change },
      }))
      const channels = [
        ...others,
        channel,
        { ...channel, channelvars: { VEDELO_COACH_CID: line.callerId } },
        { ...markedChannel, name: 'PJSIP/other-in-000001aa' },
        { ...markedChannel, state: 'Ringing' },
      ]
      const f = await fixture(t, channels)
      const company = displayMode === 'company'
      const options = {
        line: { ...line, displayMode },
        phone: company ? '+7 (000) 000-00-02' : '80000000001',
        env: { ...f.env, CALL_COACH_NOVOFON_CID: line.callerId },
      }
      assert.equal(await f.capture(options), 'waiting')
      channels.push(markedChannel)
      const otherPhone = company ? '80000000001' : line.callerId
      assert.equal(
        await f.capture({ ...options, phone: otherPhone }),
        'waiting'
      )
      channels.push({ ...markedChannel, id: 'second' })
      assert.equal(await f.capture(options), 'busy')
      assert.ok(f.calls.every((call) => call.method === 'GET'))
      channels.pop()
      // Even an invalid legacy CID must not affect a personal line.
      options.env.CALL_COACH_NOVOFON_CID = 'invalid'
      assert.equal(await f.capture(options), 'ended')
      assert.equal(f.connected(), 1)
      assert.ok(
        f.calls.some((c) => c.path.startsWith('/channels/target.123/snoop/'))
      )
    }
  )
}

test('Без персональной линии коннектор не делает запросов даже при старых переменных окружения', async (t) => {
  const f = await fixture(t, [channel, markedChannel])
  await assert.rejects(f.capture({ line: undefined }), /персональной линии/)
  await assert.rejects(
    f.capture({
      line: undefined,
      phone: line.callerId,
      env: { ...f.env, CALL_COACH_NOVOFON_CID: line.callerId },
    }),
    /персональной линии/
  )
  assert.equal(f.calls.length, 0)
})

test('Некорректная персональная линия отклоняется до запроса к АТС', async (t) => {
  const f = await fixture(t)
  for (const invalid of [
    null,
    false,
    {},
    { ...line, lineKey: [line.lineKey] },
    { ...line, lineKey: line.lineKey.toUpperCase() },
    { ...line, lineKey: line.lineKey.slice(1) },
    { ...line, lineKey: 'g'.repeat(32) },
    { ...line, did: Number(line.did) },
    { ...line, mobile: '' },
    { ...line, callerId: undefined },
    { ...line, displayMode: 'auto' },
  ]) {
    await assert.rejects(f.capture({ line: invalid }), /персональной линии/)
  }
  assert.equal(f.calls.length, 0)
})

test('a remote ARI host and a broad trunk prefix are rejected before I/O', async (t) => {
  const f = await fixture(t)
  await assert.rejects(
    f.capture({
      env: { ...f.env, CALL_COACH_ARI_URL: 'http://example.test/ari' },
    })
  )
  await assert.rejects(
    f.capture({ env: { ...f.env, CALL_COACH_ARI_CHANNEL_PREFIX: 'PJSIP/' } })
  )
  assert.equal(f.calls.length, 0)
})

test('Novofon forward requires both the called display number and a marked inbound leg', async (t) => {
  const f = await fixture(t, [
    { ...channel, id: 'plain', caller: { number: line.callerId } },
    { ...markedChannel, id: 'other', name: 'PJSIP/other-000001aa' },
    markedChannel,
  ])
  assert.equal(await f.capture({ line }), 'waiting')
  assert.equal(await f.capture({ line, phone: '+7 (000) 000-00-02' }), 'ended')
  assert.equal(f.connected(), 1)
  assert.ok(
    f.calls.some((c) => c.path.startsWith('/channels/target.123/snoop/'))
  )
})

test('Novofon never chooses a random forwarded call or accepts an unmarked one', async (t) => {
  const channels = [channel]
  const f = await fixture(t, channels)
  const options = { line, phone: line.callerId }
  assert.equal(await f.capture(options), 'waiting')
  channels.push(markedChannel, { ...markedChannel, id: 'other' })
  assert.equal(await f.capture(options), 'busy')
  assert.equal(
    f.calls.every((c) => c.method === 'GET'),
    true
  )
})

test('rejects audio with the wrong sample rate instead of corrupting the advice', async (t) => {
  const f = await fixture(t, [markedChannel], 'rate')
  await assert.rejects(f.capture(), /^Error: Поток АТС недоступен$/)
  assert.deepEqual(f.data, [])
})

test('an AudioSocket end frame also stops capture when there is no StasisEnd', async (t) => {
  const f = await fixture(t, [markedChannel], 'end')
  assert.equal(await f.capture(), 'ended')
  assert.equal(f.connected(), 1)
  assert.deepEqual(f.data, [])
  assert.equal(f.calls.filter((call) => call.method === 'DELETE').length, 3)
})

for (const mode of ['wrong', 'reject', 'abort']) {
  test('tears down only monitoring resources on ' + mode, async (t) => {
    const f = await fixture(t, [markedChannel], mode)
    if (mode === 'abort') {
      assert.equal(await f.capture(), 'ended')
      assert.deepEqual(f.data, [pcm])
    } else {
      await assert.rejects(f.capture(), /^Error: Поток АТС недоступен$/)
      assert.equal(f.connected(), 0)
      assert.deepEqual(f.data, [])
    }
    const deleted = f.calls
      .filter((c) => c.method === 'DELETE')
      .map((c) => c.path)
    assert.ok(
      deleted.includes(f.ids.bridge) &&
        deleted.includes('/channels/' + f.ids.snoop)
    )
    assert.equal(deleted.includes('/channels/target.123'), false)
  })
}
