import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { checkAsterisk } from './check.mjs'

const modules = [
  'res_http_websocket',
  'res_ari_channels',
  'res_ari_bridges',
  'res_ari_events',
  'res_stasis_snoop',
  'res_audiosocket',
  'chan_audiosocket',
  'chan_pjsip',
].map((name) => ({ name: name + '.so', status: 'Running' }))

async function fixture(t) {
  const calls = []
  const paths = {
    '/ari/asterisk/info?only=system': { system: { version: '22.4.0' } },
    '/ari/asterisk/modules': modules,
    '/ari/endpoints/PJSIP/test-in': {
      technology: 'PJSIP',
      resource: 'test-in',
      state: 'online',
    },
  }
  const server = createServer((req, res) => {
    calls.push([req.method, req.url, req.headers.authorization])
    const body = paths[req.url]
    if (typeof body === 'function') return body(res)
    if (!body) return res.writeHead(404).end()
    res.end(JSON.stringify(body))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const env = {
    CALL_COACH_ARI_URL: 'http://127.0.0.1:' + server.address().port + '/ari/',
    CALL_COACH_ARI_USER: 'demo',
    CALL_COACH_ARI_PASSWORD: 'dummy-secret',
    CALL_COACH_ARI_CHANNEL_PREFIX: 'PJSIP/test-in-',
  }
  return { calls, paths, env }
}

test('Для RTP проверяются модули RTP и A-law, AudioSocket не требуется', async (t) => {
  const { paths, env } = await fixture(t)
  env.CALL_COACH_ARI_MEDIA = 'rtp'
  assert.ok(
    (await checkAsterisk(env)).errors.some((m) => m.includes('chan_rtp'))
  )
  paths['/ari/asterisk/modules'] = [
    ...modules.filter((m) => !m.name.includes('audiosocket')),
    ...['chan_rtp', 'res_rtp_asterisk', 'codec_alaw'].map((name) => ({
      name: name + '.so',
      status: 'Running',
    })),
  ]
  assert.deepEqual((await checkAsterisk(env)).errors, [])
  env.CALL_COACH_ARI_MEDIA = 'other'
  assert.ok((await checkAsterisk(env)).errors.length)
})

test('only authenticated read-only requests to three ARI resources', async (t) => {
  const { calls, paths, env } = await fixture(t)
  assert.deepEqual(await checkAsterisk(env), { errors: [], warnings: [] })
  const auth = 'Basic ' + Buffer.from('demo:dummy-secret').toString('base64')
  assert.deepEqual(
    calls,
    Object.keys(paths).map((path) => ['GET', path, auth])
  )
})

test('invalid input fails before making requests', async (t) => {
  const { calls, env } = await fixture(t)
  for (const patch of [
    { CALL_COACH_ARI_USER: 'demo:other' },
    { CALL_COACH_ARI_PASSWORD: '' },
    { CALL_COACH_ARI_URL: 'http://example.test/ari' },
    { CALL_COACH_ARI_URL: env.CALL_COACH_ARI_URL + '../channels' },
    { CALL_COACH_ARI_URL: 'http://127.0.0.1:65536/ari' },
    { CALL_COACH_ARI_CHANNEL_PREFIX: 'PJSIP/..-' },
    { CALL_COACH_ARI_CHANNEL_PREFIX: 'PJSIP/' },
  ]) {
    assert.ok((await checkAsterisk({ ...env, ...patch })).errors.length)
  }
  assert.equal(calls.length, 0)
})

test('redirects, authentication errors and malformed data never disclose values', async (t) => {
  const { env, paths, calls } = await fixture(t)
  for (const status of [302, 401, 403, 200]) {
    paths['/ari/asterisk/info?only=system'] = (res) =>
      res
        .writeHead(status, { Location: '/ari/channels' })
        .end('dummy-secret 70000000001')
    const report = await checkAsterisk(env)
    assert.ok(report.errors.length)
    assert.doesNotMatch(JSON.stringify(report), /dummy-secret|70000000001/)
  }
  assert.equal(calls.length, 4)
})

test('missing audio modules and missing trunk are errors', async (t) => {
  const { env, paths } = await fixture(t)
  paths['/ari/asterisk/modules'] = modules.map((m) =>
    m.name === 'chan_audiosocket.so' ? { ...m, status: 'Not Running' } : m
  )
  delete paths['/ari/endpoints/PJSIP/test-in']
  const { errors } = await checkAsterisk(env)
  assert.equal(errors.length, 2)
  assert.match(errors[0], /chan_audiosocket/)
  assert.match(errors[1], /res_ari_endpoints/)
})

test('IP trunk without registration can be present without an online status', async (t) => {
  const { env, paths } = await fixture(t)
  paths['/ari/endpoints/PJSIP/test-in'].state = 'offline'
  const { errors, warnings } = await checkAsterisk(env)
  assert.equal(errors.length, 0)
  assert.equal(warnings.length, 1)
})
