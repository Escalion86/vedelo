import Clients from '@models/Clients'
import { withEventImportantNote } from '@helpers/eventImportantNote.mjs'
import Events from '@models/Events'
import MobileSyncTombstones from '@models/MobileSyncTombstones'
import PersonalItems from '@models/PersonalItems'
import ServiceGroups from '@models/ServiceGroups'
import Services from '@models/Services'
import Transactions from '@models/Transactions'
import { hasCallCoachAccess } from '@server/callCoachAccess'
import dbConnect from '@server/dbConnect'
import getRequestContext from '@server/getRequestContext'
import { personalItemDto } from '@server/personalItems'
import { mobileError, mobileSuccess } from '@server/mobile/routeHelpers'
import {
  advanceSyncPosition,
  buildSyncPageQuery,
  encodeSyncCursor,
  parseSyncCursor,
} from '@server/mobile/syncCursor'

const MAX_ITEMS_PER_ENTITY = 2000

export const GET = async (req) => {
  const context = await getRequestContext(req)
  if (!context.user?._id || !context.tenantId) {
    return mobileError('UNAUTHORIZED', 'Не авторизован', 401)
  }

  await dbConnect()
  const url = new URL(req.url)
  const withPersonalItems = url.searchParams.get('personalItems') === '1'
  const serverTime = new Date()
  const cursor = parseSyncCursor(url.searchParams.get('cursor'), serverTime)
  const entityQuery = (stream) => buildSyncPageQuery({
    tenantId: context.tenantId,
    position: cursor.positions[stream],
    upperBound: cursor.upperBound,
    dateField: 'updatedAt',
  })
  const tombstoneQuery = buildSyncPageQuery({
    tenantId: context.tenantId,
    position: cursor.positions.tombstones,
    upperBound: cursor.upperBound,
    dateField: 'deletedAt',
  })

  const limit = MAX_ITEMS_PER_ENTITY + 1
  // После потери ответа push локальная копия остаётся до получения
  // подтверждения. Не показываем тот же перевод второй раз при pull.
  const pendingIds = (req.headers.get('x-pending-allocation-ids') || '')
    .split(',').slice(0, 100).filter(id => /^[a-f\d-]{36}$/i.test(id))
  const transactionQuery = entityQuery('transactions')
  if (pendingIds.length) {
    transactionQuery.$nor = [{
      'creationRequest.userId': String(context.user._id),
      'creationRequest.requestId': { $in: pendingIds },
    }]
  }
  const [eventRows, clientRows, transactionRows, serviceRows, groupRows, tombstoneRows, personalRows] =
    await Promise.all([
      Events.find(entityQuery('events')).sort({ updatedAt: 1, _id: 1 }).limit(limit).lean(),
      Clients.find(entityQuery('clients')).sort({ updatedAt: 1, _id: 1 }).limit(limit).lean(),
      Transactions.find(transactionQuery)
        .sort({ updatedAt: 1, _id: 1 })
        .limit(limit)
        .lean(),
      Services.find(entityQuery('services')).sort({ updatedAt: 1, _id: 1 }).limit(limit).lean(),
      ServiceGroups.find(entityQuery('serviceGroups'))
        .sort({ updatedAt: 1, _id: 1 })
        .limit(limit)
        .lean(),
      MobileSyncTombstones.find(tombstoneQuery)
        .sort({ deletedAt: 1, _id: 1 })
        .limit(limit)
        .lean(),
      // Private deletions share the owner's stream, never the tenant-wide tombstones.
      withPersonalItems
        ? PersonalItems.find({ ...entityQuery('personalItems'), ownerUserId: context.user._id })
            .sort({ updatedAt: 1, _id: 1 }).limit(limit).lean()
        : [],
    ])

  const events = eventRows.slice(0, MAX_ITEMS_PER_ENTITY).map(withEventImportantNote)
  const clients = clientRows.slice(0, MAX_ITEMS_PER_ENTITY)
  const transactions = transactionRows.slice(0, MAX_ITEMS_PER_ENTITY)
  const services = serviceRows.slice(0, MAX_ITEMS_PER_ENTITY)
  const serviceGroups = groupRows.slice(0, MAX_ITEMS_PER_ENTITY)
  const tombstones = tombstoneRows.slice(0, MAX_ITEMS_PER_ENTITY)
  const personalItems = personalRows.slice(0, MAX_ITEMS_PER_ENTITY)
  const hasMore = [eventRows, clientRows, transactionRows, serviceRows, groupRows, tombstoneRows, personalRows]
    .some((items) => items.length > MAX_ITEMS_PER_ENTITY)
  const positions = {
    personalItems: advanceSyncPosition(personalItems, 'updatedAt', cursor.positions.personalItems),
    events: advanceSyncPosition(events, 'updatedAt', cursor.positions.events),
    clients: advanceSyncPosition(clients, 'updatedAt', cursor.positions.clients),
    transactions: advanceSyncPosition(
      transactions,
      'updatedAt',
      cursor.positions.transactions
    ),
    services: advanceSyncPosition(services, 'updatedAt', cursor.positions.services),
    serviceGroups: advanceSyncPosition(
      serviceGroups,
      'updatedAt',
      cursor.positions.serviceGroups
    ),
    tombstones: advanceSyncPosition(
      tombstones,
      'deletedAt',
      cursor.positions.tombstones
    ),
  }

  const entities = { events, clients, transactions, services, serviceGroups }
  if (withPersonalItems) {
    entities.personalItems = personalItems.filter(item => !item.deletedAt).map(personalItemDto)
    for (const item of personalItems) {
      if (item.deletedAt) {
        tombstones.push({
          entityType: 'personalItems',
          entityId: item._id,
          version: item.syncVersion,
          deletedAt: item.deletedAt,
        })
      }
    }
  }

  return mobileSuccess({
    cursor: hasMore
      ? encodeSyncCursor({ upperBound: cursor.upperBound, positions })
      : cursor.upperBound.toISOString(),
    hasMore,
    ...(!hasMore && {
      access: { allowCallCoach: await hasCallCoachAccess(context.user, context.tenantId) },
    }),
    entities,
    tombstones: tombstones.map((item) => ({
      entityType: item.entityType,
      entityId: item.entityId,
      version: item.version,
      deletedAt: item.deletedAt,
    })),
  })
}
