import { get } from 'node:http'
import { pathToFileURL } from 'node:url'
import { localAriUrl } from './ariConfig.mjs'

const required = [
  'res_http_websocket',
  'res_ari_channels',
  'res_ari_bridges',
  'res_ari_events',
  'res_stasis_snoop',
]

// Fixed destination, no proxy, redirects, file access or channel operations.
async function readAri(port, auth, path) {
  const response = await new Promise((resolve, reject) => {
    get(
      {
        hostname: '127.0.0.1',
        port,
        path: '/ari' + path,
        auth,
        signal: AbortSignal.timeout(3000),
        agent: false,
      },
      resolve
    ).on('error', reject)
  })
  if (response.statusCode !== 200) {
    response.destroy()
    return { status: response.statusCode }
  }
  const chunks = []
  let bytes = 0
  for await (const chunk of response) {
    bytes += chunk.length
    if (bytes > 2 * 1024 * 1024) throw new Error('ARI_SIZE')
    chunks.push(chunk)
  }
  return {
    status: 200,
    data: JSON.parse(Buffer.concat(chunks).toString('utf8')),
  }
}

export async function checkAsterisk(env) {
  const errors = []
  const warnings = []
  const report = { errors, warnings }
  const url = env.CALL_COACH_ARI_URL || localAriUrl()
  const port = Number(
    /^http:\/\/127\.0\.0\.1:(\d{1,5})\/ari\/?$/.exec(url)?.[1]
  )
  const user = env.CALL_COACH_ARI_USER
  const password = env.CALL_COACH_ARI_PASSWORD
  const mediaMode = env.CALL_COACH_ARI_MEDIA || 'audiosocket'
  if (!['rtp', 'audiosocket'].includes(mediaMode))
    errors.push('Для CALL_COACH_ARI_MEDIA выберите rtp или audiosocket.')
  const trunk = /^(PJSIP|SIP)\/([a-zA-Z0-9._-]+)-$/.exec(
    env.CALL_COACH_ARI_CHANNEL_PREFIX
  )
  if (env.CALL_COACH_PBX_OWNER_ID || env.CALL_COACH_NOVOFON_CID)
    warnings.push(
      'Удалите прежние переменные владельца и АОН. Линии настраиваются отдельно в аккаунтах.'
    )
  if (!port || port > 65535)
    errors.push('Для CALL_COACH_ARI_URL используйте http://127.0.0.1:ПОРТ/ari.')
  if (!user?.trim() || user.includes(':'))
    errors.push('Проверьте CALL_COACH_ARI_USER.')
  if (!password?.trim()) errors.push('Укажите CALL_COACH_ARI_PASSWORD.')
  if (!trunk || ['.', '..'].includes(trunk[2]))
    errors.push(
      'Проверьте CALL_COACH_ARI_CHANNEL_PREFIX и конечный дефис имени линии.'
    )
  if (errors.length) return report

  const [, tech, resource] = trunk
  const auth = user + ':' + password
  try {
    const info = await readAri(port, auth, '/asterisk/info?only=system')
    if ([401, 403].includes(info.status)) {
      errors.push(
        'ARI отклонил доступ. Проверьте пользователя и пароль в ari.conf.'
      )
      return report
    }
    const version = info.data?.system?.version
    if (typeof version !== 'string' || !version) {
      errors.push(
        'Не удалось получить версию Asterisk. Проверьте ARI и res_ari_asterisk.'
      )
      return report
    }
    if (!/^22\./.test(version))
      warnings.push(
        'Пилот рассчитан на Asterisk 22. Проверьте совместимость вашей версии.'
      )
    const modules = await readAri(port, auth, '/asterisk/modules')
    if (!Array.isArray(modules.data))
      errors.push('Не удалось проверить модули Asterisk.')
    else {
      const running = new Set(
        modules.data.filter((m) => m.status === 'Running').map((m) => m.name)
      )
      const mediaModules =
        mediaMode === 'rtp'
          ? ['chan_rtp', 'res_rtp_asterisk', 'codec_alaw']
          : ['res_audiosocket', 'chan_audiosocket']
      for (const name of [
        ...required,
        ...mediaModules,
        'chan_' + tech.toLowerCase(),
      ]) {
        if (!running.has(name + '.so') && !running.has(name))
          errors.push('Не запущен модуль ' + name + '.so.')
      }
    }
    const endpoint = await readAri(
      port,
      auth,
      '/endpoints/' + tech + '/' + resource
    )
    if (
      endpoint.data?.technology !== tech ||
      endpoint.data?.resource !== resource
    )
      errors.push(
        'Узел входящей линии не найден. Проверьте префикс и res_ari_endpoints.'
      )
    else if (endpoint.data.state !== 'online')
      warnings.push(
        'Узел найден без статуса online. Для входящего транка по IP проверьте доступность тестовым звонком.'
      )
  } catch {
    // Transport errors and ARI payloads may contain credentials or caller data.
    errors.push(
      'Нет корректного ответа от локального ARI. Проверьте HTTP, порт и доступность Asterisk.'
    )
  }
  return report
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { errors, warnings } = await checkAsterisk(process.env)
  for (const warning of warnings) console.warn('Внимание — ' + warning)
  for (const error of errors) console.error(error)
  if (errors.length) process.exitCode = 1
  else
    console.log(
      'Локальные настройки ARI проверены. Роль разработчика, маршрут Novofon и звук проверьте отдельно.'
    )
}
