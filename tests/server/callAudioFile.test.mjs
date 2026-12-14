import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { canUploadCallAudio, MAX_CALL_AUDIO_BYTES, validateCallAudioFile } from '../../helpers/callAudioUpload.mjs'
import { readCallAudioFile } from '../../server/callAudioFile.js'
import { isWebm } from '../../server/videoContainerValidation.js'

const fixture = (name) =>
  readFile(new URL('../android-proposals/fixtures.stageH/' + name, import.meta.url))

const parse = (bytes, name, phone = '') => {
  const body = new FormData()
  body.set('audio', new Blob([bytes], { type: 'application/octet-stream' }), name)
  body.set('operationId', randomUUID())
  body.set('phone', phone)
  return readCallAudioFile(new Request('https://example.test/', { method: 'POST', body }))
}

test('выбор записи учитывает размер и доступность карточки', () => {
  assert.equal(validateCallAudioFile({ name: 'voice.WAV', size: MAX_CALL_AUDIO_BYTES }), '')
  assert.ok(validateCallAudioFile({ name: 'voice.wav', size: MAX_CALL_AUDIO_BYTES + 1 }))
  assert.ok(validateCallAudioFile({ name: 'voice.wav.txt', size: 12 }))
  assert.ok(validateCallAudioFile({ name: 'voice.wav', size: 0 }))
  const call = { status: 'failed', aiExtractedFields: { _id: 'mongoose-id', confidence: 0, serviceTitles: [] } }
  assert.equal(canUploadCallAudio(call), true)
  for (const patch of [
    { aiExtractedFields: { objections: ['цена'] } }, { aiSummary: 'готово' },
    { transcript: 'есть текст' }, { linkedEventId: 'event' }, { status: 'processing' },
  ]) assert.equal(canUploadCallAudio({ ...call, ...patch }), false)
})

test('принимается только звуковая дорожка MP4/M4A и WebM, имя файла не передаётся', async () => {
  const mp4 = await fixture('audio-only.mp4')
  const webm = await fixture('audio-only.webm')
  for (const [bytes, ext] of [[mp4, 'm4a'], [mp4, 'mp4'], [webm, 'webm']]) {
    const result = await parse(bytes, 'private.' + ext.toUpperCase())
    assert.equal(result.error, undefined)
    assert.equal(result.name, 'recording.' + ext)
    assert.equal(result.audio.name, undefined)
    assert.equal(result.audio.type, ext === 'webm' ? 'audio/webm' : 'audio/mp4')
    assert.deepEqual(Buffer.from(await result.audio.arrayBuffer()), bytes)
  }
  assert.equal(isWebm(webm), false)
  const video = await fixture('stream.webm')
  assert.equal(isWebm(video), true)
  assert.equal((await parse(video, 'video.webm')).status, 415)
  assert.equal((await parse(await fixture('regular.mp4'), 'video.m4a')).status, 415)
  assert.equal((await parse(mp4, 'recording.mp3')).status, 415)
  assert.equal((await parse(webm, 'recording.webm', '123')).status, 400)
})

test('MP3, OGG и FLAC проверяются по заголовкам, подмена расширения не проходит', async () => {
  const ogg = Buffer.alloc(47)
  ogg.write('OggS')
  ogg[5] = 2
  ogg[26] = 1
  ogg[27] = 19
  ogg.write('OpusHead', 28)
  const flac = Buffer.alloc(64)
  flac.write('fLaC')
  flac[4] = 128
  flac[7] = 34
  flac.writeUInt16BE(0xfff8, 42)
  const mp3 = Buffer.concat([Buffer.from([255, 251, 144, 100]), Buffer.alloc(413)])
  for (const [ext, bytes] of Object.entries({ mp3, ogg, flac })) {
    assert.equal((await parse(bytes, 'a.' + ext)).error, undefined)
    assert.equal((await parse(Buffer.from('not audio'), 'a.' + ext)).status, 415)
  }
})

test('лимит применяется к потоку multipart и без Content-Length', async () => {
  const chunk = new Uint8Array(1024 * 1024)
  let count = 0
  const request = new Request('https://example.test/', {
    method: 'POST',
    headers: { 'Content-Type': 'multipart/form-data; boundary=example' },
    duplex: 'half',
    body: new ReadableStream({
      pull(controller) {
        if (++count < 40) controller.enqueue(chunk)
        else controller.close()
      },
    }),
  })
  assert.equal((await readCallAudioFile(request)).status, 413)
  assert.ok(count < 40)
})
