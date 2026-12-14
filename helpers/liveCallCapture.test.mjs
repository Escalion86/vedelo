import assert from 'node:assert/strict'
import test from 'node:test'
import { startLiveCallCapture } from './liveCallCapture.mjs'

const fakeStream = () => {
  const track = Object.assign(new EventTarget(), {
    stopped: false,
    stop() {
      this.stopped = true
    },
  })
  return {
    track,
    getTracks: () => [track],
    getAudioTracks: () => [track],
    getVideoTracks: () => [],
  }
}

const createHarness = (t) => {
  const microphone = fakeStream()
  const tab = fakeStream()
  const mediaDevices = {
    getUserMedia: async () => microphone,
    getDisplayMedia: async () => tab,
  }
  const port = { close() {} }
  const mocks = {
    navigator: { mediaDevices },
    AudioContext: class {
      state = 'running'
      audioWorklet = { addModule: async () => {} }
      async resume() {}
      async close() {}
      createMediaStreamSource() {
        return { connect() {} }
      }
    },
    AudioWorkletNode: class {
      port = port
      connect() {}
      disconnect() {}
    },
  }
  for (const [key, value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original)
      else delete globalThis[key]
    })
  }
  const audio = []
  const errors = []
  const start = (options) =>
    startLiveCallCapture({
      onAudio: (blob) => audio.push(blob),
      onError: (message) => errors.push(message),
      ...options,
    })
  const send = (count, level) => {
    for (let i = 0; i < count; i++) {
      port.onmessage({ data: new Float32Array(128).fill(level) })
    }
  }
  return { microphone, tab, mediaDevices, start, send, audio, errors }
}

test('захват пропускает тишину, отделяет реплики и отдаёт последний WAV один раз', async (t) => {
  const { start, send, audio, microphone } = createHarness(t)
  const capture = await start()
  send(1000, 0)
  assert.equal(audio.length, 0)
  send(40, 0.25)
  send(75, 0)
  assert.equal(audio.length, 1)
  const wav = Buffer.from(await audio[0].arrayBuffer())
  assert.equal(audio[0].type, 'audio/wav')
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE')
  assert.equal(wav.readUInt32LE(24), 16000)
  assert.equal(wav.readUInt32LE(40), wav.length - 44)
  assert.equal(wav.length, 44 + (31 + 40 + 75) * 128 * 2)
  send(1000, 0.25)
  assert.equal(audio.length, 2)
  capture.stop()
  capture.stop()
  assert.equal(microphone.track.stopped, true)
  assert.equal(audio.length, 3)
  assert.equal(audio[1].size + audio[2].size, 88 + 1000 * 128 * 2)
})

test('при закрытии вкладки освобождает микрофон и отдаёт хвост один раз', async (t) => {
  const { start, send, audio, errors, tab, microphone } = createHarness(t)
  const capture = await start({ withTab: true })
  send(20, 0.3)
  tab.track.dispatchEvent(new Event('ended'))
  capture.stop()
  assert.equal(errors.length, 1)
  assert.equal(microphone.track.stopped, true)
  assert.equal(audio.length, 1)
  assert.equal(audio[0].size, 44 + 20 * 128 * 2)
})

test('отмена до ответа на запрос микрофона освобождает оба источника', async (t) => {
  const { start, errors, mediaDevices, tab, microphone } = createHarness(t)
  const controller = new AbortController()
  mediaDevices.getUserMedia = async () => {
    controller.abort()
    assert.equal(tab.track.stopped, true)
    return microphone
  }
  await assert.rejects(start({ withTab: true, signal: controller.signal }), {
    name: 'AbortError',
  })
  assert.equal(microphone.track.stopped, true)
  assert.deepEqual(errors, [])
})
