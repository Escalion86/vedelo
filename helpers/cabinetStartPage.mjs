// Общий каталог основной навигации Web/PWA, без клиентских зависимостей.
export const mainRoutes = (terms) => [
  ['attention', 'star', 'Важное'],
  ['eventsUpcoming', 'work', terms.pluralCapitalized],
  ['eventsUpcoming?view=calendar', 'date', 'Календарь'],
  ['tasks', 'task', 'Задачи'],
  ['clients', 'people', 'Клиенты'],
  ['transactions', 'wallet', 'Транзакции'],
  ['statistics', 'chart', 'Статистика'],
  ['history', 'history', 'История действий'],
]

const startKey = (route) =>
  route === 'eventsUpcoming?view=calendar' ? 'calendar' : route

export const cabinetStartOptions = (terms) =>
  mainRoutes(terms).map(([route, , name]) => ({ value: startKey(route), name }))

export const normalizeCabinetStartPage = (value) =>
  mainRoutes({}).some(([route]) => startKey(route) === value)
    ? value
    : 'attention'

export const cabinetStartPath = (value) => {
  const key = normalizeCabinetStartPage(value)
  const [route] = mainRoutes({}).find(([route]) => startKey(route) === key)
  return `/cabinet/${route}`
}

export const getCabinetStartCookieName = (user) => {
  const id = user?._id
  const tenant = user?.tenantId || id
  // Идентификаторы не должны создавать разделители или атрибуты cookie.
  const valid = (value) =>
    typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
  return valid(id) && valid(tenant) ? `vedelo.start.${tenant}.${id}` : null
}

export const readCabinetStartCookie = (header, name) => {
  if (!name) return 'attention'
  const item = header.split(';').find((part) => part.trim().startsWith(`${name}=`))
  return normalizeCabinetStartPage(item?.trim().slice(name.length + 1))
}

export const cabinetStartCookie = (name, value, secure) =>
  `${name}=${normalizeCabinetStartPage(value)}; Path=/cabinet; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}`
