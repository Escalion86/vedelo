import { createSegmenter } from '@helpers/liveCallCapture.mjs'
import { captureAsterisk } from '../scripts/telephony/asterisk.mjs'
import { analyzePbxChunk } from './callCoachPbxAnalysis'
import { getCoachLine } from '@server/callCoachLine'
import { pbxScopes } from '@server/callCoachPbxState'

// One listener per authenticated user, independent of other users' calls.
const LEASE_MS = 12_000
const TIP_MS = 30_000
const SEARCH_MS = 60_000
const MAX_CALL_MS = 30 * 60_000

const scopeKey = (tenantId, userId) => JSON.stringify([String(tenantId), String(userId)])

function scopeFor(tenantId, userId) {
  const key = scopeKey(tenantId, userId)
  let scope = pbxScopes.get(key)
  if (!scope) {
    scope = { current: null, retired: new Map(), revision: 0 }
    pbxScopes.set(key, scope)
  }
  // Keep tombstones for late polls even after the audio stream is released.
  clearTimeout(scope.cleanup)
  scope.cleanup = setTimeout(() => {
    if (scope.current) close(scope.current)
    if (pbxScopes.get(key) === scope) pbxScopes.delete(key)
  }, MAX_CALL_MS + LEASE_MS)
  scope.cleanup.unref?.()
  return scope
}

const reply = (issue, active = false, tip = '', expiresInMs = 0) =>
  Response.json({
    success: true,
    source: 'pbx',
    active,
    tip,
    expiresInMs,
    issue,
  })

function retire({ retired }, listenerId) {
  // Late mobile polls cannot reopen the same call after detach or hangup.
  retired.set(listenerId, Date.now() + MAX_CALL_MS)
  if (retired.size > 256) retired.delete(retired.keys().next().value)
}

function close(call) {
  if (call.scope.current !== call) return
  call.scope.current = null
  clearTimeout(call.timer)
  retire(call.scope, call.listenerId)
  call.controller.abort()
  call.queue.length = 0
  call.script = call.phone = call.tip = call.transcript = ''
  call.settings = null
  call.line = null
}

function alive(call) {
  if (call.scope.current !== call) return false
  if (Date.now() < call.deadline) return true
  close(call)
  return false
}

async function drain(call) {
  if (call.analyzing) return
  call.analyzing = true
  try {
    while (alive(call) && call.queue.length) {
      try {
        const wav = Buffer.from(await call.queue.shift().arrayBuffer())
        if (!alive(call)) return
        const result = await analyzePbxChunk({
          wav,
          signal: call.controller.signal,
          script: call.script,
          transcript: call.transcript,
          previousTip: call.tip,
          settings: call.settings,
        })
        if (!alive(call)) return
        call.issue = undefined
        if (result.transcript === call.transcript) continue
        call.transcript = result.transcript
        call.tip = result.tip
        call.tipUntil = Date.now() + TIP_MS
      } catch (error) {
        if (!alive(call)) return
        if (error?.transcript) call.transcript = error.transcript
        call.issue = error?.stage === 'advice' ? 'advice' : 'transcribe'
        call.tip = ''
      }
    }
  } finally {
    call.analyzing = false
  }
}

function receiveAudio(call) {
  const segmenter = createSegmenter((wav) => {
    // Bound latency and memory even when the provider is slower than speech.
    if (call.queue.length >= 3) call.queue.shift()
    call.queue.push(wav)
    void drain(call)
  }, 8000)
  return (pcm) => {
    if (!call.active || !alive(call)) return
    // AudioSocket can deliver more than one 20 ms frame in a single packet.
    for (let offset = 0; offset < pcm.length; offset += 320) {
      const count = Math.min(160, (pcm.length - offset) / 2)
      const samples = new Float32Array(count)
      for (let i = 0; i < count; i++) {
        samples[i] = pcm.readInt16LE(offset + i * 2) / 32768
      }
      segmenter.push(samples)
    }
  }
}

async function connect(call) {
  call.connecting = true
  try {
    const state = await captureAsterisk({
      line: call.line,
      phone: call.phone,
      signal: call.controller.signal,
      onConnected() {
        if (!alive(call)) return
        call.active = true
        call.issue = undefined
      },
      onPcm: receiveAudio(call),
    })
    if (!alive(call)) return
    if (call.active || state === 'ended') return close(call)
    call.issue = state
  } catch {
    if (!alive(call)) return
    // A disconnected stream must never follow a subsequent call automatically.
    if (call.active) return close(call)
    call.issue = 'offline'
  } finally {
    call.connecting = false
    call.retryAfter = Date.now() + (call.issue === 'offline' ? 5000 : 1500)
  }
}

export function revokePbx(tenantId, userId) {
  const scope = pbxScopes.get(scopeKey(tenantId, userId))
  if (!scope) return
  scope.revision++
  if (scope.current) close(scope.current)
}

export function detachPbx({ tenantId, userId }, listenerId) {
  const scope = scopeFor(tenantId, userId)
  if (scope.current?.listenerId === listenerId) close(scope.current)
  else retire(scope, listenerId)
}

export async function readPbx(
  { phone, script, listenerId },
  settings,
  { tenantId, userId }
) {
  const scope = scopeFor(tenantId, userId)
  const revision = scope.revision
  let record
  try {
    record = await getCoachLine(tenantId, userId)
  } catch (error) {
    if (revision === scope.revision) revokePbx(tenantId, userId)
    throw error
  }
  // A concurrent edit must not revive the configuration that was just revoked.
  if (revision !== scope.revision) return reply('ended')
  const now = Date.now()
  if (scope.current) alive(scope.current)
  const approved =
    record?.enabled === true &&
    String(record.tenantId) === tenantId &&
    String(record.userId) === userId &&
    typeof record.lineKey === 'string' &&
    /^[a-f0-9]{32}$/.test(record.lineKey) &&
    record.lineKey === record.approvedKey
  if (
    scope.current &&
    (!approved || scope.current.line.lineKey !== record.lineKey)
  )
    close(scope.current)
  if (scope.retired.get(listenerId) > now) return reply('ended')
  // An unconfigured user can only receive their own web session. Do not look
  // up a default number or owner in the server's environment.
  if (!approved) return null
  if (scope.current && scope.current.listenerId !== listenerId)
    return reply('busy')
  if (!scope.current) {
    const { lineKey, did, mobile, callerId, displayMode } = record
    scope.current = {
      scope,
      line: { lineKey, did, mobile, callerId, displayMode },
      listenerId,
      phone,
      script,
      started: now,
      controller: new AbortController(),
      queue: [],
      tip: '',
      transcript: '',
      tipUntil: 0,
      retryAfter: 0,
      active: false,
      issue: 'waiting',
    }
  }
  const call = scope.current
  if (call.phone !== phone || call.script !== script) {
    close(call)
    return reply('ended')
  }
  const end = call.started + (call.active ? MAX_CALL_MS : SEARCH_MS)
  if (now >= end) {
    close(call)
    return reply('ended')
  }
  call.settings = settings
  call.deadline = Math.min(end, now + LEASE_MS)
  clearTimeout(call.timer)
  call.timer = setTimeout(() => close(call), call.deadline - now)
  call.timer.unref?.()
  if (!call.active && !call.connecting && now >= call.retryAfter)
    void connect(call)
  const ttl = call.tip ? Math.max(0, call.tipUntil - now) : 0
  return reply(call.issue, call.active, ttl ? call.tip : '', ttl)
}
