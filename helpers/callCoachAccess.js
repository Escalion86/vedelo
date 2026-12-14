// Временный доступ к пилоту. Опции ИИ и телефонии сами по себе его не дают.
export function canUseCallCoach(user, tenantId = user?.tenantId || user?._id) {
  return Boolean(
    user?.role === 'dev' &&
      user._id &&
      tenantId &&
      String(user._id) === String(tenantId) &&
      user.registrationType !== 'demo' &&
      !user.archive &&
      !user.impersonation?.active
  )
}
