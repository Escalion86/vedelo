// Линия и сценарий принадлежат владельцу, а не всему рабочему пространству.
export function isCallCoachOwner(user, tenantId = user?.tenantId || user?._id) {
  return Boolean(
    user?._id &&
      tenantId &&
      String(user._id) === String(tenantId) &&
      (!user.tenantId || String(user.tenantId) === String(tenantId)) &&
      user.registrationType !== 'demo' &&
      !user.archive &&
      !user.impersonation?.active
  )
}

export function canUseCallCoach(user, tenantId, access) {
  return isCallCoachOwner(user, tenantId) && access?.allowCallCoach === true
}
