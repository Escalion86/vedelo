// Дата регистрации относится к пользователю. Часовой пояс организации можно менять.
const CLASSIC_FORM_CUTOFF = Date.parse('2026-12-15T00:00:00+07:00')

export const canChooseEventForm = (user) => {
  const registeredAt = user?.createdAt
  if (registeredAt instanceof Date) return registeredAt.getTime() < CLASSIC_FORM_CUTOFF
  return typeof registeredAt === 'string' && Date.parse(registeredAt) < CLASSIC_FORM_CUTOFF
}

export const resolveEventFormVariant = (user, settings) =>
  canChooseEventForm(user) && settings?.custom?.eventFormVariant === 'classic'
    ? 'classic'
    : 'compact'

// Скрываем ключ только в выдаче. У другой учётной записи в том же кабинете
// может оставаться доступ к ранее выбранной форме.
export const filterEventFormSetting = (user, settings) => {
  if (canChooseEventForm(user) || !Object.hasOwn(settings?.custom ?? {}, 'eventFormVariant')) {
    return settings
  }
  const custom = { ...settings.custom }
  delete custom.eventFormVariant
  return { ...settings, custom }
}
