import { randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isIPv4 } from 'node:net'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { defaultAriPort, localAriUrl } from './ariConfig.mjs'

const defaultOut = '.local-telephony'
const digits = (value) => typeof value === 'string' && /^\d{7,15}$/.test(value)
const normalized = (number) =>
  number.length === 10 ? '7' + number : number.replace(/^8(?=\d{10}$)/, '7')

function validSource(value) {
  if (typeof value !== 'string') return false
  const [ip, bits = '32', ...extra] = value.split('/')
  if (extra.length || !isIPv4(ip) || !/^(?:2[4-9]|3[012])$/.test(bits))
    return false
  const octets = ip.split('.').map(Number)
  return (
    octets[0] > 0 &&
    octets[0] < 224 &&
    octets[3] % 2 ** (32 - Number(bits)) === 0
  )
}

class SetupError extends Error {}

function validPort(port) {
  return (
    ['number', 'string'].includes(typeof port) &&
    /^[1-9]\d{0,4}$/.test(String(port)) &&
    Number(port) <= 65535
  )
}

function validateLine({ lineKey, did, callerId: cid, mobile, displayMode }) {
  if (typeof lineKey !== 'string' || !/^[a-f0-9]{32}$/.test(lineKey))
    throw new SetupError('Проверьте ключ линии.')
  if (!['company', 'caller'].includes(displayMode))
    throw new SetupError('Проверьте режим отображения номера.')
  if (![did, cid, mobile].every(digits))
    throw new SetupError(
      'В каждом номере должно быть от 7 до 15 цифр без пробелов и знака плюс.'
    )
  if ([did, cid, mobile].some((value) => normalized(value) !== value))
    throw new SetupError(
      'Для российского АОН укажите номер в международном формате с кодом 7.'
    )
  if ([did, cid].some((number) => normalized(number) === normalized(mobile)))
    throw new SetupError(
      'Номер мобильного совпадает с номером АТС. Укажите другой номер, чтобы избежать петли.'
    )
}

async function fillTemplate(name, values) {
  const template = await readFile(
    new URL('./novofon-' + name + '.conf.example', import.meta.url),
    'utf8'
  )
  return template.replace(/<[A-Z_]+>/g, (token) => {
    const key = token.slice(1, -1)
    if (!Object.hasOwn(values, key))
      throw new SetupError('Проверьте шаблоны Novofon.')
    return values[key]
  })
}

// Values are revalidated even when they came directly from the CRM database.
export async function renderCoachLine(line) {
  validateLine(line)
  const values = {
    INBOUND_DID: line.did,
    OWN_NOVOFON_CID: line.callerId,
    DESTINATION_MOBILE: line.mobile,
    LINE_KEY: line.lineKey,
  }
  const [pjsip, extensions] = await Promise.all([
    fillTemplate('pjsip', values),
    fillTemplate('extensions', values),
  ])
  return { 'pjsip.conf': pjsip, 'extensions.conf': extensions }
}

export async function writePrivateConfig(out, files) {
  const dir = resolve(out)
  await mkdir(dir, { mode: 0o700 })
  for (const [file, contents] of Object.entries(files)) {
    await writeFile(join(dir, file), contents, { flag: 'wx', mode: 0o600 })
  }
  return dir
}

// Shared transport only. Individual routes are installed after the administrator
// has checked the assignment of the provider number to the account.
export async function generateCoachConfig({
  signaling,
  port = 5060,
  ariPort = defaultAriPort,
  out = defaultOut,
}) {
  if (!validSource(signaling))
    throw new SetupError(
      'Укажите IPv4 сервера Novofon или адрес сети с маской от /24 до /32.'
    )
  if (!validPort(port)) throw new SetupError('Укажите SIP-порт от 1 до 65535.')
  if (!validPort(ariPort))
    throw new SetupError('Укажите локальный порт ARI от 1 до 65535.')
  const secret = randomBytes(32).toString('hex')
  const files = {
    'pjsip.conf': `[vedelo-udp]
type=transport
protocol=udp
bind=0.0.0.0:${port}

[novofon-in]
type=endpoint
transport=vedelo-udp
context=vedelo-novofon-in
disallow=all
allow=alaw,ulaw
direct_media=no

[vedelo-novofon-sources]
type=identify
endpoint=novofon-in
match=${signaling}

#tryinclude "vedelo-lines/*/pjsip.conf"
`,
    'extensions.conf':
      '[vedelo-novofon-in]\n#tryinclude "vedelo-lines/*/extensions.conf"\n',
    'http.conf': `[general]\nenabled=yes\nbindaddr=127.0.0.1\nbindport=${ariPort}\n`,
    'ari.conf': `[general]
enabled=yes
channelvars=VEDELO_COACH_LINE,VEDELO_COACH_DID,VEDELO_COACH_CID

[vedelo-coach]
type=user
read_only=no
password=${secret}
`,
    'vedelo-coach.env': `CALL_COACH_ARI_URL=${localAriUrl(ariPort)}
CALL_COACH_ARI_MEDIA=rtp
CALL_COACH_ARI_USER=vedelo-coach
CALL_COACH_ARI_PASSWORD=${secret}
CALL_COACH_ARI_CHANNEL_PREFIX=PJSIP/novofon-in-
`,
  }

  const dir = await writePrivateConfig(out, files)
  await mkdir(join(dir, 'vedelo-lines'), { mode: 0o700 })
  return dir
}

async function main(args) {
  const usage =
    'node scripts/telephony/setup.mjs [--out новая-папка] [--ari-port порт]'
  if (args.length === 1 && args[0] === '--help') return console.log(usage)
  let options
  try {
    options = parseArgs({
      args,
      options: { out: { type: 'string' }, 'ari-port': { type: 'string' } },
    }).values
  } catch {
    throw new SetupError(usage)
  }
  if (options.out !== undefined && !options.out.trim())
    throw new SetupError(usage)
  const ariPort = options['ari-port'] ?? defaultAriPort
  if (!validPort(ariPort)) throw new SetupError(usage)
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const lines = rl[Symbol.asyncIterator]()
  const ask = async (label) => {
    process.stdout.write(label + ' ')
    const result = await lines.next()
    if (result.done) throw new SetupError('Ввод прерван.')
    return result.value.trim()
  }
  try {
    console.log(
      'Подготовка файлов для отдельной АТС со статическим публичным IPv4 без NAT.'
    )
    const signaling = await ask(
      'Откуда Novofon отправляет SIP-запросы? Укажите IPv4 или сеть /24…/32.'
    )
    const port = await ask('На каком UDP-порту принимать SIP? Enter — 5060.')
    const dir = await generateCoachConfig({
      signaling,
      port: port || 5060,
      ariPort,
      out: options.out,
    })
    console.log('\nФайлы готовы в папке ' + dir)
    console.log('Локальный порт ARI — ' + ariPort + '/TCP.')
    console.log(
      'Для каждой подтверждённой линии подготовьте отдельный маршрут через npm run coach:line.'
    )
    console.log(
      'Храните их в закрытом каталоге. Установка и переключение звонков не выполнялись.'
    )
  } finally {
    rl.close()
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2)).catch((error) => {
    if (error instanceof SetupError) console.error(error.message)
    else if (error.code === 'EEXIST')
      console.error('Папка уже существует. Выберите новый путь через --out.')
    else
      console.error(
        'Не удалось создать комплект файлов. Проверьте путь и права доступа.'
      )
    process.exitCode = 1
  })
}
