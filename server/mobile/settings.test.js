import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeWorkspaceSettings, sanitizeMobileSettings } from './settings.js'

test('не отдаёт мобильному клиенту секреты и DOCX base64 из custom', () => {
  const result = sanitizeMobileSettings({
    _id: 'settings-1',
    custom: {
      firstRunWizardCompleted: true,
      mobileTheme: 'dark',
      eventTypes: ['Свадьба', 'Корпоратив'],
      eventFormVariant: 'classic',
      cancelReasons: ['Перенос', 42],
      avitoClientSecret: 'secret',
      documentTemplates: [{ templateBase64: 'sensitive-base64' }],
    },
  })
  assert.equal(result.custom.firstRunWizardCompleted, true)
  assert.equal(result.custom.mobileTheme, 'dark')
  assert.deepEqual(result.custom.eventTypes, ['Свадьба', 'Корпоратив'])
  assert.equal('eventFormVariant' in result.custom, false)
  assert.deepEqual(result.custom.cancelReasons, ['Перенос'])
  assert.equal('avitoClientSecret' in result.custom, false)
  assert.equal('documentTemplates' in result.custom, false)
})

test('устаревший APK не меняет форму в вебе при сохранении настроек', () => {
  for (const eventFormVariant of ['compact', 'classic']) {
    assert.deepEqual(normalizeWorkspaceSettings({
      syncVersion: 1, eventFormVariant, defaultEventDurationMinutes: 45,
    }), { 'custom.defaultEventDurationMinutes': 45 })
    assert.throws(() => normalizeWorkspaceSettings({ syncVersion: 1, eventFormVariant }), /INVALID_SETTINGS/)
  }
})
