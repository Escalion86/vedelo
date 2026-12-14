import { randomUUID } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { createServer } from 'node:net'
import WebSocket from 'ws'
import { localAriUrl } from './ariConfig.mjs'
import { createRtpReader } from './rtp.mjs'

const loopback = '127.0.0.1'

function normalize(value) {
  if (typeof value !== 'string' || !/^\+?[\d ().-]+$/.test(value)) return ''
  const digits = value.replace(/\D/g, '')
  if (digits.length === 10) return '7' + digits
  if (digits.length === 11 && digits[0] === '8') return '7' + digits.slice(1)
  return /^\d{7,15}$/.test(digits) ? digits : ''
}

function inboundMatcher(number, line) {
  const { lineKey, did, mobile, callerId, displayMode } = line ?? {}
  if (
    typeof lineKey !== 'string' ||
    !/^[a-f0-9]{32}$/.test(lineKey) ||
    ![did, mobile, callerId].every(
      (value) => typeof value === 'string' && /^\d{7,15}$/.test(value)
    ) ||
    !['company', 'caller'].includes(displayMode)
  )
    throw new Error('Проверьте настройки персональной линии АТС')

  return (channel) => {
    const vars = channel.channelvars
    return (
      vars?.VEDELO_COACH_LINE === lineKey &&
      vars.VEDELO_COACH_DID === did &&
      vars.VEDELO_COACH_CID === callerId &&
      number ===
        (displayMode === 'company'
          ? callerId
          : normalize(channel.caller?.number))
    )
  }
}

function localAri(env) {
  const url = env.CALL_COACH_ARI_URL || localAriUrl()
  const user = env.CALL_COACH_ARI_USER
  const password = env.CALL_COACH_ARI_PASSWORD
  const prefix = env.CALL_COACH_ARI_CHANNEL_PREFIX
  const mediaMode = env.CALL_COACH_ARI_MEDIA || 'audiosocket'
  if (
    !['audiosocket', 'rtp'].includes(mediaMode) ||
    !/^http:\/\/127\.0\.0\.1:\d{1,5}\/ari\/?$/.test(url) ||
    !user ||
    user.includes(':') ||
    !password ||
    !/^(?:PJSIP|SIP)\/[a-zA-Z0-9._-]+-$/.test(prefix)
  )
    throw new Error('Проверьте локальные настройки ARI')

  const base = url.replace(/\/$/, '')
  const headers = {
    Authorization:
      'Basic ' + Buffer.from(user + ':' + password).toString('base64'),
  }
  const request = async (method, path, query) => {
    const target = new URL(base + path)
    if (query) target.search = new URLSearchParams(query)
    const response = await fetch(target, {
      headers,
      method,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    })
    if (response.ok && method === 'GET') return response.json()
    await response.body?.cancel()
    if (!response.ok) throw new Error('ARI отклонил запрос')
  }
  const events = (app) =>
    new WebSocket(base.replace('http:', 'ws:') + '/events?app=' + app, {
      headers,
      handshakeTimeout: 3000,
      maxPayload: 256 * 1024,
      perMessageDeflate: false,
    })
  return { prefix, request, events, mediaMode }
}

// AudioSocket frames may be split or coalesced by TCP. Authenticate the stream
// with the per-call UUID before accepting 8 kHz, signed 16-bit mono samples.
function audioReader(uuid, onReady, onPcm, end, fail) {
  const expected = Buffer.from(uuid.replaceAll('-', ''), 'hex')
  let identified = false
  let pending = Buffer.alloc(0)
  return (data) => {
    pending = pending.length ? Buffer.concat([pending, data]) : data
    while (pending.length >= 3) {
      const type = pending[0]
      const size = pending.readUInt16BE(1)
      if (pending.length < 3 + size) break
      const payload = pending.subarray(3, 3 + size)
      pending = pending.subarray(3 + size)
      if (!identified) {
        if (type !== 0x01 || !payload.equals(expected)) return fail()
        identified = true
        onReady()
      } else if (type === 0x00) {
        return end()
      } else if (type === 0x10 && size && size % 2 === 0) {
        onPcm(payload)
      } else if (type !== 0x03) {
        // DTMF is ignored. Never pass an error or another sample rate to STT.
        return fail()
      }
    }
  }
}

async function monitor(ari, target, signal, onConnected, onPcm) {
  const app = 'vedelo-' + randomUUID()
  const snoop = randomUUID()
  const media = randomUUID()
  const bridge = '/bridges/' + randomUUID()
  const stream = randomUUID()
  const channelIds = [snoop, media]
  const waiting = new Set([...channelIds, stream])
  const controller = new AbortController()
  const stop = AbortSignal.any([signal, controller.signal])
  let failed = false
  let connected = false
  let socket
  let idleTimer
  let events
  const end = () => controller.abort()
  const fail = () => {
    if (!stop.aborted) failed = true
    end()
  }
  const finished = new Promise((resolve) => {
    if (stop.aborted) resolve()
    else stop.addEventListener('abort', resolve, { once: true })
  })
  let ready
  const started = new Promise((resolve) => {
    ready = resolve
  })
  const confirm = (id) => {
    waiting.delete(id)
    if (!waiting.size) ready()
  }

  const useRtp = ari.mediaMode === 'rtp'
  const handlePcm = (pcm) => {
    if (connected && !stop.aborted) {
      idleTimer?.refresh()
      onPcm(pcm)
    }
  }
  const receiver = useRtp
    ? createSocket('udp4')
    : createServer((client) => {
        if (socket || stop.aborted) return client.destroy()
        socket = client
        receiver.close()
        const read = audioReader(
          stream,
          () => confirm(stream),
          handlePcm,
          end,
          fail
        )
        client.on('error', fail)
        client.on('close', end)
        client.on('data', (data) => {
          if (stop.aborted) return
          try {
            read(data)
          } catch {
            fail()
          }
        })
      })
  receiver.on('error', fail)

  // Give an in-flight create a chance to finish before deleting its ID.
  const created = []
  async function create(path, query, resource) {
    stop.throwIfAborted()
    if (resource) created.push(resource)
    await ari.request('POST', path, query)
  }
  const timeout = setTimeout(fail, 10000)
  try {
    stop.throwIfAborted()
    if (useRtp) receiver.bind(0, loopback)
    else receiver.listen({ port: 0, host: loopback, signal: stop })
    await once(receiver, 'listening', { signal: stop })
    const port = receiver.address().port
    events = ari.events(app)
    events.on('error', fail)
    events.on('close', fail)
    events.on('message', (message) => {
      let event
      try {
        event = JSON.parse(message.toString())
      } catch {
        return fail()
      }
      if (event?.type === 'ApplicationReplaced') return fail()
      const id = event?.channel?.id
      if (!channelIds.includes(id)) return
      if (event.type === 'StasisStart') confirm(id)
      if (
        ['ChannelDestroyed', 'ChannelHangupRequest', 'StasisEnd'].includes(
          event.type
        )
      )
        end()
    })
    await once(events, 'open', { signal: stop })
    await create(bridge, { type: 'mixing,proxy_media' }, bridge)
    await create(
      '/channels/' + encodeURIComponent(target) + '/snoop/' + snoop,
      {
        app,
        spy: 'both',
        whisper: 'none',
      },
      '/channels/' + snoop
    )
    await create(
      '/channels/externalMedia',
      {
        app,
        channelId: media,
        ...(useRtp
          ? { encapsulation: 'rtp', transport: 'udp', format: 'alaw' }
          : {
              data: stream,
              encapsulation: 'audiosocket',
              transport: 'tcp',
              format: 'slin',
            }),
        external_host: loopback + ':' + port,
      },
      '/channels/' + media
    )
    if (useRtp) {
      // Pin the sender to the port of this temporary channel before bridging.
      // Never learn the peer from a packet or send sound back to the PBX.
      const peer = async (field) =>
        (
          await ari.request('GET', '/channels/' + media + '/variable', {
            variable: 'UNICASTRTP_LOCAL_' + field,
          })
        ).value
      const [address, source] = await Promise.all([
        peer('ADDRESS'),
        peer('PORT'),
      ])
      stop.throwIfAborted()
      if (
        address !== loopback ||
        !/^[1-9]\d{0,4}$/.test(source) ||
        Number(source) > 65535
      )
        throw new Error('Неверный источник RTP')
      receiver.connect(Number(source), loopback)
      await once(receiver, 'connect', { signal: stop })
      const read = createRtpReader(handlePcm)
      receiver.on('message', (packet, sender) => {
        if (
          !connected ||
          stop.aborted ||
          sender.address !== loopback ||
          sender.port !== Number(source)
        )
          return
        try {
          read(packet)
        } catch {
          fail()
        }
      })
      confirm(stream)
    }
    // Both channels must actually be in Stasis before addChannel can succeed.
    await Promise.race([started, finished])
    await create(bridge + '/addChannel', { channel: channelIds.join(',') })
    stop.throwIfAborted()
    clearTimeout(timeout)
    idleTimer = setTimeout(fail, 30000)
    connected = true
    onConnected()
    await finished
  } catch {
    if (!stop.aborted) failed = true
  } finally {
    clearTimeout(timeout)
    clearTimeout(idleTimer)
    end()
    if (useRtp || receiver.listening) receiver.close()
    socket?.destroy()
    events?.terminate()
    // Only IDs created for the monitor are ever torn down. Never hang up target.
    await Promise.allSettled(created.map((path) => ari.request('DELETE', path)))
  }
  if (failed && !signal.aborted) throw new Error('Поток АТС недоступен')
  return 'ended'
}

export async function captureAsterisk({
  phone,
  line,
  signal,
  onPcm,
  onConnected,
  env = process.env,
}) {
  if (signal.aborted) return 'ended'
  const number = normalize(phone)
  if (!number) return 'waiting'
  const matchesInbound = inboundMatcher(number, line)
  const ari = localAri(env)
  let channels
  try {
    channels = await ari.request('GET', '/channels')
  } catch {
    if (signal.aborted) return 'ended'
    throw new Error('Не удалось получить активные вызовы АТС')
  }
  if (signal.aborted) return 'ended'
  const matches = channels.filter((channel) => {
    if (
      channel.state !== 'Up' ||
      !channel.name?.startsWith(ari.prefix) ||
      !/^[a-f\d]{8}$/i.test(channel.name.slice(ari.prefix.length))
    )
      return false
    return matchesInbound(channel)
  })
  if (!matches.length) return 'waiting'
  if (matches.length !== 1) return 'busy'
  const target = matches[0].id
  if (typeof target !== 'string' || !/^[\w-][\w.-]{0,149}$/.test(target)) {
    throw new Error('Неверный идентификатор канала АТС')
  }
  return monitor(ari, target, signal, onConnected, onPcm)
}
