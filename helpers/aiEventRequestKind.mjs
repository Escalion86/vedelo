import { fullPaymentIntent, parseAiTransactionRequest, refusesPaymentCommand } from './aiTransactionRequest.mjs'

export const aiIntentQuestion = 'Уточните, что нужно сделать: создать новую запись, изменить существующую или получить справку? Для изменения укажите клиента, дату или название.'
export const aiReadOnlyQuestion = 'Записи не изменены. Можно спросить об оплатах по конкретной работе или об остатке за месяц.'

const originalRequest = text => text.split('\nВопрос помощника:')[0].trim().toLowerCase()

export function asksAboutPayments(text) {
  const phrase = originalRequest(text)
  return /^(?:(?:подскажи|пожалуйста|скажи)[, ]+)*(?:сколько|како[йяе]|покажи|посчитай|назови|что с)(?!\p{L})/u.test(phrase) &&
    /(?:опла[тч]|остал[ои]сь|остат[оа]к|долг|задолж|долж[не]|прибыл|расход|доход|получил|заработ|баланс|плат[её]ж)/u.test(phrase)
}

// Separate drafts are offered only for explicit commands outside an event.
// The caller chooses the form. A response from the model cannot change it.
export function aiAssistantTarget(text) {
  const phrase = originalRequest(text).replace(/^(?:(?:пожалуйста|подскажи|давай)[, ]+)+/u, '')
  if (asksAboutPayments(phrase)) return { summary: true }
  const create = /^(?:создай(?:те)?|создать|добавь(?:те)?|заведи(?:те)?|запиши(?:те)?|назначь(?:те)?|поставь(?:те)?|запланируй(?:те)?|оформи(?:те)?)\s+(?:мне\s+)?(?:(?:нов\p{L}+|личн\p{L}+)\s+)?/u
  const object = create.test(phrase) ? phrase.replace(create, '') : ''
  const client = /^клиент(?:а|ку)(?!\p{L})/u.test(object)
  const appointment = /^(?:встречу|событие)(?!\p{L})/u.test(object)
  const task = /^(?:задачу|напоминание)(?!\p{L})/u.test(object) || /^напомни(?:те)?(?!\p{L})/u.test(phrase)
  const payment = parseAiTransactionRequest(text)
  const linked = /(?:^|[^\p{L}])(?:мероприяти|заказ(?!чик)|заявк|свадьб|юбиле|корпоратив)/u.test(phrase)
  const anotherCommand = /(?:[,.]\s*|\s+и\s+)(?:создай|добавь|заведи|поставь|назначь|напомни|запиши|внеси|перенеси)(?!\p{L})/u.test(phrase)
  if ((client && (linked || anotherCommand)) || ((appointment || task) && anotherCommand && !linked))
    return { question: 'Создание нескольких связанных записей пока недоступно. Разделите запрос на отдельные действия.' }
  if (client) return { entity: 'client' }
  if (appointment || task)
    return linked ? { linked: true } : { entity: 'personalItem', kind: appointment ? 'event' : 'task' }
  if (payment.requested && (!linked || /без (?:привязки|мероприятия|заказа)/u.test(phrase))) {
    if (/\nУточнение:\s*[^\n]*(?:мероприяти|заказ|заявк|свадьб|юбиле|корпоратив)/iu.test(text))
      return { linked: true }
    if (payment.count > 1 || payment.items.length > 1)
      return { question: 'Укажите, к какой записи добавить транзакции. Без привязки можно внести одну операцию за раз.' }
    return { entity: 'transaction' }
  }
  return null
}

export function newWorkTaskIndex(text) {
  const task = /(?:^|[^\p{L}])(?:напомни(?:те)?|(?:добавь|создай|поставь|запланируй|назначь)\s+(?:(?:ещ[её]|одну|две|три|\d+)\s+)?(?:задач[уи]|задач|напоминани[ея]))(?!\p{L})/iu
  const index = text.search(task)
  return index > 0 && /(?:заявк[ау]|заказ|мероприятие)(?!\p{L})/iu.test(text.slice(0, index)) ? index : -1
}

export function explicitAiEventRequestKind(text, { allowQuestion = true } = {}) {
  const request = originalRequest(text)
  const full = fullPaymentIntent(request)
  if (full === 'question') return full
  if (allowQuestion && /^(?:пожалуйста[, ]+)?(?:сколько|когда|где|как|како[йея]|какие|что|почему|кто|есть ли|можно ли|подскажи|покажи|расскажи)(?:\s|[?!,.])/u.test(request)) return 'question'
  if (refusesPaymentCommand(request)) return 'clarify'
  const create = /(?:^|[\s,.;])(?:создай|оформи|заведи|добавь|запиши|создать)\s+(?:(?:новую|новый|новое)\s+)?(?:заявк[ау]|заказ|мероприятие)(?=$|[\s,.!?])/u.test(request)
  const edit = parseAiTransactionRequest(request).requested ||
    /(?:^|[\s,.;])(?:перенеси|измени|исправь|обнови|отредактируй|отмени|закрой|перенести|изменить)(?=$|[\s,.!?])|^(?:добавь|запиши|внеси|создай)\s+(?:оплату|задаток|расход|задачу|контакт|заметку)(?=$|[\s,.!?])/u.test(request)
  if (create && edit) return 'clarify'
  if (create) return 'create'
  if (full) return full
  if (edit) return 'edit'
  return null
}
