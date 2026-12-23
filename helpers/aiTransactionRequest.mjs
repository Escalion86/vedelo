import { aiPaymentDateTime, paymentDateTimeSource } from './aiEventReference.mjs'
import { getAiDraftToday } from './aiEventDraftHints.mjs'

// A price, an expected deposit or a request for information is not a payment.
const command = /(?<!\p{L})(?:создай(?:те)?|создать|добав(?:ь|ьте|ить|им)|внес(?:и|ите|ти|ем)|запи(?:ши(?:те)?|сать)|зафиксируй(?:те)?|оформи(?:те)?|заведи(?:те)?|проведи(?:те)?|учти(?:те)?|отрази(?:те)?|сделай(?:те)?)(?!\p{L})/gu
const subject = /(?<![\p{L}\d])(?:(\d{1,2})\s+)?(?:нов(?:ую|ые|ых|ый)\s+)?(тран[зс]акци(?:ю|и|й)|платеж(?:а|и|ей)?|оплат(?:у|ы)?|операци(?:ю|и|й)|поступлени(?:е|я|й)|доход(?:а|ы|ов)?|расход(?:а|ы|ов)?|задаток|предоплату|аванс)(?!\p{L})/u
const reference = /(?<!\p{L})(?:к|ко|для|в|по|на)\s+(?:(?:этому|это|этого|существующ\p{L}+|прошедш\p{L}+)\s+)?(?:мероприяти[еияю]|заказ[ауе]?|заявк[уеия]|юбиле[йеюя]|свадьб[аеуы]|корпоратив[ауе]?|нему|ней|нем|него|нее)(?!\p{L})/u
const unrelated = /(?<!\p{L})(?:задач\p{L}*|напоминани\p{L}*|комментари\p{L}*|заметк\p{L}*|срок|ожидани\p{L}*|ссылк\p{L}*|счет|клиента|договор|нов(?:ое|ый|ую))(?!\p{L})/u
const question = /^(?:(?:подскажи|скажи|пожалуйста)[, ]+)*(?:сколько|как|какие|какая|какой|где|когда|почему|зачем|можно ли|есть ли|покажи|расскажи|объясни|научи|нужно ли|напомни|что)(?!\p{L})/u

const numbers = {
  одну: 1, один: 1, одна: 1, два: 2, две: 2, пару: 2, три: 3, четыре: 4, пять: 5, шесть: 6,
  семь: 7, восемь: 8, девять: 9, десять: 10, одиннадцать: 11, двенадцать: 12,
  тринадцать: 13, четырнадцать: 14, пятнадцать: 15, шестнадцать: 16,
  семнадцать: 17, восемнадцать: 18, девятнадцать: 19, двадцать: 20,
  тридцать: 30, сорок: 40, пятьдесят: 50, шестьдесят: 60, семьдесят: 70,
  восемьдесят: 80, девяносто: 90, сто: 100,
}

const numberWords = predicate => Object.keys(numbers).filter(word => predicate(numbers[word])).join('|')
const compoundNumber = new RegExp(String.raw`(?<!\p{L})(${numberWords(n => n >= 20 && n < 100 && n % 10 === 0)}) (${numberWords(n => n < 10)})(?!\p{L})`, 'gu')
const normalize = text => text.toLowerCase().replace(/ё/g, 'е').replace(/\s+/gu, ' ').trim()
  .replace(compoundNumber, (_, tens, units) => numbers[tens] + numbers[units])
  .replace(/\p{L}+/gu, word => Object.hasOwn(numbers, word) ? numbers[word] : word)

function findInstruction(text) {
  if (question.test(text)) return null
  for (const verb of text.matchAll(command)) {
    const before = text.slice(0, verb.index)
    if (/(?:^| )не $/u.test(before) || /(?:задач[уиа]|напоминание|заметку|комментарий)[ :—-]+$/u.test(before)) continue
    const tail = text.slice(verb.index + verb[0].length).trim()
    const match = subject.exec(tail)
    if (!match) continue
    const prefix = tail.slice(0, match.index)
    if (/^(?:(?:подтвержденн|активн)\p{L}+ )?(?:мероприятие|заказ|заявку)(?!\p{L})/u.test(prefix)) continue
    if (unrelated.test(prefix) || /[!?;]|\.(?!\d)/u.test(prefix)) continue
    if (prefix && !reference.test(prefix) && !/^(?:(?:пожалуйста|мне|еще|сюда|туда|сегодня|вчера|денежные|следующие)[, ]+|[, ]+)$/u.test(prefix)) continue
    const when = before.match(/(?:позавчера|сегодня|вчера|завтра|сейчас)\s*$/u)?.[0] || ''
    return { text: tail.slice(match.index), count: Number(match[1]) || null, noun: match[2], source: when + tail }
  }
  // Short voice commands, e.g. «доход 20 тысяч и расход 4 тысячи по заказу».
  if (/^(?:доход|расход|по заказу|по мероприятию) /u.test(text) && reference.test(text) &&
    /(?<!\p{L})доход(?!\p{L})/u.test(text) && /(?<!\p{L})расход(?!\p{L})/u.test(text) && !text.includes('?'))
    return { text, count: null }
  return null
}

// Keep dates, times and counts out of the list of amounts. A bare number
// needs an adjacent operation label, list separator or explicit correction.
const workPriceLabel = /(?<!\p{L})(?:цен[ау]|стоимость|бюджет|гонорар|договорн\p{L}*\s+сумм\p{L}*|сумм\p{L}*\s+(?:по\s+)?договор\p{L}*)(?:\s+(?:заказа|работы|мероприятия))?\s*(?:(?:[:—–-]|составляет)\s*)?$/u

function amounts(text, { correction = false, price = false } = {}) {
  const result = []
  const money = /(?<![\d\p{L}./:])(\d{1,3}(?: \d{3})+|\d+)(?:[,.](\d{1,2}))?( *тыс(?:яч[аи]?)?\.?|[кk])?(?: *(руб(?:л(?:ей|я|ь))?\.?|р\.?|₽))?(?![\d\p{L}]|[.:/]\d)/gu
  for (const m of text.matchAll(money)) {
    const before = text.slice(0, m.index)
    const after = text.slice(m.index + m[0].length)
    if (workPriceLabel.test(before) !== price) continue
    if (!m[3] && !m[4]) {
      if (/^(?:-го| (?:янв|фев|мар|апр|ма[йя]|ию[нл]|авг|сен|окт|ноя|дек|час|минут|дн|числ|год))/u.test(after) ||
        /^\d{1,2}\.\d{1,2}$/u.test(m[0]) || (/^\d{1,2}$/u.test(m[0]) && subject.exec(after)?.index === 1)) continue
      if (/^20\d{2}$/u.test(m[0]) && /(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря) $/u.test(before)) continue
      if (!correction && !price && !/(?:доход|расход|получил[аи]?|потратил[аи]?|оплат[ауые]|задаток|предоплат[ау]|аванс|поступление|платеж[аи]?|тран[зс]акци[ию]|первая|вторая|на сумму|на|по|[—–:,-]|и|без (?:привязки|мероприятия|заказа)) $/u.test(before)) continue
    }
    const amount = Number(m[1].replace(/ /g, '') + '.' + (m[2] || '0')) * (m[3] ? 1000 : 1)
    result.push(Math.round(amount * 100) / 100)
  }
  return result
}

export const mentionedAmounts = text => amounts(normalize(text), { correction: true })

// Never substitute an adjacent payment for the quote, including on partial drafts.
export const explicitWorkPrice = text => amounts(normalize(text), { price: true }).at(-1)

const direction = /(?<!\p{L})(доход|расход|поступление|получил[аи]?|потратил[аи]?)(?!\p{L})/gu
const directionOf = (word) => /^(?:расход|потратил)/u.test(word) ? 'expense' : 'income'

// Use the very same command boundary for amount, date and method checks.
export function paymentInstructionSource(original) {
  const request = findInstruction(normalize(original))
  return request?.source ?? request?.text ?? ''
}

export const paymentNotReceived = /обеща|ожида|должен|должна|оплатит|перевед[её]т|внес[её]т|планиру(?:ю|ем|ется)|(?<!\p{L})не\s+(?:получ|оплач|оплат|вн[её]с|поступ|перев|приш)|жду\s+(?:задат|аванс|предоплат)/iu

const fullPayment = /(?<!\p{L})полн(?:ая|ую) оплат[ау](?!\p{L})/iu
// Corrections cancel a value, not an instruction. Remove only an explicit
// «не X, а Y» about amounts before checking for refusals and future payments.
const correctedAmount = /(?<!\p{L})не\s+(?=[\d−+-])[^;.!?]+?,?\s+а\s+(?=[\d−+-])/gu
const withoutAmountUncertainty = source => source.replace(correctedAmount, '')
  .replace(/(?<!\p{L})не (?:знаю|помню)(?!\p{L})/gu, '')

export function fullPaymentIntent(text) {
  const phrase = normalize(text.split(/\n(?:Вопрос помощника|Уточнение):/iu)[0])
  const index = phrase.search(fullPayment)
  if (index < 0) return null
  const intro = phrase.slice(0, index).split(/[.;\n]/u).at(-1)
  if (/(?:комментари|заметк|названи|задач)/u.test(intro) && ![...intro.matchAll(command)].some(verb =>
    /^(?:внес|учти|зафиксир|проведи)/u.test(verb[0]))) return null
  if (question.test(phrase) || phrase.includes('?')) return 'question'
  if (paymentNotReceived.test(phrase) || /(?<!\p{L})(?:не|завтра|послезавтра|если|будет|будут|будущий|позже)(?!\p{L})/u.test(withoutAmountUncertainty(phrase)))
    return 'clarify'
  return 'edit'
}

const methodHints = {
  cash: /(?<!\p{L})нал(?:ичн|ичк|ом)/iu,
  transfer: /перевод|карт[ауые]|сбп|безнал/iu,
  account: /расч[её]тн\p{L}* сч[её]т|р\/с/iu,
  barter: /бартер/iu,
  obligation: /обязательств|обещал|должен|должна|в долг/iu,
}

export const paymentMethodsInText = source =>
  Object.keys(methodHints).filter(key => methodHints[key].test(source))

const operationDate = new RegExp(String.raw`(?:^|\s)(не\s+)?(?:на\s+|от\s+)?(${paymentDateTimeSource})(?=$|\s)`, 'gu')
const exactMethods = { наличными: 'cash', наличкой: 'cash', переводом: 'transfer', сбп: 'transfer', картой: 'transfer',
  'на расчетный счет': 'account', бартером: 'barter' }
const methodWord = String.raw`(?:не\s+)?(?:${Object.keys(exactMethods).join('|')})`
const operationMethod = new RegExp(String.raw`(?:^|\s)(${methodWord}(?:(?:\s+(?:и|или)\s+|,\s*)${methodWord})*)(?=$|\s)`, 'gu')
const thousands = String.raw`(?:тыс(?:яч[аи]?)?\.?|[кk])`
const rubles = String.raw`(?:руб(?:л(?:ей|я|ь))?\.?|р\.?|₽)`
const exactSum = new RegExp(String.raw`^([1-9]\d{0,2}(?: \d{3})+|\d+)(?:[,.](\d{1,2}))?(?: ?(${thousands}))?(?: ?${rubles})?$`, 'u')
// First identify the entire amount slot, including recognisable but ambiguous input.
const numericSum = String.raw`[+−-]?\s*\d[\d., ]*(?:\s*${thousands})?(?:\s*${rubles})?`
const sum = String.raw`(${numericSum}(?:\s+или\s+${numericSum})*|не знаю(?: сколько)?)`
const balanceRow = new RegExp(String.raw`^(?:(?:внеси|запиши|добавь|зафиксируй|укажи)\s+)?(?:первая\s+(?:транзакция\s+)?(?:[—–:-]\s*)?)?${fullPayment.source}(?:\s+(?:на\s+)?${sum})?$`, 'u')
const expenseRow = new RegExp(String.raw`^(?:(?:вторая\s+)?тран[зс]акция\s+на\s+${sum}\s*[—–:-]?\s*расход|(?:вторая\s+(?:[—–:-]\s*)?)?расход(?:\s+(?:на\s+)?${sum})?)$`, 'u')
const paymentClauses = /[;\n]+|[.,]\s+(?=(?:а\s+)?(?:втор(?:ая|ую)|перв(?:ая|ую)|обе|оба|расход)(?!\p{L}))|(?:\s+(?:и|а))?\s+(?=(?:втор(?:ая|ую)|перв(?:ая|ую)|обе|оба)(?!\p{L})|расход\s+(?:на\s+)?\d)/u
const shared = /^(?:обе|оба)(?:\s+(?:транзакции|операции|платежа))?(?:\s+(?:указаны|были|прошли|проведены))?(?!\p{L})/u

function exactPaymentAmount(value) {
  const text = value.trim()
  const match = exactSum.exec(text)
  // A short dotted date needs a currency marker or a decimal comma.
  if (!match || /^(?:0?[1-9]|[12]\d|3[01])\.(?:0?[1-9]|1[0-2])$/u.test(text)) return null
  const [, whole, decimal = '', scale] = match
  const cents = (Number(whole.replace(/ /g, '')) * 100 + Number(decimal.padEnd(2, '0'))) * (scale ? 1000 : 1)
  return cents > 0 && cents <= 1e12 ? cents / 100 : null
}

// This narrow form is independent of the model. Anything left over is an
// ambiguity, not permission to attach other fields or invent a transaction.
export function fullPaymentDetails(text, { reference, timeZone, year }) {
  const [original, ...replies] = text.split(/\nУточнение:\s*/iu)
    .map(part => part.split(/\nВопрос помощника:/iu)[0].trim().toLowerCase())
  const initial = withoutWorkReference(original, reference)
  const items = []
  const unknown = 'Не удалось однозначно разобрать операции.'
  for (const [turn, part] of [initial, ...replies].entries()) {
    if (turn && reference?.referenceReplies?.includes(part)) continue
    const details = []
    for (let clause of normalize(part).split(paymentClauses)) {
      clause = clause.trim().replace(/^(?:(?:а|да|пожалуйста)[, ]+|[,:—–-]\s*)+/u, '').replace(/[.!]+$/u, '').trim()
      if (!clause) continue
      const all = shared.test(clause)
      if (all) clause = clause.replace(shared, '').trim()
      const dates = [], methods = []
      clause = clause.replace(operationDate, (_, negated, value) => {
        dates.push(negated ? null : aiPaymentDateTime(value, timeZone, year))
        return ' '
      }).replace(operationMethod, (_, method) => {
        methods.push(exactMethods[method] ?? null)
        return ' '
      }).trim()
      const patch = { ...(dates.length && { date: dates.length === 1 ? dates[0] : null }),
        ...(methods.length && { paymentMethod: methods.length === 1 ? methods[0] : null }) }
      const income = !turn && balanceRow.exec(clause), expense = !turn && expenseRow.exec(clause)
      const correction = turn && readAmountCorrection(clause)
      let index
      if (income || expense) {
        if (all || (income ? items.length !== 0 : items.length !== 1)) return { question: unknown }
        const value = income ? income[1] : expense[1] || expense[2]
        const amount = income && value === undefined ? undefined : exactPaymentAmount(value ?? '')
        index = items.push(income ? { type: 'income', category: 'final_payment', amount } :
          { type: 'expense', category: 'expense', amount }) - 1
      } else if (turn && /^перв(?:ая|ую)(?: транзакци[яю])?(?:\s*[—–:-])?$/u.test(clause)) index = 0
      else if (turn && /^втор(?:ая|ую)(?: транзакци[яю])?(?:\s*[—–:-])?$/u.test(clause)) index = 1
      else if (correction) {
        index = correction.index
        patch.amount = correction.amount
      } else if (clause || (!all && !turn)) return { question: unknown }
      if (Object.keys(patch).length) details.push({ index, all, patch })
      else if (!income && !expense) return { question: unknown }
    }
    const changes = items.map(() => ({}))
    for (const { index, all, patch } of details) {
      if (all ? items.length !== 2 || index !== undefined : index !== undefined && !items[index]) return { question: unknown }
      const targets = index === undefined ? changes : [changes[index]]
      const unassigned = !all && index === undefined && items.length > 1
      // Leaving a field unresolved allows a later explicit reply to fix it,
      // but never lets an unrelated reply erase an ambiguity or a negation.
      for (const target of targets) for (const [key, value] of Object.entries(patch)) {
        const commonDateReply = turn && key === 'date' && items.every(item => !item.date)
        target[key] = (unassigned && !commonDateReply) || (Object.hasOwn(target, key) && target[key] !== value) ? null : value
      }
    }
    items.forEach((item, index) => Object.assign(item, changes[index]))
  }
  if (items.some(item => item.amount === null)) return { question: 'Уточните сумму и номер операции. Укажите одну положительную сумму в рублях.' }
  if (items.some(item => item.date === null)) return { parsed: true, question: 'Уточните дату и время для каждой операции или явно укажите общую дату и время.' }
  if (items.some(item => item.paymentMethod === null)) return { parsed: true, question: items.length === 2
    ? 'Уточните способ оплаты: например, «первую переводом, вторую наличными» или «обе наличными».'
    : 'Уточните один способ оплаты для операции.' }
  return items.length ? { items } : { question: unknown }
}

function withoutWorkReference(text, reference) {
  const source = text.replace(/\s+/gu, ' ')
  if (!reference?.originalDate) return source
  const ref = reference.originalDate.replace(/\s+/gu, ' ').toLowerCase()
  const pos = source.toLowerCase().indexOf(ref)
  if (pos < 0) return source
  const before = source.slice(0, pos).replace(/(?:^|\s)(?:за|для|по|к|в)\s*$/iu, '')
  const after = source.slice(pos + ref.length)
  return (before + (/^[\s,.;!?]/u.test(after) ? '' : ' ') + after).trim()
}

const ordinalRoots = ['перв', 'втор', 'трет', 'четверт', 'пят', 'шест', 'седьм', 'восьм', 'девят', 'десят', 'одиннадцат', 'двенадцат']
const ordinalPattern = new RegExp('(?<!\\p{L})(' + ordinalRoots.join('|') + ')(?:ый|ой|ая|ую|ому|ий|ья|ью|ей)(?!\\p{L})', 'gu')

// A reply containing only a row number and a new amount can be applied to
// the displayed order without asking a provider to regenerate the other rows.
const amountCorrection = new RegExp(String.raw`^(?:(?:тран[зс]акци[яю]|сумма|платеж|операция)\s*)?(?:[—–]\s+|:\s*|на\s+)?${sum}$`, 'u')
function readAmountCorrection(text) {
  const [ordinal] = text.matchAll(ordinalPattern)
  if (!ordinal || ordinal.index !== 0) return null
  const match = amountCorrection.exec(text.slice(ordinal[0].length).trim().replace(/[.!]+$/u, ''))
  return match && { index: ordinalRoots.indexOf(ordinal[1]), amount: exactPaymentAmount(match[1]) }
}

export function paymentAmountCorrection(reply) {
  const correction = readAmountCorrection(normalize(reply))
  return correction?.amount ? correction : null
}

function applyAnswer(items, text) {
  const ordinals = [...text.matchAll(ordinalPattern)]
  const update = (item, part, multiple = false) => {
    const values = amounts(part, { correction: true })
    const types = [...part.matchAll(direction)]
    if (values.length === 1 && (!multiple || /(?:^| )по \d/u.test(part))) item.amount = values[0]
    if (types.length === 1) item.type = directionOf(types[0][0])
    if (/(?<!\p{L})наличн/u.test(part) && !/не наличн/u.test(part)) item.paymentMethod = 'cash'
    else if (/перевод/u.test(part) && !/не перевод/u.test(part)) item.paymentMethod = 'transfer'
    else if (/расчетн\p{L}* счет/u.test(part)) item.paymentMethod = 'account'
  }
  if (ordinals.length) {
    for (const [i, ordinal] of ordinals.entries()) {
      const item = items[ordinalRoots.indexOf(ordinal[1])]
      if (item) update(item, text.slice(ordinal.index, ordinals[i + 1]?.index))
    }
  } else if (items.length === 1) update(items[0], text)
  else {
    const names = [...text.matchAll(direction)]
    if (/^(?:обе|оба|все)(?!\p{L})/u.test(text))
      for (const item of items) update(item, text.slice(0, names[0]?.index), true)
    for (const [i, name] of names.entries()) {
      const targets = items.filter((item) => item.type === directionOf(name[0]))
      if (targets.length === 1) update(targets[0], text.slice(name.index, names[i + 1]?.index))
    }
  }
}

export function parseAiTransactionRequest(text = '') {
  const [original, ...answers] = text.split(/\nУточнение:\s*/iu)
    .map((part) => normalize(part.split(/\nВопрос помощника:/iu)[0]))
  const request = findInstruction(original)
  if (!request) return { requested: false, count: null, items: [] }
  const types = [...request.text.matchAll(direction)]
  const values = amounts(request.text)
  const groups = /^(\d{1,2}) (доход|расход)(?:а|ов)?(?:, | и )(?:(\d{1,2}) )?(доход|расход)(?:а|ов)?(?!\p{L})/u.exec(request.text)
  const count = groups ? Number(groups[1]) + Number(groups[3] || 1) : request.count ?? (types.length > 1 ? types.length : null)
  const size = Math.min(12, count ?? Math.max(types.length, values.length, 1))
  const items = Array.from({ length: size }, () => ({}))
  if (groups) items.forEach((item, i) => { item.type = directionOf(i < Number(groups[1]) ? groups[2] : groups[4]) })
  else if (request.count && /^(?:доход|расход|поступлени)/u.test(request.noun))
    for (const item of items) item.type = directionOf(request.noun)
  if (types.length === size) types.forEach((type, i) => {
    items[i].type = directionOf(type[0])
    const local = amounts(request.text.slice(type.index, types[i + 1]?.index))
    if (local.length === 1) items[i].amount = local[0]
  })
  if (values.length === size) values.forEach((amount, i) => { items[i].amount = amount })
  else if (values.length === 1 && /(?:^| )по \d/u.test(request.text))
    for (const item of items) item.amount = values[0]
  for (const answer of answers) applyAnswer(items, answer)
  return { requested: true, count, items }
}

const speechKinds = {
  full: ['income', 'final_payment', fullPayment, 'полная оплата'],
  final_payment: ['income', 'final_payment', /(?<!\p{L})(?:оплат[ауые](?:\s+(?:от )?клиента)?|платеж[а]?\s+(?:от )?клиента)(?!\p{L})/u, 'оплата клиента'],
  deposit: ['income', 'deposit', /(?<!\p{L})(?:задаток|предоплат[ау]|аванс)(?!\p{L})/u, 'задаток'],
  referral_out: ['expense', 'referral_out', /(?<!\p{L})(?:за рекомендаци[юи]|реферальн\p{L}+\s+вознаграждени\p{L}+)(?!\p{L})/u, 'расход за рекомендацию'],
  referral_in: ['income', 'referral_in', /(?<!\p{L})(?:полученн(?:ая|ую) комисси[яю]|комисси[яю] полученн(?:ая|ую))(?!\p{L})/u, 'полученная комиссия'],
  travel: ['expense', 'travel', /(?<!\p{L})(?:(?:на|за)\s+)?(?:дорог[ауи]|такси|проезд)(?!\p{L})/u, 'расход на дорогу'],
  tips: ['income', 'tips', /(?<!\p{L})чаевы[ех](?!\p{L})/u, 'чаевые'],
  taxes: ['expense', 'taxes', /(?<!\p{L})(?:(?:на|за)\s+)?налог(?:и|ов|а)?(?!\p{L})/u, 'налоги'],
  refund: ['expense', 'refund', /(?<!\p{L})возврат(?:\s+клиенту)?(?!\p{L})/u, 'возврат клиенту'],
  organizer: ['expense', 'organizer', /(?<!\p{L})организатору(?!\p{L})/u, 'расход организатору'],
  income: ['income', 'other', /(?<!\p{L})(?:доход|поступление|получил[аи]?)(?!\p{L})/u, 'доход'],
  expense: ['expense', 'expense', /(?<!\p{L})(?:расход|потратил[аи]?|заплатил[аи]?)(?!\p{L})/u, 'расход'],
}
const speechBlocked = /(?<!\p{L})(?:не|нельзя|без|стоп|отмен\p{L}*|удал\p{L}*|завтра|послезавтра|если|будет|будут|позже)(?!\p{L})/u
const falseStart = /(?<!\p{L})(?:ой|прошу прощения|извините?|точнее|вернее|поправка|на самом деле)(?!\p{L})/u
const inexactAmount = /%|(?<!\p{L})(?:процент\p{L}*|примерно|около|приблизительно|с чем[-‑– ]то)(?!\p{L})/gu
const uncertainAmount = /(?<!\p{L})(?:или|либо|наверное|может быть|кажется|вроде|не знаю|не помню)(?!\p{L})/u
const sharedSpeech = /(?<!\p{L})(?:обе|оба|все)(?!\p{L})/u
const calendarDay = String.raw`(?:\d{1,2}\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?:\s+20\d{2}(?:\s+года)?)?|\d{1,2}[./]\d{1,2}(?:[./\s]+20\d{2}(?:\s+года)?)?(?=\s+(?:в\s+)?\d{1,2}:))`
const speechDate = new RegExp(String.raw`(?<![\p{L}\d.:/])(?:(?:на\s+|от\s+)?(${calendarDay})|(позавчера|вчера|сегодня|в (?:тот же день|день (?:работы|мероприятия|заказа))))(?![\p{L}\d]|[.:/]\d)`, 'gu')
const speechClock = /(?<![\p{L}\d.:/])(?:в\s+)?([01]?\d|2[0-3])(?::([0-5]\d)|\s+час(?:а|ов)?(?:\s+(?:и\s+)?([0-5]?\d)\s+минут[аы]?)?)(?![\p{L}\d:]|[./]\d|\s+(?:утра|дня|вечера|ночи)(?!\p{L}))/gu
const speechMoney = new RegExp(String.raw`(?<![\p{L}\d.,:/])(${numericSum})(?![\d\p{L}:/.]\d)`, 'gu')
const cleanClause = text => text.replace(/^[\s,.:;—–!?]+|[\s,.:;—–!?]+$/gu, '')
const header = /^(?:(?:пожалуйста|а|и|мне|еще|денежные)\s+)*(?:(?:\d{1,2}\s+)?(?:тран[зс]акци(?:я|ю|и|й)|операци(?:я|ю|и|й)|платеж(?:а|и|ей)?))?$/u
const sharedDetails = /^(?:(?:а|и)\s+)?(?:обе|оба|все)(?:\s+(?:тран[зс]акции|операции|платежа|платежи))?(?:\s+(?:указаны|были|прошли|проведены))?$/u

export function paymentSpeech(text, reference) {
  const [original, ...replies] = text.split(/\nУточнение:\s*/iu)
    .map(part => part.split(/\nВопрос помощника:/iu)[0].trim())
  return {
    initial: withoutWorkReference(original, reference),
    replies: replies.filter(reply => !reference?.referenceReplies?.includes(reply.toLowerCase())),
  }
}

// Simple requests retain the established path; use the narrow contract when
// recognisable amounts compete, or speech adds a correction or a purpose.
export const containsInexactPaymentAmount = ({ initial, replies }) =>
  [initial, ...replies].some(part => normalize(part).search(inexactAmount) !== -1)

export function needsPaymentSpeech({ initial, replies }, payment) {
  const source = normalize(initial)
  const instruction = findInstruction(source)
  return falseStart.test(source) || source.search(correctedAmount) !== -1 || speechKinds.referral_out[2].test(source) ||
    (payment.requested && payment.items.some(item => !item.amount)) ||
    (payment.requested && instruction && (amounts(instruction.text).length > payment.items.length ||
      (payment.count === null && !/(?:^| )по \d/u.test(instruction.text) && payment.items.length > 1))) ||
    (payment.requested && (containsInexactPaymentAmount({ initial, replies }) || uncertainAmount.test(source) || /(?:^|\s)[−+-]\s*\d/u.test(source)))
}

const methodSource = Object.keys(exactMethods).join('|')
const negatedMethod = new RegExp(String.raw`(?<!\p{L})не\s+(?:${methodSource})(?!\p{L})`, 'gu')
const speechMethod = new RegExp(String.raw`(?<!\p{L})(не\s+)?(${methodSource})(?!\p{L})`, 'gu')

export function paymentSpeechBlocked(initial, replies, { replayMethods = false } = {}) {
  return [initial, ...replies].some((part, turn) => {
    let source = normalize(part)
    // A structured replay keeps «не наличными» as an unresolved method on
    // that row. It does not erase the negation of the command itself.
    if (turn && replayMethods) source = source.replace(negatedMethod, ' ')
    return paymentNotReceived.test(source) || speechBlocked.test(withoutAmountUncertainty(source)) ||
      /^нет(?:[ ,]+спасибо)?[.!]*$/u.test(source) ||
      paymentMethodsInText(source).includes('obligation') ||
      /(?:создай|добавь|заведи|оформи)\s+(?:нов\p{L}+\s+)?(?:клиент\p{L}*|мероприяти[ея]|заявк[ау]|заказ\p{L}*|договор\p{L}*|счет\p{L}*|встреч\p{L}*)/u.test(source)
  })
}

export function refusesPaymentCommand(text) {
  const phrase = normalize(text.split(/\n(?:Вопрос помощника|Уточнение):/iu)[0])
  const refusal = /(?<!\p{L})(?:не|не надо|нельзя)\s+(добавляй|вноси|создавай|проводи|записывай|фиксируй|создай|добавь|запиши|внести|добавить|создать|внеси)(?!\p{L})/gu
  if (phrase.search(refusal) === -1) return false
  return Boolean(findInstruction(phrase.replace(refusal, 'добавь')))
}

function speechFields(source, { timeZone, year, eventDate, now = new Date() }) {
  const days = [], clocks = [], methods = []
  // Keep the boundary of each extracted field until we know it is not
  // separating two fragments of an amount («4 наличными тысячи»).
  const field = ' \uFFFC '
  const rest = cleanClause(normalize(source).replace(speechDate, (_, absolute, relative) => {
    if (absolute) {
      const midnight = aiPaymentDateTime(`${absolute} в 00:00`, timeZone, year)
      days.push(midnight && getAiDraftToday(new Date(midnight), timeZone))
    } else if (relative.startsWith('в ')) {
      days.push(eventDate ? getAiDraftToday(new Date(eventDate), timeZone) : null)
    } else {
      const day = new Date(getAiDraftToday(now, timeZone))
      day.setUTCDate(day.getUTCDate() + ({ позавчера: -2, вчера: -1, сегодня: 0 })[relative])
      days.push(day.toISOString().slice(0, 10))
    }
    return field
  }).replace(speechClock, (_, hour, minute, spokenMinute) => {
    clocks.push(`${hour.padStart(2, '0')}:${(minute ?? spokenMinute ?? '00').padStart(2, '0')}`)
    return field
  }).replace(speechMethod, (_, negated, method) => {
    methods.push(negated ? null : exactMethods[method])
    return field
  }).replace(new RegExp(String.raw`(\d)\s*(?:\uFFFC\s*)+(?=\d|(?:${thousands}|${rubles})(?!\p{L}))`, 'gu'), '$1 | ')
    .replaceAll('\uFFFC', ' ').replace(/\s+/gu, ' '))
  return { rest, fields: {
    ...(days.length && { day: days.length === 1 ? days[0] : null }),
    ...(clocks.length && { clock: clocks.length === 1 ? clocks[0] : null }),
    ...(methods.length && { paymentMethod: methods.length === 1 && paymentMethodsInText(source).length === 1 ? methods[0] : null }),
  } }
}

const priceEdit = /^(?:(?:подскажи|пожалуйста)[, ]+)*(?:измени(?:те|ть)?|поменяй(?:те)?|исправь(?:те)?|обнови(?:те)?|установи(?:те)?|поставь(?:те)?) (?:стоимость|цену)(?: (?:работы|заказа|мероприятия))? (?:на |в )?(.+)$/u
const depositEdit = /^(?:(?:подскажи|пожалуйста)[, ]+)*(?:добавь(?:те)?|внеси(?:те)?|запиши(?:те)?|зафиксируй(?:те)?|проведи(?:те)?) (?:задаток|предоплату|аванс) (?:на )?(.+)$/u
const clauseJoin = /\s*[,;]\s+(?:(?:а|и)\s+)?|\s+(?:а|и)\s+/gu
const paymentInstant = ({ day, clock }, { timeZone, year }) =>
  day && clock ? aiPaymentDateTime(`${day.split('-').reverse().join('.')} в ${clock}`, timeZone, year) : null

// Let the general editor handle this pair, but independently ground both
// actions. Extract the price and the deposit from separate, complete clauses.
export function explicitPriceAndDeposit({ initial, replies }, context) {
  if (replies.length) return null
  const source = normalize(initial)
  for (const join of source.matchAll(clauseJoin)) {
    const first = source.slice(0, join.index), second = source.slice(join.index + join[0].length)
    const [priceClause, depositClause] = priceEdit.test(first) ? [first, second] : [second, first]
    const price = exactPaymentAmount(cleanClause(priceEdit.exec(priceClause)?.[1] ?? ''))
    if (!price || !depositEdit.test(depositClause)) continue
    const { rest, fields } = speechFields(depositClause, context)
    const amount = exactPaymentAmount(depositEdit.exec(rest)?.[1] ?? '')
    if (!amount || !depositClause.startsWith(rest + ' ') || !fields.day || !fields.paymentMethod || fields.clock === null) continue
    const date = paymentInstant(fields, context)
    if (!fields.clock || date) return { price, amount, paymentMethod: fields.paymentMethod, date, datedSource: depositClause }
  }
  return null
}

const generalKinds = ['income', 'expense']
function kindsInSpeech(source) {
  const kinds = Object.keys(speechKinds).filter(kind => speechKinds[kind][2].test(source))
  return kinds.includes('full') ? kinds.filter(kind => kind !== 'final_payment') : kinds
}
const specificKinds = kinds => kinds.filter(kind => !generalKinds.includes(kind))
function singleKind(kinds) {
  const specific = specificKinds(kinds)
  return specific.length === 1 ? specific[0] : kinds.length === 1 ? kinds[0] : null
}

function amountSlot(clause, kind) {
  return cleanClause(clause.replace(speechKinds[kind][2], ' ').replace(direction, ' ')
    .replace(command, ' ').replace(ordinalPattern, ' ')
    .replace(/(?<!\p{L})(?:а|и|мне|пожалуйста|тран[зс]акци[яю]|операци[яю]|на сумму|на)(?!\p{L})/gu, ' ')
    .replace(/\s+/gu, ' '))
}

function hasUnparsedPurpose(clause, kind) {
  const slot = amountSlot(clause, kind)
  const residue = slot.replace(speechMoney, ' ').replace(inexactAmount, ' ')
    .replace(new RegExp(falseStart.source, 'gu'), ' ').replace(new RegExp(uncertainAmount.source, 'gu'), ' ')
    .replace(/(?<!\p{L})(?:не|а|сколько)(?!\p{L})/gu, ' ')
  return /\p{L}/u.test(residue) && !(slot.search(inexactAmount) !== -1 && /^\p{L}+ тысяч(?: рублей)?$/u.test(cleanClause(residue)))
}

export function simplePaymentSpeech(speech, context, inexact = containsInexactPaymentAmount(speech)) {
  const { rest, fields } = speechFields(speech.initial, context)
  if ((!inexact && (!fields.day || !fields.clock || !fields.paymentMethod)) || sharedSpeech.test(rest) ||
    [...rest.matchAll(command)].length !== 1 || /[;!?]|\.\s+\p{L}/u.test(rest)) return null
  const kind = singleKind(kindsInSpeech(rest))
  if (!kind || kind === 'full') return null
  const slot = amountSlot(rest, kind)
  if (inexact) {
    // Unlike the normal shortcut, this can replay a clarification with
    // missing date/time/method. Only do that for a single explicit amount slot.
    const value = slot.replace(inexactAmount, '').trim()
    if (!exactPaymentAmount(value) && !/^\p{L}+ тысяч(?: рублей)?$/u.test(value)) return null
  } else {
    const amount = exactPaymentAmount(slot)
    if (!amount || amount !== amountEvidence(rest).amount) return null
  }
  const result = resolvePaymentSpeech(speech, { operations: [{ kind, quote: speech.initial }] }, context)
  return result.unverified ? null : result
}

// A clear clock does not require the segmentation model. Still check a
// recognised timestamp and purpose when the general editor proposes a row.
export function singlePaymentQuestion({ initial, replies }, patch, context) {
  const { rest, fields } = speechFields(initial, context)
  const answers = replies.map(reply => speechFields(reply, context))
  if ([rest, ...answers.map(answer => answer.rest)].some(part => part.includes('|')))
    return 'Уточните точную сумму операции: укажите её одним числом.'
  const kind = singleKind(kindsInSpeech(rest))
  const extraPurpose = kind && hasUnparsedPurpose(rest, kind)
  const wrongCategory = kind && !generalKinds.includes(kind) && !extraPurpose && patch.category !== speechKinds[kind][1]
  const purposeLost = extraPurpose && ['expense', 'other'].includes(patch.category) &&
    /(?<!\p{L})(?:на|за|для)\s+\p{L}/u.test(rest)
  if (wrongCategory || purposeLost)
    return 'Уточните назначение операции: предложенная категория не отражает запрос.'
  const latest = Object.assign({}, fields, ...answers.map(answer => answer.fields))
  if (Object.hasOwn(latest, 'paymentMethod') && latest.paymentMethod !== patch.paymentMethod)
    return 'Уточните способ оплаты операции: он не совпадает с запросом.'
  if (latest.day === null) return 'Уточните одну дату для операции.'
  if (Object.hasOwn(latest, 'clock') && latest.clock !== new Intl.DateTimeFormat('ru-RU', {
    timeZone: context.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(patch.date))) return 'Уточните время операции: оно не совпадает с запросом.'
  return ''
}

function amountEvidence(source) {
  if (source.search(inexactAmount) !== -1) return { amount: null, values: [] }
  const candidates = [...source.matchAll(speechMoney)]
  const values = candidates.map(match => exactPaymentAmount(match[1].trim().replace(/\.$/u, '')))
  if (!values.length) return { amount: undefined, values: [] }
  // Do not turn malformed amounts, date fragments or list counts into money.
  const stray = source.replace(speechMoney, ' ')
  if (/\d/u.test(stray) || candidates.some(match => /^(?:\s*[:/%]|\s+(?:час|минут|год|миллион|миллиард))/u.test(source.slice(match.index + match[0].length)) ||
    /(?:номер(?:\s+(?:платежа|чека|договора))?|договор(?:\s+на)?|квитанция|№|чек)\s*$/u.test(source.slice(0, match.index)) ||
    workPriceLabel.test(source.slice(0, match.index))))
    return { amount: null, values: [] }
  const latest = candidates.at(-1), previous = candidates.at(-2)
  const between = previous && source.slice(previous.index + previous[0].length, latest.index)
  if (values.length === 2 && /^\s*или\s*$/u.test(between) && /^\d{1,3}$/u.test(previous[1].trim()) &&
    new RegExp(thousands, 'u').test(latest[1])) values[0] = exactPaymentAmount(previous[1].trim() + ' тысяч')
  const repaired = previous && (falseStart.test(between) ||
    (/(?<!\p{L})не\s*$/u.test(source.slice(0, previous.index)) && /^[\s,]+а[\s,]+$/u.test(between)))
  const certain = values.length === 1 ? !uncertainAmount.test(source) : repaired && !uncertainAmount.test(source.slice(latest.index))
  return { amount: certain ? values.at(-1) : null, values: [...new Set(values.filter(Boolean))] }
}

const paymentClarification = 'Какую операцию добавить первой? Укажите её назначение и сумму.'
const excludedSpeech = 'Уточните, какие фактические транзакции нужно добавить. Другие изменения в этот план не входят.'
const formatAmount = value => new Intl.NumberFormat('ru-RU').format(value)
const amountQuestion = ({ kind, values }, index, count) => {
  const suffix = count > 1 ? ` (операция № ${index + 1})` : ''
  const alternatives = values?.length === 2 ? `: ${values.map(formatAmount).join(' или ')} ₽` : ''
  if (kind === 'full' || kind === 'final_payment') return `Сколько заплатил клиент${suffix}${alternatives}?`
  if (kind === 'referral_out') return `Сколько вы заплатили за рекомендацию${suffix}${alternatives}?`
  return `Какая точная сумма по операции «${speechKinds[kind][3]}»${suffix}${alternatives}?`
}

export function paymentSpeechFallback(speech, context, result) {
  if (!result.unverified) return result
  // Even when the provider fails, explicit numbered clauses can ground a
  // targeted question. Do not prepare a plan on an invalid reply alone.
  const starts = [...speech.initial.toLowerCase().matchAll(ordinalPattern)].map(match => match.index)
  if (!starts.length) return result
  const operations = starts.map((start, index) => {
    const tail = speech.initial.slice(start, starts[index + 1])
    const end = tail.toLowerCase().search(sharedSpeech)
    const quote = (end === -1 ? tail : tail.slice(0, end)).trim()
    return { kind: singleKind(kindsInSpeech(normalize(quote))), quote }
  })
  const known = resolvePaymentSpeech(speech, { operations }, context)
  if (known.question && !known.unverified) return known
  if (known.items && speech.replies.length) {
    const initial = resolvePaymentSpeech({ ...speech, replies: [] }, { operations }, context)
    if (initial.question && !initial.unverified) return known
  }
  return result
}

// The provider can segment and label the instruction, but it doesn't supply
// amounts, timestamps, methods, cardinality, database identifiers or actions.
export function resolvePaymentSpeech({ initial, replies }, value, context) {
  if (paymentSpeechBlocked(initial, replies, { replayMethods: true })) return { question: excludedSpeech }
  const unverified = { question: paymentClarification, unverified: true }
  const operations = value?.operations
  if (!value || Object.keys(value).length !== 1 || !Array.isArray(operations) || !operations.length || operations.length > 12)
    return unverified
  const payment = parseAiTransactionRequest(initial)
  if (payment.count !== null && payment.count !== operations.length) return unverified
  const items = [], gaps = []
  let end = 0
  for (const [index, row] of operations.entries()) {
    if (!row || Object.keys(row).length !== 2 || typeof row.kind !== 'string' || !Object.hasOwn(speechKinds, row.kind) ||
      typeof row.quote !== 'string' || row.quote.length < 3 || row.quote !== row.quote.trim()) return unverified
    const pos = initial.indexOf(row.quote, end)
    if (pos < 0) return unverified
    gaps.push(initial.slice(end, pos))
    end = pos + row.quote.length
    const { rest, fields } = speechFields(row.quote, context)
    const ordinals = [...rest.matchAll(ordinalPattern)]
    const kinds = kindsInSpeech(rest)
    const specific = specificKinds(kinds)
    const [type, category] = speechKinds[row.kind]
    const directions = [...rest.matchAll(direction)].map(match => directionOf(match[0]))
    if (!kinds.includes(row.kind) || specific.length > 1 || (specific.length && specific[0] !== row.kind) ||
      directions.length > 1 || directions.some(dir => dir !== type) || sharedSpeech.test(rest) || hasUnparsedPurpose(rest, row.kind) ||
      ordinals.length > 1 || ordinals.some(match => ordinalRoots.indexOf(match[1]) !== index) ||
      [...rest.matchAll(command)].length > (index === 0 && pos === 0 ? 1 : 0) ||
      /(?<!\p{L})(?:а еще|еще один|дополнительно|плюс)\s+\d/u.test(rest) ||
      /(?<!\p{L})(?:тран[зс]акци(?:и|й)|операци(?:и|й)|расходы|доходы)(?!\p{L})/u.test(rest)) return unverified
    const evidence = amountEvidence(rest)
    const impliedRemainder = row.kind === 'full' && evidence.amount === undefined && !uncertainAmount.test(rest) &&
      !/(?:сумм|тысяч|миллион|миллиард|рубл|\d)/u.test(rest)
    const amount = impliedRemainder ? undefined : evidence.amount ?? null
    if ((row.kind === 'full' && index !== 0) || (index === 0 && Boolean(context.full) !== (row.kind === 'full')))
      return unverified
    items.push({ type, category, amount, ...fields, kind: row.kind, values: evidence.values })
  }
  gaps.push(initial.slice(end))
  const sharedFields = {}
  for (const [index, gap] of gaps.entries()) {
    const { rest, fields } = speechFields(index ? gap : normalize(gap).replace(command, ' '), context)
    const appliesToAll = sharedDetails.test(rest)
    if (!(index === 0 && header.test(rest)) && !appliesToAll && !/^(?:а|и)?$/u.test(rest)) return unverified
    if (Object.keys(fields).length && !appliesToAll && items.length > 1 && index !== 0) return unverified
    for (const [key, val] of Object.entries(fields)) sharedFields[key] = Object.hasOwn(sharedFields, key) && sharedFields[key] !== val ? null : val
  }
  for (const row of items) for (const [key, val] of Object.entries(sharedFields))
    row[key] = Object.hasOwn(row, key) && row[key] !== val ? null : val
  // The balance can change between turns. It must not change which row an
  // earlier answer belongs to; compare the result with it after replay.
  const needsAmount = item => item.amount === null
  const askAmount = (row, index) => amountQuestion(row, index, items.length)
  let review
  for (const reply of replies) {
    const working = items.map(row => ({ ...row }))
    const normal = normalize(reply)
    // An unnumbered amount answers the next unresolved amount, never an
    // earlier value or all rows. Recompute that target without reading questions.
    const ordinal = [...normal.matchAll(ordinalPattern)]
    const parts = ordinal.length ? ordinal.map((match, index) => ({
      index: ordinalRoots.indexOf(match[1]), text: normal.slice(match.index + match[0].length, ordinal[index + 1]?.index),
    })) : [{ text: normal }]
    review = null
    if ((ordinal.length && !/^(?:(?:да|а|нет|тогда)[, ]*)?$/u.test(normal.slice(0, ordinal[0].index))) ||
      new Set(parts.map(part => part.index)).size !== parts.length) {
      review = paymentClarification
      continue
    }
    for (const part of parts) {
      const { rest, fields } = speechFields(part.text, context)
      const detail = cleanClause(rest).replace(/^(?:(?:да|нет|обе|оба|все|сумма|на|по|тран[зс]акци[яю]|операци[яю]|платеж|перевел[аи]?|заплатил[аи]?)(?:[ ,:]+|$))*/u, '')
      const targeted = part.index !== undefined
      if (targeted && !working[part.index]) { review = 'Уточните номер операции.'; break }
      if (detail && !sharedDetails.test(rest)) {
        const row = targeted ? working[part.index] : working.length === 1 ? working[0] : working.find(needsAmount)
        if (!row || sharedSpeech.test(part.text)) { review = 'Для какой операции вы уточняете сумму? Укажите её номер.'; break }
        const amount = exactPaymentAmount(detail)
        if (amount) row.amount = amount
        else {
          const evidence = amountEvidence(detail)
          if (evidence.amount === undefined && !/(?:не знаю|не помню)/u.test(detail)) {
            review = askAmount(row, working.indexOf(row))
            break
          }
          row.amount = null
          if (evidence.values.length > 1) row.values = evidence.values
        }
      }
      for (const [key, val] of Object.entries(fields)) {
        const pending = working.filter(item => !item[key])
        const targets = targeted ? [working[part.index]] : sharedSpeech.test(part.text) || working.length === 1 ? working : pending
        if (!targets.length) { review = 'К какой операции относится уточнение? Укажите её номер.'; break }
        for (const row of targets) row[key] = val
      }
      if (review) break
    }
    if (!review) items.splice(0, items.length, ...working)
  }
  const missingAmount = items.findIndex(needsAmount)
  if (missingAmount !== -1) return { question: askAmount(items[missingAmount], missingAmount) }
  for (const [isMissing, label] of [
    [row => !row.day && !row.clock, 'дату и время'], [row => !row.day, 'дату'], [row => !row.clock, 'время'],
    [row => !row.paymentMethod, 'способ оплаты'],
  ]) {
    const pending = items.flatMap((row, i) => isMissing(row) ? [i] : [])
    if (pending.length) return { question: `Укажите ${label} ${pending.length === 1
      ? `для ${speechKinds[items[pending[0]].kind][3]} (операция № ${pending[0] + 1})`
      : `для ${pending.length === items.length ? 'всех операций' : `операций № ${pending.map(i => i + 1).join(', ')}`}`}.` }
  }
  if (review) return { question: review }
  const patches = items.map(({ kind, values, day, clock, ...patch }) => ({ ...patch,
    date: paymentInstant({ day, clock }, context),
  }))
  if (patches.some(patch => !patch.date)) return { question: 'Уточните дату и время: такого местного времени нет.' }
  return { items: patches }
}

export function aiTransactionQuestion(text, steps, paymentRequest = parseAiTransactionRequest(text)) {
  const { requested, count, items } = paymentRequest
  if (!requested) return ''
  const payments = steps.filter((step) => step.entity === 'transaction' && step.operation === 'create')
  if (!payments.length || (count !== null && payments.length !== count))
    return count ? 'Запрошено операций — ' + count + ', распознано — ' + payments.length + '. Уточните сумму и направление каждой операции.'
      : 'Не удалось подготовить новую транзакцию. Уточните сумму и направление операции.'
  // Match each requested row once, even when the model reverses the order.
  const remaining = payments.map(({ patch }) => patch)
  for (const item of [...items].sort((a, b) => Object.keys(b).length - Object.keys(a).length)) {
    const index = remaining.findIndex((row) => Object.entries(item).every(([k, v]) => row[k] === v))
    if (index < 0) return 'Данные операций расходятся с запросом. Уточните сумму, направление и способ оплаты для каждой транзакции.'
    remaining.splice(index, 1)
  }
  return ''
}
