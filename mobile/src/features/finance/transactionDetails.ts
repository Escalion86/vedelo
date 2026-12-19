import { isAllocationSynced } from '../../shared/domain/transactionAllocations'
import type { Client, Event, Transaction } from '../../shared/domain/types'
import { clientName } from '../clients/clientList'

export const MAX_PURPOSE_LENGTH = 80
export const partyLabel = (type: Transaction['type']) => type === 'income' ? 'Кто заплатил' : 'Кому заплатили'
export const partyName = (client: Client) => {
  const name = clientName(client)
  return name === 'Без имени' && client.phone ? String(client.phone) : name
}

export function paymentParties(event: Event | undefined, clients: Client[], source: Transaction | null) {
  const savedId = source?.eventId === event?._id ? source?.partyClientId : null
  const contacts = new Map<string, { id: string; name: string; role: string; disabled: boolean }>()
  const add = (id: string, role: string) => {
    if (contacts.has(id)) return
    const client = clients.find(item => item._id === id)
    const primary = !id || id === event?.clientId
    const saved = id === savedId
    contacts.set(id, {
      id, role,
      name: client ? partyName(client) : !id ? 'Без указания участника' : saved ? 'Сохранённый контакт' : 'Контакт недоступен',
      // Прежняя связь допустима даже после удаления контакта из списка работы.
      disabled: !primary && !saved && (!isAllocationSynced(event) || !isAllocationSynced(client)),
    })
  }
  if (event) {
    add(event.clientId || '', event.clientId ? 'Основной клиент' : '')
    for (const contact of event.otherContacts ?? []) {
      if (contact?.clientId) add(contact.clientId, contact.comment?.trim() || 'Дополнительный контакт')
    }
  }
  if (savedId) add(savedId, 'Ранее указан в операции')
  return [...contacts.values()]
}

export function paymentDetails(
  supported: boolean,
  source: Transaction | null,
  values: { partyClientId: string; customPurpose: string; category: string },
  split: boolean,
) {
  if (!supported) return {}
  const partyClientId = split ? null : values.partyClientId || null
  const customPurpose = !split && values.category === 'other' ? values.customPurpose.trim() : ''
  return {
    ...(partyClientId || source?.partyClientId ? { partyClientId } : {}),
    ...(customPurpose || source?.customPurpose ? { customPurpose } : {}),
  }
}
