import { parseAppRelease } from './appUpdate'
import {
  CHECK_INTERVAL, SNOOZE_INTERVAL, isCheckDue, isUpdateOverview, readSchedule, recordResult, shouldRemind,
} from './appUpdateSchedule'

jest.mock('../../shared/config/env', () => ({ env: { apiBaseUrl: 'https://vedelo.ru/api' } }))
const now = Date.UTC(2026, 11, 14)
const release = { versionCode: 44, versionName: '1.1.18', downloadUrl: 'https://vedelo.ru/downloads/44.apk' }
const later = { release, checkedAt: now, remindAt: now + SNOOZE_INTERVAL }

it('привязывает отсрочку к выпуску и не скрывает следующую сборку', () => {
  const update = { kind: 'available', release } as const
  const keep = recordResult(later, update, now + CHECK_INTERVAL)
  expect(shouldRemind(keep, now + SNOOZE_INTERVAL - 1)).toBe(false)
  expect(shouldRemind(keep, now + SNOOZE_INTERVAL)).toBe(true)
  expect(shouldRemind(recordResult(later, { ...update, release: { ...release, versionCode: 45 } }, now), now)).toBe(true)
  expect(shouldRemind(recordResult(later, { ...update, release: { ...release, mandatory: true } }, now), now)).toBe(true)
  expect(shouldRemind(recordResult(later, { kind: 'unpublished' }, now), now)).toBe(false)
})

it('после установки, смены часов или повреждения кеша сверяет версию заново', () => {
  const raw = JSON.stringify(later)
  expect(isCheckDue(readSchedule(raw, 43, now), now + CHECK_INTERVAL - 1)).toBe(false)
  expect(isCheckDue(readSchedule(raw, 43, now), now + CHECK_INTERVAL)).toBe(true)
  expect(isCheckDue(readSchedule(raw, 44, now), now)).toBe(true)
  expect(isCheckDue(readSchedule(raw, 43, now - 1), now)).toBe(true)
  expect(isCheckDue(readSchedule('bad', 43, now), now)).toBe(true)
  expect(readSchedule(raw.replace('vedelo.ru', 'vedelo.ru.example.net'), 43, now).release).toBeUndefined()
})

it('не блокирует вход при неверном типе mandatory и не показывает технические поля', () => {
  expect(parseAppRelease({ ...release, mandatory: 'true', releaseNotes: 'a'.repeat(2001), sizeBytes: -1, internal: 0 })).toEqual(release)
  expect(parseAppRelease({ ...release, mandatory: true, releaseNotes: ' Проверка ', sizeBytes: 100 })).toEqual({
    ...release, mandatory: true, releaseNotes: 'Проверка', sizeBytes: 100,
  })
})

it('показывает панель только на основных экранах, вне форм и настроек', () => {
  expect(isUpdateOverview(['(tabs)'])).toBe(true)
  expect(isUpdateOverview(['(tabs)', 'events'])).toBe(true)
  for (const route of [['(auth)'], ['more', '[section]'], ['events', 'edit', '[id]'], ['native', 'call-result'], ['(tabs)', 'profile']])
    expect(isUpdateOverview(route)).toBe(false)
})
