// clientId по-прежнему связывает операцию с основным клиентом работы.
// partyClientId нужен только для дополнительного участника разовой операции.
export async function transactionParticipant({
  tenantId, body, existing, event, split, category, clients,
}) {
  const fields = {}
  const invalid = (error) => ({ status: 400, error })
  const hasPurpose = Object.hasOwn(body, 'customPurpose')
  const hasParty = Object.hasOwn(body, 'partyClientId')
  const previous = existing?.partyClientId?.toString()
  if (hasPurpose) {
    if (body.customPurpose != null && typeof body.customPurpose !== 'string')
      return invalid('Укажите назначение текстом')
    const text = body.customPurpose?.trim() || ''
    if (text.length > 80) return invalid('Назначение должно быть не длиннее 80 символов')
    if (text && (category !== 'other' || split))
      return invalid('Свободное назначение доступно только для категории «Другое»')
    fields.customPurpose = text
  } else if (existing?.customPurpose && (category !== 'other' || split)) {
    fields.customPurpose = ''
  }
  const sameWork = !split && event && String(existing?.eventId) === String(event._id)
  if (!hasParty) {
    if (previous && !sameWork) fields.partyClientId = null
    return { fields }
  }
  const id = body.partyClientId
  if (id === null || id === '') return { fields: { ...fields, partyClientId: null } }
  if (typeof id !== 'string' || !/^[0-9a-f]{24}$/i.test(id))
    return invalid('Выберите контакт из списка')
  if (!tenantId || !event || split || String(event.tenantId) !== String(tenantId))
    return invalid('Выберите одну работу для связи с контактом')
  if (sameWork && previous === id) return { fields }
  if (String(event.clientId) === id) return { fields: { ...fields, partyClientId: null } }
  const linked = event.otherContacts?.some((contact) => String(contact?.clientId) === id)
  if (!linked || !(await clients.exists({ _id: id, tenantId })))
    return invalid('Контакт недоступен. Выберите участника этой работы.')
  return { fields: { ...fields, partyClientId: id } }
}
