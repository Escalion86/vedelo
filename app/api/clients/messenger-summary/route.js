import { NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { canUseRadist } from '@helpers/radistAccess'
import { channelsFor } from '@server/messengerChannels'
import Calls from '@models/Calls'
import Clients from '@models/Clients'
import Events from '@models/Events'
import getPersonFullName from '@helpers/getPersonFullName'
import {
  filterConversationsByClientIds,
  mergeUnreadConversations,
} from '@helpers/messengerAttention'
import { mergeMessengerUnreadGroups } from '@helpers/messengerUnreadSummary'
import dbConnect from '@server/dbConnect'
import getRequestContext from '@server/getRequestContext'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { hasIntegrationAccess } from '@server/integrationAccess'

const conversationPipeline = (tenantId, provider) => [
  { $match: { tenantId, clientId: { $ne: null } } },
  {
    $group: {
      _id: '$clientId',
      conversationCount: { $sum: 1 },
      ...(provider === 'avito'
        ? {
            pendingEvents: {
              $push: {
                $cond: [
                  {
                    $and: [
                      { $gt: ['$unreadCount', 0] },
                      { $ne: ['$eventId', null] },
                    ],
                  },
                  { eventId: '$eventId', count: '$unreadCount' },
                  '$$REMOVE',
                ],
              },
            },
          }
        : {}),
      unreadCount: {
        $sum:
          provider === 'radist'
            ? { $cond: [{ $eq: ['$status', 'open'] }, '$unreadCount', 0] }
            : { $ifNull: ['$unreadCount', 0] },
      },
    },
  },
]

const callsPipeline = (tenantId) => [
  {
    $match: {
      tenantId,
      provider: { $ne: 'android' },
      linkedClientId: { $ne: null },
    },
  },
  {
    $group: {
      _id: '$linkedClientId',
      conversationCount: { $first: 1 },
      unreadCount: { $first: 0 },
    },
  },
]

const unreadConversationQuery = (tenantId) => ({
  tenantId,
  status: 'open',
  unreadCount: { $gt: 0 },
})

const loadUnreadConversations = (
  Model,
  tenantId,
  { linkedClientsOnly = false } = {}
) =>
  Model.find({
    ...unreadConversationQuery(tenantId),
    ...(linkedClientsOnly ? { clientId: { $ne: null } } : {}),
  })
    .select(
      '_id clientId eventId clientName unreadCount lastMessageText lastMessageAt'
    )
    .sort({ lastMessageAt: -1 })
    .limit(100)
    .lean()

const loadUnreadConversationsForExistingClients = async (Model, tenantId) => {
  const conversations = await loadUnreadConversations(Model, tenantId, {
    linkedClientsOnly: true,
  })
  const clientObjectIds = toObjectIds(
    conversations.map((conversation) => String(conversation?.clientId || ''))
  )
  if (clientObjectIds.length === 0) return []

  const existingClientIds = await Clients.distinct('_id', {
    tenantId,
    _id: { $in: clientObjectIds },
  })
  return filterConversationsByClientIds(conversations, existingClientIds)
}

const toObjectIds = (values) =>
  Array.from(new Set(values.filter(Boolean))).flatMap((value) =>
    mongoose.Types.ObjectId.isValid(value)
      ? [mongoose.Types.ObjectId.createFromHexString(value)]
      : []
  )

const enrichUnreadItems = async ({ tenantObjectId, groups }) => {
  const unreadItems = mergeUnreadConversations(groups)
  if (unreadItems.length === 0) return []

  const clientObjectIds = toObjectIds(unreadItems.map((item) => item.clientId))
  const associatedEventObjectIds = toObjectIds(
    unreadItems.flatMap((item) => item.eventIds)
  )
  const [clients, nearestEvents, associatedEvents] = await Promise.all([
    clientObjectIds.length > 0
      ? Clients.find({
          tenantId: tenantObjectId,
          _id: { $in: clientObjectIds },
        })
          .select('_id firstName secondName thirdName')
          .lean()
      : [],
    clientObjectIds.length > 0
      ? Events.aggregate([
          {
            $match: {
              tenantId: tenantObjectId,
              clientId: { $in: clientObjectIds },
              status: { $nin: ['canceled', 'closed'] },
              eventDate: { $gte: new Date() },
            },
          },
          { $sort: { clientId: 1, eventDate: 1, createdAt: 1 } },
          { $group: { _id: '$clientId', event: { $first: '$$ROOT' } } },
          {
            $project: {
              _id: 0,
              clientId: '$_id',
              event: {
                _id: '$event._id',
                eventType: '$event.eventType',
                eventDate: '$event.eventDate',
                status: '$event.status',
              },
            },
          },
        ])
      : [],
    associatedEventObjectIds.length > 0
      ? Events.find({
          tenantId: tenantObjectId,
          _id: { $in: associatedEventObjectIds },
        })
          .select('_id eventType eventDate status clientId')
          .lean()
      : [],
  ])

  const clientsById = new Map(
    clients.map((client) => [String(client._id), client])
  )
  const nearestByClientId = new Map(
    nearestEvents.map((item) => [String(item.clientId), item.event])
  )
  const eventsById = new Map(
    associatedEvents.map((event) => [String(event._id), event])
  )

  return unreadItems.map((item) => {
    const client = clientsById.get(item.clientId)
    const event =
      nearestByClientId.get(item.clientId) ||
      item.eventIds.map((eventId) => eventsById.get(eventId)).find(Boolean) ||
      null
    return {
      key: item.key,
      clientId: item.clientId,
      clientName: getPersonFullName(client, {
        fallback: item.clientName || 'Клиент',
      }),
      unreadCount: item.unreadCount,
      providers: item.providers,
      lastMessageText: item.lastMessageText,
      lastMessageAt: item.lastMessageAt,
      event: event
        ? {
            _id: String(event._id),
            eventType: event.eventType || '',
            eventDate: event.eventDate || null,
            status: event.status || '',
          }
        : null,
    }
  })
}

export const GET = async (req) => {
  const context = await getRequestContext(req)
  const { tenantId } = context
  if (!tenantId) {
    return NextResponse.json(
      { success: false, error: 'Не авторизован' },
      { status: 401 }
    )
  }

  await dbConnect()
  const access = await getUserTariffAccess(tenantId)
  const tenantObjectId = mongoose.Types.ObjectId.createFromHexString(tenantId)
  const [groups, calls] = await Promise.all([
    Promise.all(
      channelsFor(
        (integration) => hasIntegrationAccess(access, integration),
        canUseRadist(context, access)
      ).map(async ({ provider, Conversations }) => {
        const loadUnread =
          provider === 'telegram' || provider === 'radist'
            ? loadUnreadConversationsForExistingClients
            : loadUnreadConversations
        const [counts, items] = await Promise.all([
          Conversations.aggregate(
            conversationPipeline(tenantObjectId, provider)
          ),
          loadUnread(Conversations, tenantObjectId),
        ])
        return { provider, counts, items }
      })
    ),
    hasIntegrationAccess(access, 'telephony')
      ? Calls.aggregate(callsPipeline(tenantObjectId))
      : [],
  ])
  const unreadItems = await enrichUnreadItems({ tenantObjectId, groups })
  const byClientId = mergeMessengerUnreadGroups([
    ...groups.map((group) => group.counts),
    calls,
  ])
  for (const entry of groups.find((group) => group.provider === 'avito')
    ?.counts || []) {
    const item = byClientId[String(entry._id)]
    if (!item) continue
    item.hasAvito = true
    for (const row of entry.pendingEvents || []) {
      if (!row?.eventId) continue
      const key = String(row.eventId)
      item.avitoUnreadByEventId ??= {}
      item.avitoUnreadByEventId[key] =
        (item.avitoUnreadByEventId[key] || 0) + row.count
    }
  }

  return NextResponse.json(
    {
      success: true,
      data: {
        byClientId,
        unreadItems,
      },
    },
    { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
  )
}
