import { NextResponse } from 'next/server'
import Clients from '@models/Clients'
import Events from '@models/Events'
import Services from '@models/Services'
import Transactions from '@models/Transactions'
import { transactionEventFilter, transactionsForStatistics } from '@helpers/transactionAllocations.mjs'
import dbConnect from '@server/dbConnect'
import { statisticsResponse } from '@server/statisticsResponse.mjs'
import getRequestContext from '@server/getRequestContext'
import getUserTariffAccess from '@server/getUserTariffAccess'

const EVENT_STATUSES = new Set([
  'all',
  'draft',
  'active',
  'finished',
  'closed',
  'canceled',
])

const parseYear = (value) => {
  const year = Number(value)
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null
  return year
}

const isValidDate = (value) => {
  if (!value) return false
  const date = new Date(value)
  return !Number.isNaN(date.getTime())
}

const getEventComputedStatus = (event) => {
  if (!event) return 'active'
  if (event.status === 'draft') return 'draft'
  if (event.status === 'canceled') return 'canceled'
  if (event.status === 'closed') return 'closed'

  const dateRaw = event.dateEnd ?? event.eventDate
  if (!isValidDate(dateRaw)) return event.status || 'active'

  return new Date(dateRaw).getTime() < Date.now() ? 'finished' : 'active'
}

const buildEventQuery = ({ tenantId, year, town, status }) => {
  const conditions = [{ tenantId }]
  // Эти статусы не зависят от дат; вычисляемые active/finished оставляем JS.
  if (['draft', 'closed', 'canceled'].includes(status)) conditions.push({ status })
  if (year) {
    conditions.push({
      eventDate: {
        $gte: new Date(year, 0, 1),
        $lt: new Date(year + 1, 0, 1),
      },
    })
  }
  if (town) conditions.push({ 'address.town': town })
  return conditions.length === 1 ? conditions[0] : { $and: conditions }
}

export const GET = async (req) => {
  try {
    const { tenantId, user } = await getRequestContext(req)
    if (!tenantId || !user?._id) {
      return NextResponse.json(
        { success: false, error: 'Не авторизован' },
        { status: 401 }
      )
    }

    const access = await getUserTariffAccess(tenantId)
    if (!access?.allowStatistics) {
      return NextResponse.json(
        { success: false, error: 'Статистика недоступна на текущем тарифе' },
        { status: 403 }
      )
    }

    await dbConnect()

    const { searchParams } = new URL(req.url)
    const year = parseYear(searchParams.get('year'))
    const town = (searchParams.get('town') || '').trim()
    const statusRaw = searchParams.get('status') || 'all'
    const status = EVENT_STATUSES.has(statusRaw) ? statusRaw : 'all'

    const [eventsSource, clients, services] = await Promise.all([
      Events.find(buildEventQuery({ tenantId, year, town, status }))
        .sort({ eventDate: -1, createdAt: -1 })
        .lean(),
      Clients.find({ tenantId }).sort({ firstName: 1 }).lean(),
      Services.find({ tenantId }).sort({ title: 1 }).lean(),
    ])

    const events =
      status === 'all'
        ? eventsSource
        : eventsSource.filter((event) => getEventComputedStatus(event) === status)

    const eventIds = events.map((event) => String(event._id)).filter(Boolean)
    const transactionConditions = []
    if (eventIds.length > 0) {
      transactionConditions.push(...transactionEventFilter({ $in: eventIds }).$or)
    }
    if (!town) {
      const unlinkedQuery = {
        eventId: null,
        'allocations.0': { $exists: false },
      }
      if (year) {
        unlinkedQuery.date = {
          $gte: new Date(year, 0, 1),
          $lt: new Date(year + 1, 0, 1),
        }
      }
      transactionConditions.push(unlinkedQuery)
    }
    const transactions =
      transactionConditions.length > 0
        ? await Transactions.find({
            tenantId,
            $or: transactionConditions,
          })
            .sort({ date: -1, createdAt: -1 })
            .lean()
        : []

    return statisticsResponse(
      {
        success: true,
        data: {
          events,
          clients,
          services,
          // Статистика не является полным журналом: экспорт читает его отдельно.
          transactions: year || town || status !== 'all'
            ? transactionsForStatistics(transactions, eventIds)
            : transactions,
          filters: { year, town, status },
        },
      },
      req.headers?.get('accept-encoding') || ''
    )
  } catch (error) {
    console.log('Statistics GET error', error)
    return NextResponse.json(
      { success: false, error: 'Не удалось загрузить статистику' },
      { status: 500 }
    )
  }
}
