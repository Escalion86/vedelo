// Only an instruction to add money movements can override the default voice
// route. A price, an expected deposit or a request for information cannot.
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
const normalize = (text) => text.toLowerCase().replace(/ё/g, 'е').replace(/\s+/gu, ' ').trim()
  .replace(/\p{L}+/gu, (word) => Object.hasOwn(numbers, word) ? numbers[word] : word)
  .replace(/(?<!\d)([2-9])0 ([1-9])(?!\d)/g, '$1$2')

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

const methodHints = {
  cash: /(?<!\p{L})нал(?:ичн|ичк|ом)/iu,
  transfer: /перевод|карт[ауые]|сбп|безнал/iu,
  account: /расч[её]тн\p{L}* сч[её]т|р\/с/iu,
  barter: /бартер/iu,
  obligation: /обязательств|обещал|должен|должна|в долг/iu,
}

export const paymentMethodsInText = source =>
  Object.keys(methodHints).filter(key => methodHints[key].test(source))
const ordinalRoots = ['перв', 'втор', 'трет', 'четверт', 'пят', 'шест', 'седьм', 'восьм', 'девят', 'десят', 'одиннадцат', 'двенадцат']
const ordinalPattern = new RegExp('(?<!\\p{L})(' + ordinalRoots.join('|') + ')(?:ый|ой|ая|ую|ому|ий|ья|ью|ей)(?!\\p{L})', 'gu')

// A reply containing only a row number and a new amount can be applied to
// the displayed order without asking a provider to regenerate the other rows.
export function paymentAmountCorrection(reply) {
  const text = normalize(reply)
  const [ordinal] = text.matchAll(ordinalPattern)
  if (!ordinal || ordinal.index !== 0) return null
  const rest = text.slice(ordinal[0].length).trim()
  if (!/^(?:(?:тран[зс]акция|сумма|платеж|операция)\s*)?(?:[—–:-]\s*|на\s+)?\d[\d ]*(?:[.,]\d{1,2})?\s*(?:тыс(?:яч[аи]?)?\.?|[кk])?\s*(?:руб(?:л(?:ей|я|ь))?|р|₽)?[.!]?$/u.test(rest)) return null
  const values = amounts(rest, { correction: true })
  return values.length === 1 ? { index: ordinalRoots.indexOf(ordinal[1]), amount: values[0] } : null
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

export function aiTransactionQuestion(text, steps) {
  const { requested, count, items } = parseAiTransactionRequest(text)
  if (!requested) return ''
  const payments = steps.filter((step) => step.entity === 'transaction' && step.operation === 'create')
  if (!payments.length || (count !== null && payments.length !== count))
    return count ? 'Запрошено операций — ' + count + ', распознано — ' + payments.length + '. Уточните сумму и направление каждой операции.'
      : 'Не удалось подготовить новую транзакцию. Уточните сумму и направление операции.'
  // Match each requested row once, even when the model reverses the order.
  const remaining = payments.map(({ patch }) => patch)
  for (const item of items.sort((a, b) => Object.keys(b).length - Object.keys(a).length)) {
    const index = remaining.findIndex((row) => Object.entries(item).every(([k, v]) => row[k] === v))
    if (index < 0) return 'Данные операций расходятся с запросом. Уточните сумму, направление и способ оплаты для каждой транзакции.'
    remaining.splice(index, 1)
  }
  return ''
}
