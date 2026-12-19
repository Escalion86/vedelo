const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

function fragment(samples = 160) {
  const data = Buffer.alloc(44 + samples * 2)
  data.write('RIFF')
  data.writeUInt32LE(data.length - 8, 4)
  data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(1, 22)
  data.writeUInt32LE(8000, 24)
  data.writeUInt32LE(16000, 28)
  data.writeUInt16LE(2, 32)
  data.writeUInt16LE(16, 34)
  data.write('data', 36)
  data.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) {
    data.writeInt16LE(i % 2 ? 3000 : -1000, 44 + i * 2)
  }
  return data
}

const script = 'Уточни дату и время'
const transcript = 'Хотим заказать выступление'
const phrase = 'В следующую субботу'
const previousTip = 'Когда пройдёт праздник?'
const tip = 'Во сколько начинается праздник?'
const owner = { tenantId: 'owner', userId: 'owner', allowCallCoach: true }

async function fixture(options = {}) {
  const audio = []
  const ai = []
  const { load } = await createLoader({
    '@server/callCoach': { COACH_TIMEOUT_MS: 12000 },
    '@server/callTranscription': {
      async transcribeAudioBlob(...args) {
        audio.push(args)
        if (options.stt) return options.stt()
        return phrase
      },
    },
    '@server/aiChatCompletion': {
      async requestAiChatCompletion(args) {
        ai.push(args)
        if (options.advise) return options.advise()
        return { content: JSON.stringify({ tip }) }
      },
    },
  })
  const { analyzePbxChunk, isPbxWav } = load('server/callCoachPbxAnalysis.js')
  const analyze = (input) =>
    analyzePbxChunk({
      wav: fragment(),
      settings: owner,
      script,
      previousTip,
      transcript,
      ...input,
    })
  return { analyze, isPbxWav, audio, ai }
}

test('Звук АТС попадает в распознавание как WAV 16 кГц, подсказка использует сценарий и историю', async () => {
  for (const localAiFu02Selected of [false, true]) {
    const { analyze, audio, ai } = await fixture()
    const settings = { ...owner, localAiFu02Selected }
    const wav = new Uint8Array(12 + 44 + 320).subarray(12)
    wav.set(fragment())
    const updated = [transcript, phrase].join('\n')
    assert.deepEqual(await analyze({ wav, settings }), { transcript: updated, tip })
    const [file, name, sttSettings, params] = audio[0]
    assert.equal(file.type, 'audio/wav')
    assert.equal(name, 'fragment.wav')
    assert.equal(sttSettings, settings)
    assert.deepEqual(params, {
      feature: localAiFu02Selected ? 'voice_transcription' : 'call_transcription',
      timeoutMs: 12000,
      live: true,
      allowEmpty: true,
    })
    const samples = Buffer.from(await file.arrayBuffer())
    assert.equal(samples.length, 44 + 640)
    assert.equal(samples.readUInt32LE(4), samples.length - 8)
    assert.equal(samples.readUInt32LE(24), 16000)
    assert.equal(samples.readUInt32LE(28), 32000)
    assert.equal(samples.readUInt32LE(40), 640)
    assert.equal(samples.readInt16LE(44), -1000)
    assert.equal(samples.readInt16LE(46), 1000)
    assert.equal(samples.readInt16LE(samples.length - 2), 3000)
    assert.equal(ai.length, 1)
    assert.equal(ai[0].settings, settings)
    assert.equal(ai[0].feature, 'call_analysis')
    assert.equal(ai[0].timeoutMs, 12000)
    assert.deepEqual(JSON.parse(ai[0].messages[1].content), {
      script,
      transcript: updated,
      previousTip,
    })
  }
})

test('Чужие настройки, запрет ИИ и битые WAV отклоняются до вызова сервисов', async () => {
  const { analyze, isPbxWav, ai, audio } = await fixture()
  for (const settings of [
    { ...owner, tenantId: 'other' },
    { ...owner, isDeveloper: true, allowCallCoach: false },
    { ...owner, allowCallCoach: 'true' },
    { ...owner, allowCallCoach: undefined },
    { ...owner, aiIntegrationEnabled: false },
  ]) {
    await assert.rejects(analyze({ settings }), { stage: 'transcribe' })
  }
  assert.equal(isPbxWav(fragment(8000 * 8)), true)
  const invalid = [null, {}, fragment(0), fragment(64001), fragment().subarray(1)]
  for (const i of [0, 4, 8, 12, 16, 20, 22, 24, 28, 32, 34, 36, 40]) {
    const wav = fragment()
    wav[i] ^= 0x80
    invalid.push(wav)
  }
  for (const wav of invalid) {
    await assert.rejects(analyze({ wav }), { stage: 'transcribe' })
  }
  assert.deepEqual([ai, audio], [[], []])
})

test('Сохраняются только последние 12 000 символов, пустая реплика не запускает ИИ', async () => {
  const old = 'а'.repeat(12000)
  const { analyze, ai } = await fixture()
  const result = await analyze({ transcript: old })
  assert.equal(result.transcript, (old + '\n' + phrase).slice(-12000))
  assert.equal(JSON.parse(ai[0].messages[1].content).transcript, result.transcript)
  const silent = await fixture({ stt: () => '  ' })
  assert.deepEqual(await silent.analyze(), { transcript, tip: previousTip })
  assert.equal(silent.ai.length, 0)
})

test('Отключение до или во время распознавания исключает дальнейший запрос ИИ', async () => {
  const controller = new AbortController()
  const { analyze, ai, audio } = await fixture({
    stt() {
      controller.abort()
      return phrase
    },
  })
  await assert.rejects(analyze({ signal: controller.signal }), { stage: 'transcribe' })
  await assert.rejects(analyze({ signal: controller.signal }), { stage: 'transcribe' })
  assert.equal(audio.length, 1)
  assert.equal(ai.length, 0)
})

test('При сбое подсказки новая речь остаётся доступной только внутреннему обработчику', async () => {
  const fail = () => {
    throw new Error(phrase)
  }
  const failed = await fixture({ stt: fail })
  await assert.rejects(failed.analyze(), {
    stage: 'transcribe',
    message: 'PBX_COACH_FAILED',
  })
  assert.equal(failed.ai.length, 0)
  for (const advise of [fail, () => null, () => ({ content: phrase })]) {
    const { analyze } = await fixture({ advise })
    await assert.rejects(analyze(), (error) => {
      assert.equal(error.stage, 'advice')
      assert.equal(error.transcript, transcript + '\n' + phrase)
      assert.equal(JSON.stringify(error).includes(phrase), false)
      assert.equal(error.message.includes(phrase), false)
      return true
    })
  }
})
