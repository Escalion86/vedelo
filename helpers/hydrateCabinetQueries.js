import { queryKeys } from './queryKeys'

// Заполняем только отсутствующий кэш. SSR-переход не отменяет клиентскую
// правку и не подменяет успешный GET пустыми значениями нормализатора.
export const hydrateCabinetQueries = (client, props) => {
  const seed = (key, value) => {
    if (value !== undefined && client.getQueryData(key) === undefined) client.setQueryData(key, value)
  }
  if (props.loggedUser) seed(queryKeys.loggedUser, props.loggedUser)
  if (props.error && Object.keys(props.error).length) return
  const scope = props.eventsPaging?.scope
  if (props.eventsLoaded === true && ['all', 'upcoming', 'past'].includes(scope) && Array.isArray(props.events)) {
    seed(queryKeys.events({ scope }), { data: props.events, meta: props.eventsPaging })
  }
  if (Array.isArray(props.clients)) seed(queryKeys.clients(), props.clients)
  // transactionsComplete — единственный старый достоверный признак успеха.
  if (props.transactionsComplete === true && Array.isArray(props.transactions)) {
    seed(queryKeys.transactionsList, props.transactions)
  }
  // Дополнительные признаки необязательны: без них делаем подтверждённый GET.
  for (const name of ['services', 'users', 'serviceGroups']) {
    if (props[`${name}Complete`] === true && Array.isArray(props[name])) seed(queryKeys[name](), props[name])
  }
  if (Array.isArray(props.tariffs)) seed(queryKeys.tariffs(), props.tariffs)
  if (Array.isArray(props.users)) props.users.forEach(user => {
    if (user?._id) seed(queryKeys.user(user._id), user)
  })
  if (Array.isArray(props.news)) seed(['news', { scope: 'published' }], props.news)
  if (props.siteSettings && Object.keys(props.siteSettings).length) seed(queryKeys.siteSettings, props.siteSettings)
  // Статистика/экспорт никогда не собираются из SSR: это иной полный DTO.
}
