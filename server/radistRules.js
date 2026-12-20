import { problem } from './radistApi'

export function normalizeRadistRules(input) {
  if (!input || !['personal', 'work'].includes(input.preset))
    throw problem('Выберите режим работы аккаунта.')
  const work = input.preset === 'work'
  const rules = {
    preset: input.preset, autoClient: false, autoLead: false,
    keepUnknown: work, allowReply: true, history: true,
    notify: work ? 'all' : 'clients',
  }
  for (const key of ['autoClient', 'autoLead', 'keepUnknown', 'allowReply', 'history']) {
    if (!Object.hasOwn(input, key)) continue
    if (typeof input[key] !== 'boolean') throw problem('Проверьте правила аккаунта.')
    rules[key] = input[key]
  }
  if (Object.hasOwn(input, 'notify')) {
    if (!['all', 'clients', 'unknown', 'none'].includes(input.notify))
      throw problem('Выберите получателей уведомлений.')
    rules.notify = input.notify
  }
  return rules
}

export const replyAllowed = (source, thread) =>
  Boolean(source?.active && source.rules?.allowReply !== false && thread?.allowReply && thread.status === 'open')

export const sourceLabel = (label, source, sources) =>
  source?.name && sources.filter((s) => s.kind === source.kind).length > 1
    ? `${label} · ${source.name}` : label
