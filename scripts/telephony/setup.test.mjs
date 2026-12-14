import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { generateCoachConfig, renderCoachLine } from './setup.mjs'

const params = {
  lineKey: 'a'.repeat(32),
  displayMode: 'company',
  signaling: '192.0.2.0/24',
  did: '70000000001',
  callerId: '70000000002',
  mobile: '70000000003',
}

async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'vedelo-coach-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('Одна конфигурация для АТС и приложения без доступного извне ARI', async (t) => {
  const base = await temp(t)
  const out = join(base, 'conf')
  assert.equal(await generateCoachConfig({ ...params, port: '5070', out }), out)
  const names = [
    'ari.conf',
    'extensions.conf',
    'http.conf',
    'pjsip.conf',
    'vedelo-coach.env',
  ]
  assert.deepEqual(
    (await readdir(out)).sort(),
    [...names, 'vedelo-lines'].sort()
  )
  if (process.platform !== 'win32') {
    assert.equal((await stat(out)).mode & 0o777, 0o700)
    for (const name of names)
      assert.equal((await stat(join(out, name))).mode & 0o777, 0o600)
  }
  const [ari, dialplan, http, pjsip, rawEnv] = await Promise.all(
    names.map((name) => readFile(join(out, name), 'utf8'))
  )
  const env = parseEnv(rawEnv)
  assert.equal(env.CALL_COACH_PBX_OWNER_ID, undefined)
  assert.equal(env.CALL_COACH_NOVOFON_CID, undefined)
  assert.equal(env.CALL_COACH_ARI_CHANNEL_PREFIX, 'PJSIP/novofon-in-')
  assert.equal(env.CALL_COACH_ARI_URL, 'http://127.0.0.1:18088/ari')
  assert.equal(env.CALL_COACH_ARI_MEDIA, 'rtp')
  assert.ok(/^[0-9a-f]{64}$/.test(env.CALL_COACH_ARI_PASSWORD))
  assert.ok(ari.includes('password=' + env.CALL_COACH_ARI_PASSWORD))
  assert.ok(ari.includes('[' + env.CALL_COACH_ARI_USER + ']'))
  assert.ok(
    ari.includes(
      'channelvars=VEDELO_COACH_LINE,VEDELO_COACH_DID,VEDELO_COACH_CID'
    )
  )
  assert.match(http, /bindaddr=127\.0\.0\.1\nbindport=18088/)
  assert.match(pjsip, /bind=0\.0\.0\.0:5070/)
  assert.match(pjsip, /match=192\.0\.2\.0\/24/)
  assert.equal(pjsip.match(/transport=vedelo-udp/g)?.length, 1)
  assert.ok(pjsip.includes('vedelo-lines/*/pjsip.conf'))
  assert.ok(dialplan.includes('vedelo-lines/*/extensions.conf'))
  for (const value of [
    params.lineKey,
    params.did,
    params.callerId,
    params.mobile,
  ])
    assert.ok(!(rawEnv + dialplan + pjsip + ari).includes(value))
})

test('Отдельный маршрут содержит только метки и назначение своей линии', async () => {
  const files = await renderCoachLine(params)
  const pjsip = files['pjsip.conf']
  const dialplan = files['extensions.conf']
  assert.ok(pjsip.includes('from_user=' + params.callerId))
  assert.ok(
    dialplan.includes(
      'exten => ' +
        params.did +
        ',1,Set(VEDELO_COACH_LINE=' +
        params.lineKey +
        ')'
    )
  )
  assert.ok(dialplan.includes('Set(VEDELO_COACH_DID=' + params.did + ')'))
  assert.ok(dialplan.includes('Set(VEDELO_COACH_CID=' + params.callerId + ')'))
  assert.ok(
    dialplan.includes(
      'Dial(PJSIP/' + params.mobile + '@novofon-out-' + params.did + ','
    )
  )
  assert.doesNotMatch(pjsip + dialplan, /<[A-Z_]+>/)
})

test('Новый пароль на каждый комплект, существующий каталог не перезаписывается', async (t) => {
  const base = await temp(t)
  const out = join(base, 'first')
  const other = join(base, 'second')
  await generateCoachConfig({ ...params, out })
  const original = await readFile(join(out, 'ari.conf'), 'utf8')
  await assert.rejects(generateCoachConfig({ ...params, out }), {
    code: 'EEXIST',
  })
  assert.ok(original === (await readFile(join(out, 'ari.conf'), 'utf8')))
  await generateCoachConfig({ ...params, out: other })
  assert.ok(original !== (await readFile(join(other, 'ari.conf'), 'utf8')))
})

test('Неверные данные, подстановка команд, широкие сети и петли отклоняются до записи', async (t) => {
  const base = await temp(t)
  const out = join(base, 'bad')
  for (const bad of [
    { signaling: '0.0.0.0/0' },
    { signaling: '192.0.2.0/23' },
    { signaling: '192.0.2.17/24' },
    { signaling: '192.0.2.9\nmatch=0.0.0.0/0' },
    { signaling: '256.0.0.1' },
    { port: 0 },
    { port: '65536' },
    { port: '5070\n' },
    { ariPort: '0' },
    { ariPort: 65536 },
    { ariPort: '18088\nbindaddr=0.0.0.0' },
  ])
    await assert.rejects(generateCoachConfig({ ...params, out, ...bad }))
  for (const bad of [
    { lineKey: 'x' },
    { lineKey: params.lineKey + '\nINJECT=1' },
    { displayMode: 'other' },
    { did: '_X.' },
    { callerId: '+79999999999' },
    { mobile: '70000000003,1)' },
    { mobile: params.did },
    { mobile: params.callerId },
    { mobile: '80000000001' },
    { mobile: '0000000002' },
  ])
    await assert.rejects(renderCoachLine({ ...params, ...bad }))
  assert.deepEqual(await readdir(base), [])
})

test('Ввод по шагам использует значения по умолчанию и не печатает данные', async (t) => {
  const cwd = await temp(t)
  const script = fileURLToPath(new URL('./setup.mjs', import.meta.url))
  const input = '192.0.2.54\n\n'
  const run = (args) =>
    spawnSync(process.execPath, [script, ...args], {
      cwd,
      input,
      encoding: 'utf8',
      timeout: 5000,
    })
  const result = run([])
  assert.equal(result.status, 0)
  const dir = join(cwd, '.local-telephony')
  const env = parseEnv(await readFile(join(dir, 'vedelo-coach.env'), 'utf8'))
  assert.equal(env.CALL_COACH_NOVOFON_CID, undefined)
  assert.match(
    await readFile(join(dir, 'pjsip.conf'), 'utf8'),
    /bind=0\.0\.0\.0:5060/
  )
  for (const value of [...Object.values(params), env.CALL_COACH_ARI_PASSWORD]) {
    assert.ok(!(result.stdout + result.stderr).includes(value))
  }
  assert.equal(run([]).status, 1)
  assert.equal(run(['--out', 'other']).status, 0)
  assert.equal(run(['--out']).status, 1)
})

test('Отдельный порт ARI меняется одновременно в Asterisk и CRM, SIP остаётся на UDP 5060', async (t) => {
  const cwd = await temp(t)
  const script = fileURLToPath(new URL('./setup.mjs', import.meta.url))
  const result = spawnSync(
    process.execPath,
    [script, '--ari-port', '8088', '--out', 'custom'],
    {
      cwd,
      input: params.signaling + '\n\n',
      encoding: 'utf8',
      timeout: 5000,
    }
  )
  assert.equal(result.status, 0)
  const read = (file) => readFile(join(cwd, 'custom', file), 'utf8')
  assert.equal(
    parseEnv(await read('vedelo-coach.env')).CALL_COACH_ARI_URL,
    'http://127.0.0.1:8088/ari'
  )
  assert.ok(
    (await read('http.conf')).includes('bindaddr=127.0.0.1\nbindport=8088\n')
  )
  assert.ok((await read('pjsip.conf')).includes('bind=0.0.0.0:5060\n'))
})
