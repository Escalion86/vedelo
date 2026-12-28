// Клиентский пилот включается только явным флагом сборки.
export const radistOwner = (user, tenantId = user?.tenantId || user?._id) =>
  Boolean(
    tenantId &&
    user?._id &&
    (user.role === 'dev' ||
      (user.role === 'user' && process.env.NEXT_PUBLIC_RADIST_CLIENT_REQUESTS === '1')) &&
    !user.archive &&
    !user.impersonation?.active &&
    String(user._id) === String(tenantId) &&
    String(user.tenantId || user._id) === String(tenantId)
  )

export const hasRadistAccess = (user, access, tenantId = user?.tenantId || user?._id) =>
  Boolean(
    radistOwner(user, tenantId) &&
    access?.allowAvitoIntegration === true &&
    access?.allowTelegramIntegration === true &&
    access?.allowVkIntegration === true
  )

// Сверяем владельца из БД и сессию: устаревшие права и вход от чужого имени не подходят.
export const canUseRadist = (context, access) =>
  Boolean(
    context?.tenantId &&
    radistOwner(context.session?.user, context.tenantId) &&
    radistOwner(context.user, context.tenantId) &&
    context.session.user.role === context.user.role &&
    context.user.role === access?.user?.role &&
    hasRadistAccess(access?.user, access, context.tenantId)
  )

const labels = new Map([
  ['max_personal', 'МАКС'], ['vk_direct', 'ВК'], ['telegram', 'Телеграм'],
  ['whatsapp', 'WhatsApp'], ['avito', 'Авито'],
])
export const radistKinds = [...labels.keys()]
export const radistLabel = (kind) => labels.get(kind) || ''
