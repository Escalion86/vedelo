import { randomUUID } from 'node:crypto'

// Общий арбитраж обычных операций и бюджета этапа импорта.
// Один документ на кабинет и месяц. Срока жизни нет: неизвестный исход
// требует явной сверки, а не автоматического снятия резерва.
export const acquireIncludedReservation = async (collection, { tenantId, month, operationId }) => {
  const tenant = String(tenantId || '')
  const operation = String(operationId || '')
  if (!tenant || !operation || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    throw new Error('Invalid included reservation identity')
  const reservation = { _id: JSON.stringify([tenant, month]), tenantId: tenant, month, operationId: operation, token: randomUUID(), createdAt: new Date() }
  try {
    await collection.insertOne(reservation)
    return reservation
  } catch (error) {
    if (error?.code === 11000) return null
    throw error
  }
}

export const releaseIncludedReservation = async (collection, reservation) => {
  if (!reservation?._id || !reservation?.tenantId || !reservation?.token || !reservation?.operationId)
    throw new Error('Invalid included reservation owner')
  const result = await collection.deleteOne({ _id: reservation._id, tenantId: reservation.tenantId, operationId: reservation.operationId, token: reservation.token })
  return result.deletedCount === 1
}
