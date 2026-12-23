import Transactions from '@models/Transactions'

export const isContractPaymentSlotConflict = error =>
  error.code === 11000 && Boolean(error.keyPattern?.['aiEditRemainder.sequence'])

// A split payment claims a slot for each work in the same MongoDB insert.
// Find the maximum per work, not the maximum of all slots in a split row.
export async function nextContractPaymentSlots(tenantId, ids) {
  await Transactions.init()
  const eventIds = ids.map(id => Transactions.schema.path('eventId').cast(id))
  const workFilter = { 'aiEditRemainder.eventId': { $in: eventIds } }
  const latest = await Transactions.aggregate([
    { $match: { tenantId: Transactions.schema.path('tenantId').cast(tenantId),
      ...workFilter, 'aiEditRemainder.sequence': { $exists: true } } },
    { $unwind: '$aiEditRemainder' },
    { $match: workFilter },
    { $group: { _id: '$aiEditRemainder.eventId', sequence: { $max: '$aiEditRemainder.sequence' } } },
  ])
  const previous = new Map(latest.map(({ _id, sequence }) => [String(_id), sequence]))
  return eventIds.map(eventId => ({ eventId, sequence: (previous.get(String(eventId)) ?? 0) + 1 }))
}

// A manual collision can move to the next slot unless a confirmed AI full
// payment won on any of the works involved. Do not silently add an overpayment.
export const hasConcurrentAiFullPayment = (tenantId, slots) => Transactions.exists({
  tenantId, aiEditPaymentFingerprint: { $exists: true },
  $or: slots.map(({ eventId, sequence }) => ({
    aiEditRemainder: { $elemMatch: { eventId, sequence: { $gte: sequence } } },
  })),
})
