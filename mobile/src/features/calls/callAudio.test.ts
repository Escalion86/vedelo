import type { Call } from '../../shared/domain/types'
import { audioFile, canAttachAudio, partialAudioResult, validAudioPhone } from './callAudio'

const call: Call = { _id: '111111111111111111111111', status: 'new', direction: 'unknown' }
it('запись можно добавить только в свободную карточку', () => {
  for (const status of ['new', 'ready', 'failed'] as const) {
    expect(canAttachAudio({ ...call, status, recordingUrl: 'https://example.test/1',
      aiExtractedFields: { clientName: '', budget: null, confidence: 0, objections: [], eventDate: null } })).toBe(true)
  }
  const blocked: Partial<Call>[] = [
    { status: 'linked' }, { status: 'processing' }, { status: 'ignored' }, { provider: 'android' },
    { linkedEventId: '222222222222222222222222' }, { transcript: 'запись' }, { aiSummary: 'итог' },
    { aiExtractedFields: { budget: 0 } }, { aiExtractedFields: { clientName: 'Клиент' } },
    { aiExtractedFields: { eventDate: '2027-01-03' } }, { aiExtractedFields: { objections: ['дорого'] } },
  ]
  for (const fields of blocked) expect(canAttachAudio({ ...call, ...fields })).toBe(false)
})
it('частичное сохранение нельзя привязать к другому звонку', () => {
  expect(partialAudioResult({ responseData: call }, '222222222222222222222222')).toBeNull()
  expect(partialAudioResult({ responseData: { ...call, _id: 'local' } })).toBeNull()
  expect(partialAudioResult({ responseData: call }, call._id)).toEqual(call)
})
it('проверяет форматы, границу 20 МиБ, локальный URI и номер клиента', () => {
  const asset = { uri: 'content://recording/1', name: 'voice.WAV', size: 20 * 1024 * 1024, lastModified: 1 }
  for (const ext of ['mp3', 'm4a', 'mp4', 'wav', 'webm', 'ogg', 'flac']) {
    expect(audioFile({ ...asset, name: 'voice.' + ext.toUpperCase() })?.extension).toBe(ext)
  }
  for (const changes of [{ size: 0 }, { size: asset.size + 1 }, { size: undefined }, { uri: 'https://example.test' }, { name: 'x.ogg.exe' }]) {
    expect(audioFile({ ...asset, ...changes })).toBeNull()
  }
  for (const phone of ['', ' ', '1234567', '+7 (999) 555-55-55', '123456789012345']) expect(validAudioPhone(phone)).toBe(true)
  for (const phone of ['123456', '1234567890123456', '1234567;1', '+', 'двенадцать']) expect(validAudioPhone(phone)).toBe(false)
})
