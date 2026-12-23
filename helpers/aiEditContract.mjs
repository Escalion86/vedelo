import { aiTransactionQuestion, parseAiTransactionRequest, paymentNotReceived } from './aiTransactionRequest.mjs'
import { changedAiEventFields } from './aiEventEditor.mjs'

// This contract is shared by the preview and server. Unknown fields fail closed.
export const AI_EDIT_FIELDS = {
  event: {
    eventType: 'Тип', eventDate: 'Начало', dateEnd: 'Окончание',
    description: 'Комментарий', contractSum: 'Стоимость',
    waitDeposit: 'Ожидать задаток', depositExpectedAmount: 'Ожидаемый задаток',
    depositDueAt: 'Срок задатка', isByContract: 'По договору',
    financeComment: 'Финансовый комментарий', servicesIds: 'Услуги',
    address: 'Адрес', additionalEvents: 'Задачи',
  },
  client: {
    firstName: 'Имя', secondName: 'Фамилия', thirdName: 'Отчество',
    phone: 'Телефон', whatsapp: 'WhatsApp', viber: 'Viber',
    email: 'Email', telegram: 'Telegram', instagram: 'Instagram',
    vk: 'VK', comment: 'Комментарий',
  },
  transaction: {
    amount: 'Сумма', type: 'Доход / расход', category: 'Категория',
    date: 'Дата', comment: 'Комментарий', paymentMethod: 'Способ оплаты',
  },
}

export const AI_EDIT_LABELS = {
  income: 'Доход', expense: 'Расход', deposit: 'Задаток',
  final_payment: 'Остаток оплаты', referral_in: 'Комиссия полученная',
  referral_out: 'Комиссия выплаченная', other: 'Другое',
  transfer: 'Перевод', account: 'Расчётный счёт', cash: 'Наличные',
  barter: 'Бартер', obligation: 'Обязательство',
  tips: 'Чаевые', refund: 'Возврат клиенту', organizer: 'Организатору',
  travel: 'Дорога', taxes: 'Налоги',
}

export const editError = (message, status = 400) =>
  Object.assign(new Error(message), { status, safe: true })
export const AI_EDIT_INVERTED_INTERVAL = Symbol('AI_EDIT_INVERTED_INTERVAL')

const object = (value) => value && typeof value === 'object' && !Array.isArray(value)
const date = (value) => {
  if (typeof value !== 'string' || !/T.*(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
      !Number.isFinite(Date.parse(value))) throw editError('Уточните дату, время и часовой пояс')
  return new Date(value).toISOString()
}
const timestamp = (value) => value instanceof Date ? value.getTime() :
  typeof value === 'string' ? Date.parse(value) : NaN
const startMention = /(?<!\p{L})(?:начал[оауе](?!\p{L})|начн[её]т|старт|состоится)/iu
const endMention = /(?<!\p{L})(?:оконч|заверш|заканч|законч|конец|конц[ауое]|финиш)/iu
// Recognize explicit bounds or duration, without interpreting dates or times.
const intervalMention = /длительност|продолжительност|длит(?:ся|ься)|(?:^|\s)(?:до|по)\s+\d|(?:^|[\s,(])\d{1,2}(?::\d{2})?\s*[-–—]\s*\d{1,2}(?::\d{2})?(?![\d-])|(?:^|\s)с\s+[^,;\n]+?\s+(?:до|по)\s+|полчаса|(?:\d+|полтора|на\s+\p{L}+)\s*(?:час(?:а|ов)?|минут[уы]?)(?!\p{L}|\s+(?:утра|дня|вечера|ночи))/iu
const timeEditVerb = '(?:перенес(?:и|ти)|сдвинь|измени(?:ть)?|поменяй|исправь|поставь|установи)'
const timeBound = String.raw`(?:(?:дат[ау]|время)\s+)?(?:начал[оа]|старт|окончани[ея]|завершени[ея]|конец|финиш)(?:\s+(?:мероприятия|заказа|работы|события))?`
const timeValue = String.raw`(?:\d|(?:завтра|послезавтра|полдень|полночь)(?!\p{L})|\p{L}+\s+(?:утра|дня|вечера|ночи)(?!\p{L}))`
const timeBoundEdit = new RegExp(String.raw`(?<!\p{L})(?:${timeEditVerb}\s+(?:только\s+)?${timeBound}|${timeBound}\s+${timeEditVerb})(?!\p{L})`, 'iu')
const timeBoundAnswer = new RegExp(String.raw`^[ \t]*(?:(?:да|нет|пожалуйста)[, \t]+)?${timeBound}\s*(?:[:—–]\s*)?(?:(?:на|в)\s+)?${timeValue}`, 'imu')
const workStarts = new RegExp(String.raw`(?<!\p{L})(?:состоится|начн[её]тся)\s+(?:(?:в|на)\s+)?${timeValue}`, 'iu')
const keepTimeBound = new RegExp(String.raw`(?<!\p{L})(${timeBound})\s+(?:оставь\s+как\s+есть|не\s+меняй)(?!\p{L})`, 'giu')
const shortWorkMove = /^\s*перенеси(?:\s+мероприятие)?\s+на\s+(?:\d{1,2}:\d{2}|\p{L}+\s+(?:утра|дня|вечера|ночи))\s*[.!]?\s*$/iu

function requestedTimeBound(spoken) {
  const kept = new Set()
  spoken = spoken.replace(keepTimeBound, (_, bound) => {
    kept.add(startMention.test(bound) ? 'eventDate' : 'dateEnd')
    return ''
  })
  if (intervalMention.test(spoken) || /(?<!\p{L})(?:комментари|заметк|задач|напомни|оплат|плат[её]ж|задат|(?:или|либо|не|оставь|оставить|сохрани|сохранить)(?!\p{L}))/iu.test(spoken)) return
  const shortMove = shortWorkMove.test(spoken)
  const mentionsStart = startMention.test(spoken) || shortMove
  const mentionsEnd = endMention.test(spoken)
  if (mentionsStart === mentionsEnd) return
  if (shortMove || timeBoundEdit.test(spoken) || timeBoundAnswer.test(spoken) || (mentionsStart && workStarts.test(spoken))) {
    return { field: mentionsStart ? 'eventDate' : 'dateEnd', keepEnd: kept.has('dateEnd') }
  }
}

function adjustEventTime(patch, event, spoken) {
  const request = requestedTimeBound(spoken)
  if (request) {
    const { field: requested, keepEnd } = request
    if (!patch[requested]) return `Уточните ${requested === 'eventDate' ? 'начало' : 'окончание'}.`
    if (requested === 'eventDate' && keepEnd) {
      // Сохранённое окончание важнее предложения модели и пересчёта длительности.
      if (timestamp(patch.dateEnd) !== timestamp(event.dateEnd)) delete patch.dateEnd
      return
    }
    delete patch[requested === 'eventDate' ? 'dateEnd' : 'eventDate']
  }
  if (!patch.eventDate || Object.hasOwn(patch, 'dateEnd')) return
  const start = timestamp(event.eventDate)
  const end = timestamp(event.dateEnd)
  const nextStart = timestamp(patch.eventDate)
  if (start < end && nextStart !== start) {
    // The difference between valid timestamps can exceed Number's exact integer range.
    const nextEnd = new Date(Number(BigInt(nextStart) + (BigInt(end) - BigInt(start))))
    if (!Number.isFinite(nextEnd.getTime())) throw editError('Уточните дату начала: новое окончание выходит за допустимый диапазон')
    patch.dateEnd = nextEnd.toISOString()
  }
}

const string = (value, max = 2000) => {
  if (typeof value !== 'string' || value.length > max) throw editError('Некорректное текстовое поле')
  return value.trim()
}
const bool = (value) => {
  if (typeof value !== 'boolean') throw editError('Некорректное логическое поле')
  return value
}
const money = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e10)
    throw editError('Уточните сумму')
  return Math.round(value * 100) / 100
}
const oneOf = (value, allowed) => {
  if (!allowed.includes(value)) throw editError('Недопустимое значение поля')
  return value
}
const exactKeys = (value, allowed) => {
  if (!object(value) || Object.keys(value).some((key) => !allowed.includes(key)))
    throw editError('ИИ предложил неподдерживаемое изменение. Уточните запрос')
}

export function validateAiEditPatch(entity, input, serviceIds = []) {
  exactKeys(input, Object.keys(AI_EDIT_FIELDS[entity] || {}))
  const result = {}
  for (const [key, value] of Object.entries(input)) {
    if (['eventDate', 'dateEnd', 'depositDueAt', 'date'].includes(key)) {
      result[key] = value === null && key !== 'date' ? null : date(value)
    } else if (['waitDeposit', 'isByContract'].includes(key)) result[key] = bool(value)
    else if (['contractSum', 'depositExpectedAmount', 'amount'].includes(key)) result[key] = money(value)
    else if (['phone', 'whatsapp', 'viber'].includes(key)) {
      const digits = String(value ?? '').replace(/[^\d]/g, '')
      if (value && !digits) throw editError('Уточните номер телефона')
      if (digits && !/^\d{10,15}$/.test(digits)) throw editError('Уточните номер телефона')
      result[key] = digits ? Number(digits) : null
    } else if (key === 'type') result[key] = oneOf(value, ['income', 'expense'])
    else if (key === 'paymentMethod') result[key] = oneOf(value, ['transfer', 'account', 'cash', 'barter', 'obligation'])
    else if (key === 'category') result[key] = oneOf(value, ['deposit', 'final_payment', 'referral_in', 'referral_out', 'tips', 'refund', 'organizer', 'travel', 'taxes', 'expense', 'other'])
    else if (key === 'servicesIds') {
      if (!Array.isArray(value) || value.length > 100 || value.some((id) => !serviceIds.includes(id)))
        throw editError('Услуга не найдена в вашем каталоге')
      result[key] = [...new Set(value)]
    } else if (key === 'address') {
      exactKeys(value, ['town', 'street', 'house', 'entrance', 'floor', 'flat', 'comment'])
      result[key] = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, string(v, 500)]))
    } else if (key === 'additionalEvents') {
      // Tasks use explicit add/update actions, never a model-authored replacement array.
      throw editError('Используйте отдельные действия для задач')
    } else result[key] = string(value, ['firstName', 'secondName', 'thirdName'].includes(key) ? 100 : 2000)
  }
  return result
}

export function validateAiTransactionFields(patch, before = null) {
  if (!before && ['amount', 'type', 'category', 'date', 'paymentMethod'].some((key) => patch[key] === undefined))
    throw editError('Уточните сумму, направление, категорию, дату и способ оплаты')
  if (patch.amount === 0) throw editError('Сумма транзакции должна быть больше нуля')
  const next = { ...before, ...patch }
  if ((['deposit', 'final_payment', 'referral_in', 'tips'].includes(next.category) && next.type !== 'income') ||
    (['referral_out', 'refund', 'organizer', 'travel', 'taxes', 'expense'].includes(next.category) && next.type !== 'expense'))
    throw editError('Категория не соответствует доходу или расходу')
}

// Only the server can propose this transition. Status is never a model-editable field.
export function aiPaymentConfirmation(rows, source) {
  const actual = rows.filter(row => row?.paymentMethod && row.paymentMethod !== 'obligation')
  if (!actual.length) return null
  if (paymentNotReceived.test(source) || /не\s+подтверж|не\s+подтверди|оставь\s+(?:как\s+)?(?:заявк|черновик)/iu.test(source))
    throw editError('Уточните, прошла ли операция и нужно ли подтвердить заявку.')
  const received = actual.some(row => row.type === 'income' && ['deposit', 'final_payment'].includes(row.category))
  return { status: 'active', ...(received && { waitDeposit: false, depositExpectedAmount: null, depositDueAt: null }) }
}

function modelClarification(text, paymentRequest) {
  const spoken = text.split(/\nУточнение:\s*/iu).map(part => part.split(/\nВопрос помощника:/iu)[0]).join('\n')
  if ((paymentRequest || parseAiTransactionRequest(text)).requested)
    return 'Уточните сумму, дату и способ оплаты для каждой операции.'
  if (/задач|напоминани/iu.test(spoken)) return 'Уточните, какую задачу и что в ней изменить, или укажите название и срок новой задачи.'
  if (/услуг/iu.test(spoken)) return 'Укажите название услуги и нужно ли её добавить или убрать.'
  const bound = requestedTimeBound(spoken)?.field
  if (bound) return `Уточните дату и время ${bound === 'eventDate' ? 'начала' : 'окончания'}.`
  return 'Что именно нужно изменить? Укажите поле и новое значение.'
}

export function buildAiEditSteps(proposal, snapshot, newId, now = new Date().toISOString(), text = '', paymentRequest) {
  exactKeys(proposal, ['actions', 'question'])
  if (proposal.question) return { question: modelClarification(text, paymentRequest), steps: [] }
  if (!Array.isArray(proposal.actions) || proposal.actions.length > 12)
    throw editError('Слишком много изменений. Разделите запрос')
  const { event, client, transactions, services } = snapshot
  if (!['draft', 'active'].includes(event.status)) throw editError('Для закрытой или отменённой записи используйте обычный редактор', 409)
  const steps = []
  const newPayments = []
  let eventPatch = {}
  const targets = new Set()
  let tasks = null
  for (const action of proposal.actions) {
    exactKeys(action, ['entity', 'operation', 'id', 'patch'])
    const { entity, operation, id, patch } = action
    if (entity === 'task') {
      exactKeys(patch, ['title', 'description', 'date', 'done'])
      if (!['create', 'update'].includes(operation)) throw editError('Действие с задачей не поддерживается')
      const taskKey = `task:${id}`
      if (operation === 'update' && targets.has(taskKey)) throw editError('Задача указана несколько раз')
      targets.add(taskKey)
      tasks ??= structuredClone(event.additionalEvents || [])
      const index = operation === 'update' ? tasks.findIndex((task) => String(task._id) === id) : -1
      if (operation === 'update' && index < 0) throw editError('Задача не найдена', 404)
      const taskPatch = {}
      for (const [key, value] of Object.entries(patch)) taskPatch[key] =
        key === 'date' ? date(value) : key === 'done' ? bool(value) : string(value, 1000)
      if (Object.hasOwn(taskPatch, 'done') && taskPatch.done !== Boolean(tasks[index]?.done))
        taskPatch.doneAt = taskPatch.done ? now : null
      if (operation === 'create') {
        if (!taskPatch.title || !taskPatch.date) throw editError('Уточните название и дату задачи')
        tasks.push({ _id: newId(), done: false, doneAt: null, ...taskPatch })
      } else tasks[index] = { ...tasks[index], ...taskPatch }
      continue
    }
    if (!['event', 'client', 'transaction'].includes(entity)) throw editError('Объект не поддерживается')
    if (operation !== 'update' && !(entity === 'transaction' && operation === 'create'))
      throw editError('Действие не поддерживается')
    const before = entity === 'event' ? event : entity === 'client' ? client :
      operation === 'update' ? transactions.find((item) => String(item._id) === id) : null
    if (operation === 'update' && (!before || String(before._id) !== id)) throw editError('Связанная запись не найдена', 404)
    const target = `${entity}:${id}`
    if (operation === 'update' && targets.has(target)) throw editError('Запись указана несколько раз')
    targets.add(target)
    const normalized = validateAiEditPatch(entity, patch, services.map((service) => String(service._id)))
    if (entity === 'event') {
      eventPatch = normalized
      if (normalized.address) eventPatch.address = { ...event.address, ...normalized.address }
      continue
    }
    if (entity === 'transaction') {
      if (before?.sharedPayment) throw editError('Общий платёж можно изменить только в редакторе транзакции')
      if (event.status === 'draft' && operation !== 'create') throw editError('Для заявки можно только внести новую операцию с подтверждением')
      validateAiTransactionFields(normalized, before)
      if (operation === 'create') {
        // Same fields and UTC day as the unique aiEditPaymentFingerprint index.
        const duplicate = (item) => item.amount === normalized.amount && item.type === normalized.type &&
          item.category === normalized.category && item.paymentMethod === normalized.paymentMethod &&
          String(item.date).slice(0, 10) === normalized.date.slice(0, 10)
        if (transactions.some(duplicate))
          throw editError('Найдена похожая оплата. Проверьте существующую транзакцию перед добавлением')
        if (newPayments.some(duplicate))
          throw editError('В запросе две одинаковые транзакции. Проверьте суммы, даты и способы оплаты. Две одинаковые операции можно внести вручную.')
        newPayments.push(normalized)
      }
    }
    if (Object.keys(normalized).length) steps.push({ entity, operation, id: before?._id || newId(), before, patch: normalized })
  }
  const spoken = text.split(/\nУточнение:\s*/iu).map(part => part.split(/\nВопрос помощника:/iu)[0]).join('\n')
  if (event.status === 'draft' && newPayments.length) {
    const request = paymentRequest || parseAiTransactionRequest(text)
    if (!request.requested) throw editError('Для подтверждения заявки явно укажите операцию')
    const confirmation = aiPaymentConfirmation(newPayments, spoken)
    if (!confirmation || !event.eventDate || request.items.length !== newPayments.length || request.items.some(item => !item.amount))
      return { question: 'Для подтверждения заявки нужны дата начала и сумма каждой фактической операции.', steps: [] }
    // Save the payment first, like the quick deposit flow. The event update runs last.
    Object.assign(eventPatch, confirmation)
  }
  if (tasks) eventPatch.additionalEvents = tasks
  const timeQuestion = adjustEventTime(eventPatch, event, spoken)
  if (timeQuestion) return { question: timeQuestion, steps: [] }
  eventPatch = changedAiEventFields(eventPatch, event)
  if (Object.keys(eventPatch).length) {
    const next = { ...event, ...eventPatch }
    if (next.status === 'active' && !next.eventDate) throw editError('Для подтверждённой записи нужна дата')
    if (timestamp(next.eventDate) > timestamp(next.dateEnd)) {
      const error = editError('Начало не может быть позже окончания. Уточните обе даты')
      if (Object.hasOwn(eventPatch, 'eventDate') || Object.hasOwn(eventPatch, 'dateEnd')) error.code = AI_EDIT_INVERTED_INTERVAL
      throw error
    }
    steps.push({ entity: 'event', operation: 'update', id: event._id, before: event, patch: eventPatch })
  }
  const question = aiTransactionQuestion(text, steps, paymentRequest)
  if (question) return { question, steps: [] }
  if (!steps.length) return { question: 'Что именно нужно изменить?', steps: [] }
  return { question: '', steps }
}
