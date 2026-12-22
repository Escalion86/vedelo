const BRANDS = {
  avito: ['avito', 'Авито'],
  max_personal: ['max', 'МАКС'],
  vk_direct: ['vk', 'ВКонтакте'],
  vk: ['vk', 'ВКонтакте'],
  telegram: ['telegram', 'Телеграм'],
  whatsapp: ['whatsapp', 'WhatsApp'],
}

export const conversationKey = (row) => `${row.provider}:${row._id}`
export const messageThreadKey = (row) => `${row.provider}:${row.conversationId}`
export const canReplyTo = (row) => !row.archived && row.canReply !== false
export const isAvitoConversation = (row) => row.provider === 'avito' ||
  (row.provider === 'radist' && row.kind === 'avito')

export const messagesForThreads = (rows, threads) => {
  const keys = new Set(threads.map(conversationKey))
  return rows.filter((row) => keys.has(messageThreadKey(row)))
}

// Привязка к источнику не зависит от названия аккаунта или мессенджера.
const sourceKey = (kind, id) => JSON.stringify(['radist', kind, String(id)])

export function channelOptions(conversations, sources) {
  const bySource = new Map(sources.map((source) => [sourceKey(source.kind, source.id), source]))
  const existing = new Set()
  const options = conversations.map((conversation) => {
    const { provider, kind, source, itemTitle, archived, providerLabel } = conversation
    const [icon, brand] = BRANDS[provider === 'radist' ? kind : provider] || ['chat', providerLabel || 'Чат']
    const identity = provider === 'radist' ? sourceKey(kind, source) : null
    if (identity) existing.add(identity)
    return {
      key: conversationKey(conversation), icon, conversation,
      label: `${brand}${itemTitle ? ` — ${itemTitle}` : ''}${archived ? ' · архив' : ''}`,
      account: bySource.get(identity)?.name || (providerLabel?.includes(' · ') ? providerLabel.split(' · ').slice(1).join(' · ') : ''),
      sourceId: provider === 'radist' ? source : null,
    }
  })
  for (const source of sources) {
    if (!source.allowReply || source.kind === 'avito' || !source.targets?.length || existing.has(sourceKey(source.kind, source.id))) continue
    const [icon, label] = BRANDS[source.kind]
    options.push({ key: `start:${source.kind}:${source.id}`, icon, label, account: source.name, sourceId: source.id, source, targets: source.targets })
  }
  const duplicateLabels = (list) => {
    const counts = new Map()
    for (const { label } of list) counts.set(label, (counts.get(label) || 0) + 1)
    return counts
  }
  const baseLabels = duplicateLabels(options)
  for (const option of options) {
    if (baseLabels.get(option.label) > 1 && option.account) option.label += ` · ${option.account}`
  }
  const accountLabels = duplicateLabels(options)
  for (const option of options) {
    if (accountLabels.get(option.label) > 1 && option.sourceId != null) option.label += ` · аккаунт №${option.sourceId}`
  }
  const sourceLabels = duplicateLabels(options)
  for (const option of options) {
    if (sourceLabels.get(option.label) > 1 && option.conversation) {
      const id = option.conversation._id
      // Короткий идентификатор различает одинаковые заголовки при любой сортировке.
      const suffix = id.slice(-6)
      const collision = options.some((other) => other !== option && other.conversation?._id.slice(-6) === suffix)
      option.label += ` · ${collision ? option.key : `№${suffix}`}`
    }
  }
  return options
}
