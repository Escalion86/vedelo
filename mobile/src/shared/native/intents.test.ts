import { clearNativeIntent, pendingNativeIntent, queueNativeIntent, resetNativeIntents, resolveNativeDestination, resolveNotificationDestination, setNativeIntentIdentity } from './intents'
import { redirectSystemPath } from '../../../app/+native-intent'
const id = 'a'.repeat(24)
it('assistant links retain entity access checks and cannot inject preview data or a stored plan', () => {
  expect(resolveNativeDestination(`vedelo://events/assistant?mode=text&eventId=${id}&aiPlan=foreign&aiDraft=other&shareDraft=private&text=injected`))
    .toEqual({ href: `/events/assistant?mode=text&eventId=${id}`, entity: { kind: 'events', id } })
  expect(resolveNativeDestination('vedelo://events/assistant?eventId=local-private')).toBeNull()
})
beforeEach(resetNativeIntents)
it('opens a personal reminder through the locked app gate using only its server ID', () => {
  const url = `/cabinet/tasks?personalItemId=${id}`
  const raw = resolveNotificationDestination({ type: 'personal_item_reminder', url })
  expect(redirectSystemPath({ path: raw!, initial: true })).toMatch(/^\/native\/open\?intent=\d+$/)
  expect(pendingNativeIntent()?.destination).toEqual({ href: `/tasks/${id}` })
  expect(resolveNativeDestination(`vedelo://tasks/${id}?tenantId=foreign`)).toEqual({ href: `/tasks/${id}` })
  expect(resolveNativeDestination(`${url}&personalItemId=${id}`)).toBeNull()
  expect(resolveNativeDestination('/cabinet/tasks?personalItemId=local-foreign')).toBeNull()
  expect(resolveNativeDestination(`https://evil.example${url}`)).toBeNull()
})
it.each(['vedelo', 'artistcrm', 'vedelo-dev', 'artistcrm-dev'])('accepts %s entity links and strips unrelated parameters', scheme => {
  expect(resolveNativeDestination(`${scheme}://events/${id}?tenantId=evil`)).toEqual({ href: `/events/${id}`, entity: { kind: 'events', id } })
})
it.each(['https://evil.example/cabinet/events?openEvent=aaaaaaaaaaaaaaaaaaaaaaaa', 'vedelo://more/users', 'vedelo://api/events', 'vedelo://events/$ne', 'file:///events/aaaaaaaaaaaaaaaaaaaaaaaa', 'javascript:alert(1)', 'vedelo://events/%2fadmin', 'vedelo://user:password@events/aaaaaaaaaaaaaaaaaaaaaaaa'])('rejects untrusted or privileged link %s', path => {
  expect(resolveNativeDestination(path)).toBeNull()
})
it('maps PWA notifications, shortcuts and caller links without accepting arbitrary navigation', () => {
  expect(resolveNativeDestination(`https://vedelo.ru/cabinet/eventsUpcoming?openEvent=${id}`)?.href).toBe(`/events/${id}`)
  expect(resolveNativeDestination('vedelo://events/edit/new?initialStatus=draft&mode=voice&source=admin')?.href).toBe('/events/assistant?mode=voice')
  expect(resolveNativeDestination('vedelo://native/caller?number=%2B79991234567')?.href).toBe('/native/caller?number=%2B79991234567')
})
it('routes a calendar widget date through the native gate and strips unrelated parameters', () => {
  const raw = 'vedelo://events?calendarDate=2028-02-29&tenantId=foreign&eventId=evil'
  expect(redirectSystemPath({ path: raw, initial: false })).toMatch(/^\/native\/open\?intent=\d+$/)
  expect(pendingNativeIntent()?.destination).toEqual({ href: '/(tabs)/events?calendarDate=2028-02-29' })
})
it.each(['2026-02-29', '2026-4-01', '2026-13-01', '2026-12-32', '2026-12-01T10:00:00Z', '2026-12-01%0A', '2026-12-01&calendarDate=2026-12-02'])('rejects an invalid widget date %s', value => {
  expect(resolveNativeDestination(`vedelo://events?calendarDate=${value}`)).toBeNull()
})
it.each(['vedelo', 'artistcrm', 'vedelo-dev', 'artistcrm-dev'])('opens all upcoming events through the %s widget intent', scheme => {
  const raw = `${scheme}://events?scope=upcoming`
  const first = redirectSystemPath({ path: raw, initial: true })
  expect(first).toMatch(/^\/native\/open\?intent=\d+$/)
  expect(pendingNativeIntent()?.destination).toEqual({ href: '/(tabs)/events?scope=upcoming' })
  expect(redirectSystemPath({ path: raw, initial: false })).not.toBe(first)
  expect(resolveNativeDestination('/(tabs)/events?scope=upcoming')).toEqual(pendingNativeIntent()?.destination)
})
it.each(['scope=', 'scope=past', 'scope=upcoming&scope=upcoming', 'scope=upcoming&calendarDate=2028-02-29',
  'scope=upcoming&tenantId=foreign', 'scope=upcoming#calendar'])('rejects ambiguous upcoming widget parameters %s', query => {
  expect(resolveNativeDestination(`vedelo://events?${query}`)).toBeNull()
  expect(resolveNativeDestination(`/(tabs)/events?${query}`)).toBeNull()
})
it('retains the entity check when a work card URL includes the list scope', () => {
  expect(resolveNativeDestination(`vedelo://events/${id}?scope=upcoming`))
    .toEqual({ href: `/events/${id}`, entity: { kind: 'events', id } })
})
it.each([id, 'local-client-1'])('routes a new work form through verification for client %s', clientId => {
  expect(resolveNativeDestination(`vedelo://events/edit/new?initialStatus=draft&clientId=${clientId}&tenantId=other&phone=%2B79000000001`))
    .toEqual({
      href: `/events/edit/new?initialStatus=draft&clientId=${clientId}`,
      entity: { kind: 'clients', id: clientId },
      hrefWithoutEntity: '/events/edit/new?initialStatus=draft',
    })
})
it('opens a blank new work form and omits untrusted contact data', () => {
  expect(resolveNativeDestination('vedelo://events/edit/new?initialStatus=draft&clientId=invalid&phone=%2B79000000001'))
    .toEqual({ href: '/events/edit/new?initialStatus=draft' })
})
it('keeps a cold link through login, clears it on account change and ignores late completion of an older intent', () => {
  const old = queueNativeIntent(`/events/${id}`)!
  setNativeIntentIdentity('account-a')
  expect(pendingNativeIntent()?.key).toBe(old.key)
  const latest = queueNativeIntent('/native/settings')!
  clearNativeIntent(old.key); expect(pendingNativeIntent()?.key).toBe(latest.key)
  setNativeIntentIdentity('account-b'); expect(pendingNativeIntent()).toBeNull()
  queueNativeIntent('/native/settings'); resetNativeIntents(); expect(pendingNativeIntent()).toBeNull()
})
it('never queues OAuth codes and preserves a registration referral', () => {
  expect(redirectSystemPath({ path: 'vedelo://auth/vk?code=private', initial: false })).toBe('/(auth)/login')
  expect(pendingNativeIntent()).toBeNull()
  expect(redirectSystemPath({ path: `vedelo://?ref=${id}`, initial: true })).toBe(`/(auth)/login?mode=register&ref=${id}`)
  expect(redirectSystemPath({ path: `artistcrm://clients/${id}`, initial: true })).toMatch(/^\/native\/open\?intent=\d+$/)
})
it('share intents contain only an opaque ID and survive initial login, then clear on logout', () => {
  const shareId = '11111111-1111-4111-8111-111111111111'
  resetNativeIntents()
  queueNativeIntent(`vedelo://native/share?shareId=${shareId}&text=untrusted`)
  expect(pendingNativeIntent()?.destination.href).toBe(`/native/share?shareId=${shareId}`)
  setNativeIntentIdentity('user-a')
  expect(pendingNativeIntent()?.destination.href).toContain(shareId)
  resetNativeIntents(); expect(pendingNativeIntent()).toBeNull()
  expect(resolveNativeDestination('vedelo://native/share?shareId=../../private')).toEqual({ href: '/native/share' })
})
it('opens messenger pushes as conversations and keeps client ownership validation', () => {
  const url = resolveNotificationDestination({ type: 'incoming_messenger_message', clientId: id, url: `/events/${id}` })
  expect(resolveNativeDestination(url)).toEqual({ href: `/conversations?clientId=${id}`, entity: { kind: 'clients', id } })
  expect(resolveNativeDestination(`https://vedelo.ru/cabinet/clients?openMessenger=${id}`)).toEqual(resolveNativeDestination(url))
  expect(resolveNativeDestination(resolveNotificationDestination({ type: 'incoming_messenger_message', provider: 'telegram', conversationId: id }))?.href).toBe(`/conversations/telegram/${id}`)
  expect(resolveNotificationDestination({ type: 'incoming_messenger_message', clientId: '../admin' })).toBe('/conversations')
})
it('validates task-action links and checks the owning order before opening confirmation', () => {
  const url = `/native/task-action?eventId=${id}&taskId=${id}&action=complete`
  expect(resolveNativeDestination(url)).toEqual({ href: url, entity: { kind: 'events', id } })
  expect(resolveNativeDestination(url.replace('complete', 'delete'))).toBeNull()
  expect(resolveNativeDestination(url.replace(`taskId=${id}`, 'taskId=../other'))).toBeNull()
})
