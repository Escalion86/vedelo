import { useEffect, useState } from 'react'
import { randomUUID } from 'expo-crypto'
import { z } from 'zod'
import { getAuthSessionEpoch } from '../../shared/auth/tokenStore'
import { localDataEpoch } from '../../shared/storage/localEntityCoordination'
import { TRANSACTION_CATEGORIES } from '../../shared/domain/finance'

const contact = z.union([z.string(), z.number()]).nullish().transform(value => value == null ? '' : String(value))
const date = z.string().datetime({ offset: true })
const recordSchema = z.discriminatedUnion('entity', [
  z.object({ entity: z.literal('client'), fields: z.object({
    firstName: z.string().trim().min(1).max(300), secondName: contact, thirdName: contact, phone: contact, whatsapp: contact,
    viber: contact, telegram: contact, email: contact, instagram: contact, vk: contact, comment: contact,
    telegramPhone: contact, max: contact, town: contact,
    preferredContactChannel: z.enum(['phone', 'telegram', 'whatsapp', 'max', 'vk', 'avito', 'other', '']).default(''),
  }) }),
  z.object({ entity: z.literal('personalItem'), fields: z.object({
    kind: z.enum(['task', 'event']), title: z.string().trim().min(1).max(200), description: z.string().max(5000).default(''),
    startAt: date.nullable().default(null), endAt: date.nullable().default(null), remindAt: date.nullable().default(null),
  }).refine(item => item.kind !== 'event' || item.startAt !== null) }),
  z.object({ entity: z.literal('transaction'), fields: z.object({
    amount: z.number().positive(), type: z.enum(['income', 'expense']), date,
    category: z.string(), paymentMethod: z.enum(['transfer', 'account', 'cash', 'barter', 'obligation']),
    comment: z.string().nullish(),
  }).refine(item => TRANSACTION_CATEGORIES.some(category => category.value === item.category &&
    (category.type === 'both' || category.type === item.type))) }),
])

type RecordDraft = z.infer<typeof recordSchema>
type Entity = RecordDraft['entity']
type Pending = { id: string; auth: number; epoch: number; record: RecordDraft }
let pending: Pending | null = null
let expiry: ReturnType<typeof setTimeout> | null = null
const clear = () => {
  pending = null
  if (expiry) clearTimeout(expiry)
  expiry = null
}
const inScope = (item: Pending) => item.auth === getAuthSessionEpoch() && item.epoch === localDataEpoch()
const paths = { client: '/clients/edit/[id]', transaction: '/finance/edit/[id]', personalItem: '/tasks/[id]' } as const

// Only an opaque, one-use reference travels through the navigation history.
export const prepareAiRecordRoute = (value: unknown) => {
  const record = recordSchema.parse(value)
  clear()
  const id = randomUUID()
  pending = { id, record, auth: getAuthSessionEpoch(), epoch: localDataEpoch() }
  expiry = setTimeout(clear, 60_000)
  return { pathname: paths[record.entity], params: { id: 'new', aiRecord: id } }
}

export function useAiRecordDraft<T extends Entity>(id: string | undefined, entity: T) {
  const [item] = useState(() => pending && id === pending.id && pending.record.entity === entity && inScope(pending) ? pending : null)
  useEffect(() => { if (pending && (pending === item || !inScope(pending))) clear() }, [item])
  const current = () => !id ? !item : !!item && id === item.id && inScope(item)
  const fields = item?.record.fields as Extract<RecordDraft, { entity: T }>['fields'] | undefined
  return { fields, current }
}

export const unavailableAiDraft = 'Черновик недоступен. Откройте помощника заново.'
export const checkAiDraft = 'ИИ заполнил поля. Проверьте их перед сохранением.'
