// Эксперимент доступен только разработчику в собственном кабинете.
export const radistOwner = (user, tenantId = user?.tenantId || user?._id) =>
  Boolean(
    tenantId &&
    user?._id &&
    user.role === 'dev' &&
    !user.archive &&
    !user.impersonation?.active &&
    String(user._id) === String(tenantId) &&
    String(user.tenantId || user._id) === String(tenantId)
  )

// Сверяем владельца из БД и сессию: устаревшие права и вход от чужого имени не подходят.
export const canUseRadist = (context, access) =>
  Boolean(
    context?.tenantId &&
    radistOwner(context.session?.user, context.tenantId) &&
    radistOwner(context.user, context.tenantId) &&
    radistOwner(access?.user, context.tenantId)
  )

const labels = new Map([
  ['max_personal', 'МАКС'], ['vk_direct', 'ВК'], ['telegram', 'Телеграм'],
  ['whatsapp', 'WhatsApp'], ['avito', 'Авито'],
])
export const radistKinds = [...labels.keys()]
export const radistLabel = (kind) => labels.get(kind) || ''
