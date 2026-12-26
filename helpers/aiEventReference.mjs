import { getAiDraftToday, getZonedParts, localDateTimeToIso } from './aiEventDraftHints.mjs'

const months = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ')
const calendarDateSource = String.raw`(?:\d{1,2}\s+(?:${months.join('|')})|\d{1,2}[./]\d{1,2})(?:[./\s]+20\d{2}(?:\s+года)?)?`
const smallNumbers = 'ноль один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать девятнадцать'.split(' ')
const tens = ['двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто']
const units = ['одна', 'две', ...smallNumbers.slice(1, 10)]
const numberSource = String.raw`\d+|(?:${tens.join('|')})(?:\s+(?:${units.join('|')}))?|${smallNumbers.join('|')}|одна|две`
const hours = String.raw`\s+час(?:а|ов)?(?!\p{L})`
const minutes = String.raw`\s+минут(?:а|ы|у)?(?!\p{L})`
const clockWithUnits = (prefix = '?:') => String.raw`(${prefix}${numberSource})${hours}(?:\s+(?:и\s+)?(${prefix}${numberSource})${minutes})?`
const unitsClock = new RegExp(`^${clockWithUnits('')}$`, 'u')
const clockEnd = String.raw`(?![\p{L}\d]|[:.]\d)`
const amountTail = String.raw`(?!\s*(?:₽|(?:тыс(?:яч[аи]?)?|руб(?:л(?:ей|я|ь))?|р)(?![\p{L}\d])))`
const workClockSource = String.raw`(?:\d+(?:[:.]\d+)+${amountTail}|${clockWithUnits()})${clockEnd}`
const workClockReply = new RegExp(String.raw`^(?:в\s+)?(?<clock>${workClockSource})$`, 'iu')
const paymentClockSource = String.raw`(?:\d{1,2}:\d{2}${amountTail}|${clockWithUnits()})${clockEnd}`
export const paymentDateTimeSource = String.raw`${calendarDateSource}\s+(?:в\s+)?${paymentClockSource}`
const paymentDateTime = new RegExp(String.raw`^(?<date>${calendarDateSource})\s+(?:в\s+)?(?<clock>${paymentClockSource})$`, 'iu')
const predicate = String.raw`(?:(?:котор(?:ое|ый|ая)\s+)?(?:прош[её]л|прошл[оа]|состоял(?:ся|ось|ась)|был[оа]?|будет|пройд[её]т)\s+)`
const workName = '(?:мероприяти[еяюи]|мероприятием|заказ(?:а|у|е|ом)?|заявк[аеиу]|свадьб[аеуы]|юбиле[йяюе]|корпоратив[ауе]?)'
// Без единиц измерения отличаем минуты от количества по единственному числу «транзакцию».
const spokenPair = String.raw`(${numberSource})\s+(${numberSource})`
const spokenClock = new RegExp(`^${spokenPair}$`, 'iu')
const workDate = new RegExp(String.raw`(?<!\p{L})${workName}\s*,?\s*${predicate}?(?:от\s+|на\s+)?(?<date>${calendarDateSource})(?![\p{L}\d])(?<time>(?:\s*,\s*|\s+)(?:${predicate}в\s+|(?:в\s+)?)(?<clock>${workClockSource}|(?<=в\s)${spokenPair}(?=\s+тран[зс]акцию(?!\p{L}))))?`, 'iu')

function readDate(value) {
  const [day, month, year] = value.toLowerCase().split(/[./\s]+/u)
  return { day: Number(day), month: Number(month) || months.indexOf(month) + 1, year: Number(year) }
}

function readNumber(value) {
  const [first, second] = value.toLowerCase().split(/\s+/u)
  if (/^\d{1,2}$/u.test(value)) return Number(value)
  if (first === 'одна') return 1
  if (first === 'две') return 2
  const ten = tens.indexOf(first)
  if (ten >= 0) return (ten + 2) * 10 + (second ? readNumber(second) : 0)
  const small = smallNumbers.indexOf(first)
  return !second && small >= 0 ? small : NaN
}

function readClock(value) {
  const compact = /^(\d{1,2})[:.](\d{2})$/u.exec(value)
  const match = compact || unitsClock.exec(value.toLowerCase()) || spokenClock.exec(value)
  if (!match) return null
  const hour = readNumber(match[1]), minute = readNumber(match[2] ?? '0')
  return hour < 24 && minute < 60 ? { hour, minute } : null
}

const offsets = { позавчера: -2, вчера: -1, сегодня: 0, сейчас: 0, завтра: 1, послезавтра: 2 }

const sameDay = /в (?:тот же день|день (?:работы|мероприятия|заказа))/iu
const dayHint = new RegExp(`(?<!\\p{L})(?:${Object.keys(offsets).join('|')})(?!\\p{L})|\\d{1,2}(?:[./-]\\d{1,2}|\\s+(?:${months.join('|')}))`, 'iu')

// A hint avoids asking twice. Validate the actual local date separately below.
export const hasPaymentDayHint = source => sameDay.test(source) || dayHint.test(source)

export function paymentDayMentioned(date, source, event, timeZone, now) {
  const instant = new Date(date)
  const local = getAiDraftToday(instant, timeZone)
  if (sameDay.test(source) && local === getAiDraftToday(new Date(event.eventDate), timeZone)) return true
  for (const [word, offset] of Object.entries(offsets)) {
    if (!new RegExp('(?<!\\p{L})' + word + '(?!\\p{L})', 'iu').test(source)) continue
    const target = new Date(getAiDraftToday(now, timeZone))
    target.setUTCDate(target.getUTCDate() + offset)
    if (target.toISOString().slice(0, 10) === local) return true
  }
  const { year, month, day } = getZonedParts(instant, timeZone)
  const pattern = '(?<!\\d)0?' + day + '(?:[./]0?' + month + '|\\s+' + months[month - 1] + ')(?:[./ ](20\\d\\d))?(?![\\p{L}\\d])'
  return source.includes(local) || [...source.matchAll(new RegExp(pattern, 'giu'))].some(match => !match[1] || Number(match[1]) === year)
}

export function aiTimeZone(value) {
  try {
    if (value) return new Intl.DateTimeFormat('ru', { timeZone: value }).resolvedOptions().timeZone
  } catch { /* Older settings can contain a label instead of an IANA zone. */ }
  return 'Asia/Krasnoyarsk'
}

// Limit the aggregate to questions about all works for a single month. A
// named client or a day in the question must never get a company-wide total.
export function aiDebtMonth(text, timeZone, now = new Date()) {
  const phrase = text.trim().toLowerCase()
  const match = /^(?:(?:подскажи|пожалуйста|скажи)[, ]+)*(?:сколько (?:мне |нам |ещ[её] |клиенты )*должны|какой (?:общий )?долг|сколько осталось (?:оплатить|получить)) (?:за|по|на) (?:все |всем )?(?:(?:мероприятиям?|заказам?|заказы) (?:за |в )?)?([а-яё]+)(?: (?:мероприятиям?|заказам?|заказы))?(?: (20\d\d)(?: года)?)?[?!.]*$/u.exec(phrase)
  if (!match) return null
  const month = ['январ', 'феврал', 'март', 'апрел', 'ма[йяе]', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр']
    .findIndex(stem => new RegExp('^' + stem + '(?:ь|а|е|я|ь?ские|ь?ским|овские|овским)?$').test(match[1])) + 1
  if (!month) return null
  const year = Number(match[2]) || getZonedParts(now, timeZone).year
  const firstDay = month => new Date(localDateTimeToIso({ year, month, day: 1, hour: 0, minute: 0 }, timeZone))
  const start = firstDay(month)
  return { start, end: firstDay(month + 1), label: start.toLocaleString('ru-RU', { timeZone, month: 'long', year: 'numeric' }) }
}

// Use a date to narrow the database query only when it qualifies the parent
// work item. Dates on a payment, a task or the destination of a move are distinct.
export function aiEventReference(text, timeZone, now = new Date(), { newWork = false } = {}) {
  const [initial, ...answers] = text.split(/\nвопрос помощника:/iu)
  const originalMatch = workDate.exec(initial)
  let match = originalMatch
  let timeReply
  const referenceReplies = []
  for (const turn of answers) {
    const [question, answer] = turn.toLowerCase().split('\nуточнение:')
    if (!answer || !/(совпадений нет|уточните время начала|какую запись|дату и время начала|к какой записи|дата или время выбранной записи)/u.test(question)) continue
    const reply = answer.trim().replace(/[.!]$/u, '')
    const candidate = workDate.test(reply) ? reply : 'мероприятия ' + reply
    const found = workDate.exec(candidate)
    if (found) {
      match = found
      timeReply = undefined
      // Selecting a record does not consume any other instructions in the reply.
      const before = candidate.slice(0, found.index).trim()
      const after = candidate.slice(found.index + found[0].length).trim()
      if ((!before || /^(?:за|для|по|к|в)$/u.test(before)) && !after) referenceReplies.push(answer.trim())
    } else if (match) {
      const clock = workClockReply.exec(reply)
      if (clock) {
        timeReply = clock
        referenceReplies.push(answer.trim())
      }
    }
  }
  if (!match) return null
  const { day, month, year: explicitYear } = readDate(match.groups.date)
  const clock = timeReply?.groups.clock ?? match.groups.clock
  const hasTime = Boolean(clock)
  const time = hasTime ? readClock(clock) : { hour: 0, minute: 0 }
  const invalidDate = { question: 'Проверьте дату и время начала. Такое время не найдено в календаре.' }
  if (!time) return invalidDate
  const { hour, minute } = time
  let year = explicitYear || getZonedParts(now, timeZone).year
  const instant = () => new Date(localDateTimeToIso({ year, month, day, hour, minute }, timeZone))
  let start = instant()
  const past = /(?:прош|состоял|был)/iu.test(match[0])
  // Search stays in the current year, but a new booking in January can follow December.
  if (!explicitYear && newWork && !past && getAiDraftToday(start, timeZone) < getAiDraftToday(now, timeZone)) {
    year++
    start = instant()
  }
  if (!explicitYear && start > now && past) {
    year--
    start = instant()
  }
  const zoned = getZonedParts(start, timeZone)
  if (zoned.day !== day || zoned.month !== month || zoned.hour !== hour || zoned.minute !== minute)
    return invalidDate
  const end = hasTime ? new Date(+start + 60000) :
    new Date(localDateTimeToIso({ year, month, day: day + 1, hour: 0, minute: 0 }, timeZone))
  const date = timeReply
    ? match[0].slice(0, match[0].length - (match.groups.time?.length ?? 0)) + ' ' + timeReply[0]
    : match[0]
  return {
    start, end, hasTime, year,
    label: start.toLocaleString('ru-RU', {
      timeZone, dateStyle: 'short', ...(hasTime ? { timeStyle: 'short' } : {}),
    }),
    date: date.toLowerCase(),
    originalDate: originalMatch?.[0],
    referenceReplies,
  }
}

export function aiPaymentDateTime(value, timeZone, workYear) {
  const match = paymentDateTime.exec(value)
  if (!match || match[0] !== value) return null
  const time = readClock(match.groups.clock)
  const { day, month, year: explicitYear } = readDate(match.groups.date)
  const year = explicitYear || workYear
  if (!time || !Number.isInteger(year)) return null
  const { hour, minute } = time
  const iso = localDateTimeToIso({ year, month, day, hour, minute }, timeZone)
  const local = getZonedParts(new Date(iso), timeZone)
  return local.year === year && local.month === month && local.day === day &&
    local.hour === hour && local.minute === minute ? iso : null
}
