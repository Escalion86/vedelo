// Версионируем по метке: старые уведомления без неё не участвуют в сверке.
export const RADIST_MAX_PUSH_TYPE = 'vedelo_radist_max_message'
export const RADIST_MAX_PUSH_IDS_HEADER = 'X-Vedelo-Radist-Max-Push-Ids'
export const RADIST_MAX_PUSH_IDS_LIMIT = 32

export const isRadistMaxPushId = (id) =>
  typeof id === 'string' && id.length === 24 && /^[a-f0-9]+$/.test(id)

export const parseRadistMaxPushIds = (header) => {
  if (!header || header.length > RADIST_MAX_PUSH_IDS_LIMIT * 25 - 1) return []
  const ids = header.split(',')
  if (ids.length > RADIST_MAX_PUSH_IDS_LIMIT || !ids.every(isRadistMaxPushId)) return []
  return [...new Set(ids)]
}
