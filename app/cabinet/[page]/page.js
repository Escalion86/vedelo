import { getServerSession } from 'next-auth'
import { redirect } from 'next/navigation'
import CabinetPage from './cabinet'
import { pages } from '@helpers/constants'
import fetchProps from '@server/fetchProps'
import getTenantContext from '@server/getTenantContext'
import authOptions from '../../api/auth/[...nextauth]/_options'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Кабинет Ведело',
  robots: {
    index: false,
    follow: false,
  },
}

const normalizeCabinetProps = (input, sessionUser, page) => {
  const source = input && typeof input === 'object' ? input : {}
  return {
    loggedUser:
      source.loggedUser || sessionUser
        ? {
            ...(source.loggedUser ?? sessionUser),
            impersonation: sessionUser?.impersonation ?? null,
          }
        : null,
    clients: Array.isArray(source.clients) ? source.clients : null,
    events: Array.isArray(source.events) ? source.events : [],
    eventsLoaded: source.eventsLoaded === true && Array.isArray(source.events),
    eventsPaging:
      source.eventsPaging && typeof source.eventsPaging === 'object'
        ? source.eventsPaging
        : {
            scope: page === 'eventsPast' ? 'past' : 'all',
            hasMore: false,
            nextBefore: null,
            limit: 0,
            totalCount: 0,
          },
    siteSettings:
      source.siteSettings && typeof source.siteSettings === 'object'
        ? source.siteSettings
        : {},
    transactions: Array.isArray(source.transactions) ? source.transactions : [],
    transactionsComplete:
      source.transactionsComplete === true && Array.isArray(source.transactions),
    news: Array.isArray(source.news) ? source.news : [],
    services: Array.isArray(source.services) ? source.services : [],
    servicesComplete: source.servicesComplete === true && Array.isArray(source.services),
    usersComplete: source.usersComplete === true && Array.isArray(source.users),
    serviceGroupsComplete: source.serviceGroupsComplete === true && Array.isArray(source.serviceGroups),
    serviceGroups: Array.isArray(source.serviceGroups) ? source.serviceGroups : [],
    tariffs: Array.isArray(source.tariffs) ? source.tariffs : [],
    users: Array.isArray(source.users) ? source.users : [],
    serverSettings:
      source.serverSettings && typeof source.serverSettings === 'object'
        ? source.serverSettings
        : { dateTime: new Date() },
    error: source.error ?? null,
  }
}

export default async function Cabinet({ params, searchParams }) {
  let session = null

  try {
    session = await getServerSession(authOptions)
  } catch (error) {
    console.error('Ошибка получения сессии в /cabinet/[page]', error)
  }

  const resolvedParams = await params

  const page =
    typeof resolvedParams?.page === 'string'
      ? resolvedParams.page
      : 'eventsUpcoming'
  if (page === 'requests') return redirect('/cabinet/eventsUpcoming')
  // «События клиентов» переехали в раздел «Важное»
  if (page === 'clientEvents') return redirect('/cabinet/attention')

  if (!session) return redirect('/login')
  if (page === 'documents' && (await searchParams)?.section === 'proposals')
    return redirect('/cabinet/proposals')
  if (page === 'export') return redirect('/cabinet/import?tab=export')

  const allowedRoles = pages.find((item) => item.href === page)?.accessRoles
  let cabinetUser = session.user
  if (allowedRoles) {
    // У прямой ссылки те же ограничения, что у пункта меню. Роль могла
    // измениться после входа, поэтому проверяем её до запроса данных страницы.
    const { user, tenantId } = await getTenantContext()
    if (!tenantId || !allowedRoles.includes(user?.role)) {
      return redirect('/cabinet/attention')
    }
    cabinetUser = { ...session.user, role: user.role, tenantId }
  }

  let fetchedProps = null
  try {
    fetchedProps = await fetchProps(cabinetUser, page)
  } catch (error) {
    console.error('Ошибка загрузки данных в /cabinet/[page]', {
      page,
      userId: session?.user?._id ?? null,
      tenantId: session?.user?.tenantId ?? null,
      error: {
        name: error?.name,
        message: error?.message,
        stack: error?.stack,
      },
    })
    fetchedProps = { error: { message: 'fetchProps failed' } }
  }

  if (fetchedProps?.error) {
    console.error('Cabinet props degraded', {
      page,
      userId: session?.user?._id ?? null,
      tenantId: session?.user?.tenantId ?? null,
      error: fetchedProps.error,
    })
  }

  const safeProps = normalizeCabinetProps(fetchedProps, cabinetUser, page)

  return <CabinetPage {...safeProps} page={page} />
}
