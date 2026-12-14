import { canUseCallCoach, isCallCoachOwner } from '@helpers/callCoachAccess'
import getUserTariffAccess from '@server/getUserTariffAccess'

// Не полагаемся на роль, снимок тарифа в сессии или флаг из APK.
export async function hasCallCoachAccess(user, tenantId) {
  if (!tenantId || !isCallCoachOwner(user, tenantId)) return false
  const access = await getUserTariffAccess(tenantId)
  return canUseCallCoach(access?.user, tenantId, access)
}
