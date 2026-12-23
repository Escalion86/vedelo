import { extractAiClientContacts, normalizeAiPhone } from './aiEventDraftContacts.mjs'
import { aiEventReference, paymentDayMentioned } from './aiEventReference.mjs'
import { getAiDraftToday, localDateTimeToIso } from './aiEventDraftHints.mjs'
import { AI_EDIT_FIELDS, AI_EDIT_LABELS, editError } from './aiEditContract.mjs'

const MAX_CHOICES = 8
const words = value => String(value ?? '').toLowerCase().replaceAll('ё', 'е').match(/[\p{L}\p{N}]+/gu) || []
const stem = word => word.length >= 4 ? word.replace(/(?:иями|ами|ями|ому|ыми|ими|ого|его|ой|ом|ем|ые|ие|ую|юю|[аяуюоеиыь])$/u, '') : word
const wordMatch = (a, b) => a === b || (stem(a).length >= 3 && stem(a) === stem(b))
const contains = (source, part) => part.length > 0 && source.some((_, i) => part.every((word, j) =>
  source[i + j] && wordMatch(word, source[i + j])))
const phraseScore = (source, value, min = 1) => {
  const target = words(value)
  for (let length = Math.min(target.length, source.length, Math.max(min, 6)); length >= min; length--) {
    if (target.some((_, i) => i + length <= target.length && contains(source, target.slice(i, i + length)))) return length
  }
  return 0
}

// Keep the initial request and the user's replies, never client-supplied assistant messages.
const clipboardLine = /\nТелефон клиента из буфера обмена:[ \t]*\+?(\d{10,11})\.?[ \t]*(?=\n|$)/giu
const aiEditUserText = text => text.replace(clipboardLine, '').split(/\nУточнение:[ \t]*/iu)
  .map(part => part.split(/\nВопрос помощника:/iu)[0].trim()).join('\nУточнение: ')

const phoneLookup = /(?<!\p{L})(?:по|с|для)\s+(?:(?:старому|текущему|этому|старым|текущим|этим)\s+)?(?:телефон|номер)/iu
const phoneChange = /(?<!\p{L})(?:нов\p{L}+\s+(?:телефон|номер)|(?:телефон|номер)\p{L}*\s+на\s|(?:замени|смени|обнови|поменяй|исправь|измени|вставь|укажи|поставь)\s+(?:у\s+\p{L}+\s+){0,2}(?:телефон|номер))/iu
export function aiEditLookupPhone(text, clipboard) {
  const source = aiEditUserText(text)
  const lookup = phoneLookup.exec(source)
  const explicit = extractAiClientContacts(lookup ? source.slice(lookup.index) : source).phone ||
    normalizeAiPhone(source.match(/(?<!\d)\d{10}(?!\d)/u)?.[0])
  if (lookup) return explicit || normalizeAiPhone(clipboard)
  if (phoneChange.test(source)) return ''
  return explicit || normalizeAiPhone(clipboard)
}

const relativeDays = { позавчера: -2, вчера: -1, сегодня: 0, завтра: 1, послезавтра: 2 }
function relativeDate(word, timeZone, now) {
  const local = new Date(getAiDraftToday(now, timeZone))
  local.setUTCDate(local.getUTCDate() + relativeDays[word])
  const [year, month, day] = local.toISOString().slice(0, 10).split('-').map(Number)
  const midnight = day => new Date(localDateTimeToIso({ year, month, day, hour: 0, minute: 0 }, timeZone))
  const start = midnight(day)
  return { start, end: midnight(day + 1), label: start.toLocaleDateString('ru-RU', { timeZone }) }
}

export function aiEditLookupDate(text, timeZone, now = new Date()) {
  const source = aiEditUserText(text)
  const [initial, ...replies] = source.split('\nУточнение: ')
  for (const reply of replies.reverse()) {
    // A reply consisting of an existing-work reference is not the destination of a move.
    if (/^(?:заказ|мероприяти|заявк|свадьб|\d)/iu.test(reply)) {
      const reference = aiEventReference(`заказ ${reply}`, timeZone, now)
      if (reference) return reference
    }
    const relative = reply.toLowerCase().replace(/[.!?]$/u, '')
    if (Object.hasOwn(relativeDays, relative)) return relativeDate(relative, timeZone, now)
  }
  // «Заказ на 18-е» can refer to an existing booking, but «перенеси заказ на 18-е»
  // is a destination unless the request separately identifies the current date.
  const move = /перенес|перенос|сдвин|перестав|переплан|переназнач/iu.test(initial)
  const reference = aiEventReference(initial, timeZone, now)
  if (reference && !(move && /(?:заказ|мероприяти|заявк|свадьб)\p{L}*\s+на\s+\d/iu.test(initial))) return reference
  const from = /(?:^|\s)(?:с|от)\s+(\d{1,2}(?:[./]\d{1,2}|\s+\p{L}+)[^;\n]*?)(?=\s+на\s|[;\n]|$)/iu.exec(initial)
  if (from) return aiEventReference(`заказ ${from[1]}`, timeZone, now)
  const relative = /(?:заказ|мероприяти|заявк|свадьб)\p{L}*\s+(?:от\s+|за\s+)?(позавчера|вчера|сегодня|завтра|послезавтра)(?!\p{L})/iu.exec(initial)?.[1]
  return relative ? relativeDate(relative.toLowerCase(), timeZone, now) : null
}

export function matchAiEditCandidates(candidates, text, { date = false, phone = false } = {}) {
  const source = aiEditUserText(text)
  const tokens = words(source)
  const quotes = [...source.matchAll(/[«“"]([^»”"\n]+)[»”"]/gu)].map(match => words(match[1]))
  const commentSource = /(?<!\p{L})(?:с\s+|по\s+|в\s+)?(?:комментари\p{L}+|заметк\p{L}+)\s*[:—]?\s*(\p{L}+)/iu.exec(source)?.[1]
  const ranked = candidates.flatMap(candidate => {
    if (phone && !candidate.matchesClipboardPhone) return []
    const { name, title, description } = candidate
    const named = phraseScore(tokens, name)
    const titled = Math.max(contains(tokens, words(title)) ? words(title).length : phraseScore(tokens, title, 2),
      ...quotes.map(quote => phraseScore(words(title), quote, quote.length)))
    const noted = Math.max(phraseScore(tokens, description, 2), commentSource && contains(words(description), words(commentSource)) ? 1 : 0,
      ...quotes.map(quote => phraseScore(words(description), quote, quote.length)))
    const score = named + titled + noted
    return date || phone || score ? [{ candidate, score }] : []
  })
  if (!ranked.length) return []
  const best = Math.max(...ranked.map(item => item.score))
  return ranked.filter(item => item.score === best).map(item => item.candidate)
}

// Positive scope signals. These select fields and context, not forbidden words in user speech.
const eventFields = {
  eventType: /тип|названи|переимен|заголов|формат|назови/iu,
  eventDate: /перенес|перенос|сдвин|перестав|начал|начн|старт|состоитс|дата|дату|время|пройд[её]т|расписани/iu,
  dateEnd: /перенес|перенос|сдвин|оконч|заверш|конец|конца|заканч|финиш|длительн|продолжительн|\sдо\s+\d/iu,
  description: /комментари|заметк|описани|запиши|записать|запомни|примечани/iu,
  contractSum: /стоимос|цен[ауеы]|стоит|бюджет|сумм\p{L}*\s+(?:договора|заказа|работы)|тариф/iu,
  waitDeposit: /ожида|жд[её]|ожидат|без\s+(?:задат|аванс)|(?:задат|аванс).*не\s+(?:надо|нужен)/iu,
  depositExpectedAmount: /задат|аванс|предоплат/iu,
  depositDueAt: /задат|аванс|предоплат/iu,
  isByContract: /договор/iu,
  financeComment: /финансов|денежн/iu,
  servicesIds: /услуг|пакет/iu,
  address: /адрес|улиц|переул|проспект|город|квартир|подъезд|этаж|место|площадк|дом\s+\d/iu,
}
const clientFields = {
  firstName: /(?<!\p{L})им[яени](?!\p{L})|зовут/iu,
  secondName: /фамили/iu,
  thirdName: /отчеств/iu,
  phone: /телефон|номер|мобильн|\+\d[\d ()-]{9,}/iu,
  whatsapp: /whats?app|ватсап|вотсап/iu,
  viber: /viber|вайбер/iu,
  email: /email|e-mail|почт|[^\s@]+@[^\s@]+\.[a-z]+/iu,
  telegram: /telegram|телеграм|t\.me\//iu,
  instagram: /instagram|инстаграм/iu,
  vk: /вконтакте|\bvk\b|вк(?!\p{L})/iu,
  comment: /комментари|заметк|описани|примечани/iu,
}
const taskWords = /задач|напоминани|напомни|выполнен/iu
const createTask = /напомни|(?:добав|созда|постав|назнач|запланиру)\p{L}*\s+(?:\p{L}+\s+){0,3}(?:задач|напоминани)/iu
const transactionWords = /транзакц|операци|плат[её]ж|оплат|задат|аванс|расход|доход|возврат|поступлен|(?:на|за)\s+дорог/iu
const contactWords = /клиент|контакт|заказчик/iu
const editPayment = /измен|исправ|уточн|замен|отредакт|поменя|перенес|обнов|скоррект/iu
const serviceReset = /(?:убери|удали|очисти|сними)\s+(?:все\s+услуги|список\s+услуг)/iu
const hasNumber = (source, amount) => amount != null && new RegExp(`(?<!\\d)${String(amount).replace('.', '[.,]')}(?!\\d)`, 'u').test(source.replace(/(?<=\d)[ \u00a0\u202f](?=\d{3}(?!\d))/gu, ''))

export function createAiEditView(snapshot, request, timeZone, previous, { recordsPayment, confirmDraft, clientPhone } = {}) {
  const { event, client, transactions, services } = snapshot
  const text = aiEditUserText(request)
  const clipboard = normalizeAiPhone(clientPhone || previous?.steps.find(step => step.entity === 'client')?.patch.phone)
  const changesClipboardPhone = Boolean(clipboard && phoneChange.test(text) && /из буфер/iu.test(text))
  const tokens = words(text)
  const data = {}
  const refs = new Map()
  const ref = (entity, row, detail = {}, index) => {
    const id = index == null ? entity : `${entity}-${index + 1}`
    refs.set(id, { entity, id: String(row._id) })
    return { id, ...detail }
  }
  const wanted = { event: new Set(), client: new Set(), task: new Set(), transaction: new Set() }
  const hasTaskTitle = (event.additionalEvents || []).some(row => contains(tokens, words(row.title)))
  let canCreateTask = false
  // Split compound instructions so a contact or task note does not also authorize an event note.
  const instructions = text.replace(/[«“"]([^»”"\n]+)[»”"]/gu, ' ')
  for (const clause of instructions.split(/\n|[;.!?]\s+|\s+и\s+(?=(?:поменя|измени|исправ|постав|обнов|добав|убер|запиш|перенес|внес))/iu)) {
    const task = taskWords.test(clause) || (hasTaskTitle && /отмет|готов|выполн|закрой/iu.test(clause))
    const payment = transactionWords.test(clause)
    const contact = contactWords.test(clause)
    const scope = task ? 'task' : payment && editPayment.test(clause) && !recordsPayment ? 'transaction' : 'event'
    if (scope === 'task') {
      if (createTask.test(clause)) {
        canCreateTask = true
        wanted.task.add('title').add('date')
      }
      if (/названи|переимен|назови|заголов/iu.test(clause)) wanted.task.add('title')
      if (eventFields.description.test(clause)) wanted.task.add('description')
      if (/срок|дедлайн|перенес|перенос|сдвин|дата|дату|время|\d+:\d+|сегодня|завтра/iu.test(clause)) wanted.task.add('date')
      if (/выполн|заверш|закро|закры|готов|отмет/iu.test(clause)) wanted.task.add('done')
    } else if (scope === 'transaction') {
      if (/сумм|сколько|руб|\d|тысяч/iu.test(clause)) wanted.transaction.add('amount')
      if (/дата|дату|перенес|время|вчера|сегодня|завтра/iu.test(clause)) wanted.transaction.add('date')
      if (/способ|перевод|налич|сч[её]т|бартер|обязательств/iu.test(clause)) wanted.transaction.add('paymentMethod')
      if (/категор|назначени|задат|аванс|возврат|остаток|чаевые|дорог/iu.test(clause)) wanted.transaction.add('category')
      if (/доход|расход|направлен/iu.test(clause)) wanted.transaction.add('type')
      if (eventFields.description.test(clause)) wanted.transaction.add('comment')
    }
    for (const [field, re] of Object.entries(eventFields)) {
      if (!re.test(clause)) continue
      if (scope !== 'event') continue
      if (field === 'description' && (contact || eventFields.financeComment.test(clause) || payment)) continue
      if (['eventDate', 'dateEnd'].includes(field) && payment && !eventFields.contractSum.test(clause)) continue
      if (field === 'isByContract' && eventFields.contractSum.test(clause)) continue
      wanted.event.add(field)
    }
    if (!task) for (const [field, re] of Object.entries(clientFields)) {
      if (re.test(clause) && (field !== 'comment' || contact)) wanted.client.add(field)
    }
  }
  if (wanted.event.has('eventDate') || wanted.event.has('dateEnd')) {
    // The local time-bound validator still decides which boundary may actually change.
    wanted.event.add('eventDate')
    wanted.event.add('dateEnd')
  }
  const paymentOnWorkDay = recordsPayment && (/в (?:тот же день|день (?:работы|мероприятия|заказа))/iu.test(text) ||
    (aiEventReference(text, timeZone) && /\nУточнение: (?:да|совпадает)(?:[\s,.!]|$)/iu.test(text)))
  const schedule = wanted.event.has('eventDate')
  data.event = ref('event', event, {
    ...((schedule || paymentOnWorkDay) && { eventDate: event.eventDate }), ...(schedule && { dateEnd: event.dateEnd }),
    ...(recordsPayment && { status: confirmDraft ? 'draft' : 'active' }),
  })
  if (client && wanted.client.size) data.client = ref('client', client, changesClipboardPhone ? { hasClipboardPhone: true } : {})

  const taskMatches = (event.additionalEvents || []).map((row, index) => ({ row, index, matchesTitle: contains(tokens, words(row.title)),
    matchesDescription: phraseScore(tokens, row.description, 2) > 0 }))
  const tasksNamed = taskMatches.filter(item => item.matchesTitle || item.matchesDescription)
  if (wanted.task.size && (!canCreateTask || tasksNamed.length)) {
    const selected = tasksNamed.length ? tasksNamed : taskMatches
    data.tasks = selected.length <= MAX_CHOICES ? selected.flatMap(({ row, index, matchesTitle, matchesDescription }) => row._id ? [ref('task', row, {
      ...(matchesTitle && { matchesTitle }), ...(matchesDescription && { matchesDescription }),
      ...((selected.length > 1 || wanted.task.has('date')) && { date: row.date }), done: Boolean(row.done),
    }, index)] : []) : []
  }
  if (wanted.transaction.size) {
    const rows = transactions.filter(row => !row.sharedPayment).sort((a, b) => String(b.date).localeCompare(String(a.date)))
    const matches = rows.map(row => ({ row, amount: hasNumber(text, row.amount),
      date: Boolean(row.date && paymentDayMentioned(row.date, text, event, timeZone, new Date())),
      comment: phraseScore(tokens, row.comment, 2) > 0,
      category: contains(tokens, words(AI_EDIT_LABELS[row.category])) }))
    const explicit = matches.filter(match => match.amount || match.date || match.comment)
    const matching = explicit.length ? explicit : matches.filter(match => match.category)
    const selected = matching.length ? matching : matches
    data.transactions = selected.length <= MAX_CHOICES ? selected.map(({ row, amount, date, comment }) => ref('transaction', row, {
      date: row.date, type: row.type, category: row.category,
      ...(amount && { matchesAmount: true }), ...(date && { matchesDate: true }), ...(comment && { matchesComment: true }),
      ...(wanted.transaction.has('paymentMethod') && { paymentMethod: row.paymentMethod }),
    }, rows.indexOf(row))) : []
  }

  const currentServices = event.servicesIds || []
  const matchedServices = services.filter(service => contains(tokens, words(service.title)))
  if (matchedServices.length && /добав|убер|включ|исключ|подключ|сним|удали/iu.test(instructions)) wanted.event.add('servicesIds')
  if (wanted.event.has('servicesIds')) {
    const active = new Set(currentServices.map(String))
    data.services = matchedServices.length <= MAX_CHOICES ? matchedServices.map((row, i) => {
      const title = words(row.title)
      const start = tokens.findIndex((_, index) => title.every((word, j) => tokens[index + j] && wordMatch(word, tokens[index + j])))
      // Copy only the matching phrase from the user's request, not the catalogue entry.
      return ref('service', row, { selected: active.has(String(row._id)), mention: tokens.slice(start, start + title.length).join(' ') }, i)
    }) : []
    if (serviceReset.test(text)) data.clearServices = true
  }

  const previousSteps = previous?.steps.map(({ entity, operation, id, patch }) => ({
    entity, operation,
    ...(operation === 'update' && { id: [...refs].find(([, target]) => target.entity === entity && target.id === String(id))?.[0] }),
    fields: Object.keys(patch).filter(field => Object.hasOwn(AI_EDIT_FIELDS[entity] || {}, field)),
  }))
  const resolve = (entity, id) => {
    if (typeof id !== 'string' || refs.get(id)?.entity !== entity)
      throw editError(entity === 'service' ? 'Услуга не найдена в указанном списке' : 'Связанная запись не найдена', 404)
    return refs.get(id).id
  }
  function restore(proposal) {
    if (proposal?.question || !Array.isArray(proposal?.actions) || proposal.actions.length > 12) return proposal
    return { ...proposal, actions: proposal.actions.map(action => {
      if (!action || typeof action !== 'object' || Array.isArray(action)) return action
      const { entity, operation, id, patch } = action
      const restored = { ...action }
      if (operation === 'update' && wanted[entity] instanceof Set) restored.id = resolve(entity, id)
      if (operation === 'create' && id != null) throw editError('Для новой записи нельзя указывать идентификатор')
      if (entity === 'task' && operation === 'create' && !canCreateTask)
        throw editError('Уточните, нужно ли создать новую задачу или изменить существующую')
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return restored
      if (!(entity === 'transaction' && operation === 'create') && wanted[entity] instanceof Set &&
          Object.keys(patch).some(field => !wanted[entity].has(field)))
        throw editError('Уточните, какие поля нужно изменить. В предложении есть поля, которых нет в запросе.')
      if (entity === 'client' && patch.phone === 'clipboard-phone') {
        if (!changesClipboardPhone) throw editError('Укажите новый номер телефона')
        restored.patch = { ...patch, phone: clipboard }
      }
      if (entity === 'event' && Array.isArray(patch.servicesIds)) {
        const matched = new Set((data.services || []).map(service => resolve('service', service.id)))
        if ((!matched.size && !data.clearServices) || (data.clearServices && patch.servicesIds.length))
          throw editError('Укажите название услуги или попросите убрать все услуги')
        const keep = data.clearServices ? [] : currentServices.filter(id => !matched.has(String(id)))
        restored.patch = { ...patch, servicesIds: [...keep, ...patch.servicesIds.map(id => resolve('service', id))] }
      }
      return restored
    }) }
  }
  return { payload: { request: text, data, previousSteps }, restore }
}
