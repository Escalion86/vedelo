// Isolated SIP loopback only. No provider account, external call or real number.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from 'node:fs'
import { networkInterfaces } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { parseEnv } from 'node:util'
import { captureAsterisk } from '../asterisk.mjs'
import { checkAsterisk } from '../check.mjs'
import {
  generateCoachConfig,
  renderCoachLine,
  writePrivateConfig,
} from '../setup.mjs'

const hostNet = process.env.VEDELO_QA_HOST_NET || ''
const isolatedUnit =
  process.env.INVOCATION_ID &&
  /^net:\[\d+\]$/.test(hostNet) &&
  readlinkSync('/proc/self/ns/net') !== hostNet &&
  process.getuid() !== 0
assert.ok(
  (existsSync('/.dockerenv') || isolatedUnit) &&
    Object.keys(networkInterfaces()).join(',') === 'lo',
  'Нужен Docker с --network none или отдельное сетевое пространство systemd'
)

const root = mkdtempSync('/tmp/vedelo-test-')
const did = '70000000001'
const mobile = '70000000002'
const line = {
  lineKey: '0123456789abcdef0123456789abcdef',
  did,
  mobile,
  callerId: did,
  displayMode: 'company',
}
const dir = await generateCoachConfig({
  signaling: '192.0.2.1',
  out: root + '/etc',
})
const otherLine = {
  ...line,
  did: '70000000004',
  mobile: '70000000005',
  lineKey: 'b'.repeat(32),
}
for (const [index, item] of [line, otherLine].entries()) {
  const files = await renderCoachLine(item)
  files['pjsip.conf'] = files['pjsip.conf'].replaceAll(
    'sip.novofon.ru',
    '127.0.0.1'
  )
  await writePrivateConfig(dir + '/vedelo-lines/line' + index, files)
}
// Only use a clean set of packaged samples. Never import a host's live dialplan.
const samples = isolatedUnit ? './samples/etc/asterisk' : '/etc/asterisk'
cpSync(samples, dir, { recursive: true, force: false })
const moduleDir = [
  '/usr/lib/asterisk/modules',
  '/usr/lib/x86_64-linux-gnu/asterisk/modules',
  '/usr/lib/aarch64-linux-gnu/asterisk/modules',
].find((path) => existsSync(path + '/chan_pjsip.so'))
assert.ok(moduleDir, 'Не найден модуль chan_pjsip')
const read = (file) => readFileSync(dir + '/' + file, 'utf8')
const write = (file, value) => writeFileSync(dir + '/' + file, value)
const env = parseEnv(read('vedelo-coach.env'))
if (process.env.VEDELO_QA_MEDIA === 'audiosocket') {
  env.CALL_COACH_ARI_MEDIA = 'audiosocket'
}
const config = dir + '/asterisk.conf'
write(
  'asterisk.conf',
  `[directories]
astetcdir => ${dir}
astrundir => ${root}
astlogdir => ${root}
astdbdir => ${root}
astmoddir => ${moduleDir}
astspooldir => ${root}
[options]
systemname = vedelo
`
)
write('modules.conf', '[modules]\nautoload=yes\n')
write(
  'logger.conf',
  '[general]\n[logfiles]\nconsole => notice,warning,error,verbose\n'
)
write('rtp.conf', '[general]\nrtpstart=10000\nrtpend=11000\n')
write(
  'pjsip.conf',
  read('pjsip.conf')
    .replaceAll('192.0.2.1', '127.0.0.1')
    .replace('0.0.0.0:', '127.0.0.1:')
    .replaceAll('sip.novofon.ru', '127.0.0.1') +
    `
[sim]
type=endpoint
aors=sim
from_user=70000000003
direct_media=no
disallow=all
allow=alaw
[sim]
type=aor
contact=sip:127.0.0.1:5060
`
)
// A loop from sim to novofon-in exercises the generated Dial() and caller ID.
// The forwarded call re-enters the same switch on the simulated mobile number.
write(
  'extensions.conf',
  read('extensions.conf') +
    `
[vedelo-novofon-in](+)
exten => ${mobile},1,Answer()
 same => n,PlayTones(660)
 same => n,Wait(25)
 same => n,Hangup()
[sim-caller]
exten => s,1,PlayTones(440)
 same => n,Wait(25)
 same => n,Hangup()
`
)
const headers = {
  Authorization:
    'Basic ' +
    Buffer.from(
      env.CALL_COACH_ARI_USER + ':' + env.CALL_COACH_ARI_PASSWORD
    ).toString('base64'),
}
const channels = async () => {
  const res = await fetch(env.CALL_COACH_ARI_URL + '/channels', {
    headers,
    signal: AbortSignal.timeout(1000),
  })
  assert.ok(res.ok, 'Локальный ARI HTTP ' + res.status)
  return res.json()
}
async function until(check, error, attempts = 80) {
  for (let i = 0; i < attempts; i++) {
    if (await check()) return
    await delay(100)
  }
  throw new Error(error)
}
const cli = (command) =>
  execFileSync('asterisk', ['-C', config, '-rx', command], {
    encoding: 'utf8',
    timeout: 5000,
    stdio: 'pipe',
  }).trim()
function magnitude(pcm, hz) {
  let x = 0,
    y = 0
  for (let i = 0; i < pcm.length / 2; i++) {
    const angle = (2 * Math.PI * i * hz) / 8000
    x += pcm.readInt16LE(2 * i) * Math.cos(angle)
    y += pcm.readInt16LE(2 * i) * Math.sin(angle)
  }
  return Math.round((4 * Math.hypot(x, y)) / pcm.length)
}
const pbx = spawn('asterisk', ['-C', config, '-f', '-n', '-vvv'], {
  stdio: ['ignore', 'pipe', 'pipe'],
})
let bootLog = ''
for (const stream of [pbx.stdout, pbx.stderr]) {
  stream.on('data', (data) => {
    bootLog = (bootLog + data.toString()).slice(-80000)
  })
}
const controller = new AbortController()
const timeout = setTimeout(() => controller.abort(), 55000)
try {
  await until(
    () =>
      channels().then(
        () => true,
        () => false
      ),
    'ARI не запустился',
    320
  )
  cli('core waitfullybooted')
  console.log(cli('core show version').split(' built')[0])
  const report = await checkAsterisk(env)
  assert.deepEqual(report.errors, [])
  cli('channel originate PJSIP/' + did + '@sim extension s@sim-caller')
  await until(
    async () => (await channels()).filter((c) => c.state === 'Up').length === 4,
    'Тестовый маршрут не соединил обе стороны'
  )
  const active = (await channels()).map((c) => c.id).sort()
  assert.equal(
    await captureAsterisk({
      phone: did,
      env,
      line: otherLine,
      signal: controller.signal,
      onConnected: () => assert.fail('Подключение к чужому звонку'),
      onPcm: () => assert.fail('Звук чужой линии'),
    }),
    'waiting'
  )
  console.log('Вторая учётная запись с тем же АОН не получила чужой звук.')
  const frames = []
  let bytes = 0
  await captureAsterisk({
    phone: did,
    line,
    env,
    signal: controller.signal,
    onConnected: () =>
      console.log('Получение звука через ' + env.CALL_COACH_ARI_MEDIA),
    onPcm: (frame) => {
      frames.push(frame)
      bytes += frame.length
      if (bytes >= 32000) controller.abort()
    },
  })
  assert.ok(bytes >= 32000, 'Не получены две секунды звука')
  const pcm = Buffer.concat(frames).subarray(-16000)
  for (const hz of [440, 660]) {
    const peak = magnitude(pcm, hz)
    console.log(hz + ' Гц, амплитуда ' + peak)
    assert.ok(
      peak > 100 && peak > 3 * magnitude(pcm, hz + 50),
      'Нет сигнала одной из сторон'
    )
  }
  await until(
    async () => (await channels()).length === 4,
    'Не завершились временные каналы'
  )
  assert.deepEqual(
    (await channels())
      .filter((c) => c.state === 'Up')
      .map((c) => c.id)
      .sort(),
    active
  )
  console.log(
    'Оба сигнала получены. После отключения помощника разговор остался активным.'
  )
  const caller = (await channels()).find((c) => c.name.startsWith('PJSIP/sim-'))
  assert.ok(caller)
  let hungUp = false
  const hangup = new AbortController()
  const watchdog = setTimeout(() => hangup.abort(), 8000)
  try {
    const result = await captureAsterisk({
      phone: '70000000003',
      line: { ...line, displayMode: 'caller' },
      env,
      signal: hangup.signal,
      onConnected: () =>
        console.log('Повторное подключение по исходному номеру'),
      onPcm: () => {
        if (hungUp) return
        hungUp = true
        cli('channel request hangup ' + caller.name)
      },
    })
    assert.equal(result, 'ended')
    assert.ok(
      hungUp && !hangup.signal.aborted,
      'Отбой абонента не завершил захват'
    )
    await until(
      async () => (await channels()).length === 0,
      'После отбоя остались каналы'
    )
    console.log(
      'При отбое абонента поток завершился, временные каналы закрыты.'
    )
  } finally {
    clearTimeout(watchdog)
    hangup.abort()
  }
} catch (error) {
  console.error(
    bootLog
      .replaceAll(env.CALL_COACH_ARI_PASSWORD, '[redacted]')
      .split('\n')
      .filter((line) =>
        /audio|ari|SIP\/|Called |executing|Extension |pjsip/i.test(line)
      )
      .map((line) => line.slice(0, 200))
      .slice(-22)
      .join('\n')
  )
  throw error
} finally {
  clearTimeout(timeout)
  controller.abort()
  pbx.kill('SIGTERM')
  setTimeout(() => pbx.kill('SIGKILL'), 1500).unref()
}
