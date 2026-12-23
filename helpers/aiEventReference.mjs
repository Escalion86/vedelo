import { getAiDraftToday, getZonedParts, localDateTimeToIso } from './aiEventDraftHints.mjs'

const months = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ')
export const paymentDateTimeSource = String.raw`(?:\d{1,2}\s+(?:${months.join('|')})|\d{1,2}[./]\d{1,2})(?:[./\s]+20\d{2}(?:\s+года)?)?\s+(?:в\s+)?\d{1,2}:\d{2}(?![\d:])`
const workDate = /(?:^|[^\p{L}])(?:мероприяти[еяюи]|мероприятием|заказ(?:а|у|е|ом)?|заявк[аеиу]|свадьб[аеуы]|юбиле[йяюе]|корпоратив[ауе]?)\s*,?\s*(?:(?:котор(?:ое|ый|ая)\s+)?(?:прош[её]л|прошл[оа]|состоял(?:ся|ось|ась)|был[оа]?|будет|пройд[её]т)\s+)?(?:от\s+|на\s+)?(?:(\d{1,2})\s+(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)|(\d{1,2})[./](\d{1,2}))(?:[./\s]+(20\d{2})(?:\s+года)?)?(?![\p{L}\d])(?:\s*,?\s*(?:в\s+)?([01]?\d|2[0-3])[:.]([0-5]\d)(?!\d))?/iu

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
  const [initial, ...answers] = text.toLowerCase().split('\nвопрос помощника:')
  let request = initial
  const referenceReplies = []
  for (const turn of answers) {
    const [question, answer] = turn.split('\nуточнение:')
    if (!answer || !/(совпадений нет|уточните время начала|какую запись|дату и время начала|к какой записи|дата или время выбранной записи)/u.test(question)) continue
    const reply = answer.trim().replace(/[.!]$/u, '')
    const candidate = workDate.test(reply) ? reply : 'мероприятия ' + reply
    const found = workDate.exec(candidate)
    if (found) {
      request = candidate
      // Selecting a record does not consume any other instructions in the reply.
      const before = candidate.slice(0, found.index).trim()
      const after = candidate.slice(found.index + found[0].length).trim()
      if ((!before || /^(?:за|для|по|к|в)$/u.test(before)) && !after) referenceReplies.push(answer.trim())
    } else if (/^(?:в )?\d\d?[:.]\d\d$/u.test(reply) && workDate.test(request)) {
      request = request.replace(workDate, part => part.replace(/\s*,?\s*(?:в\s+)?\d{1,2}[:.]\d\d$/u, '') + ' ' + reply)
      referenceReplies.push(answer.trim())
    }
  }
  const originalMatch = workDate.exec(initial)
  const match = workDate.exec(request)
  if (!match) return null
  const day = Number(match[1] || match[3])
  const month = match[2] ? months.indexOf(match[2]) + 1 : Number(match[4])
  const hasTime = Boolean(match[6])
  if (!hasTime && /^\s*,?\s*(?:в\s+)?\d{1,2}[:.]\d/u.test(request.slice(match.index + match[0].length)))
    return { question: 'Проверьте дату и время начала. Такое время не найдено в календаре.' }
  const hour = Number(match[6] || 0)
  const minute = Number(match[7] || 0)
  let year = Number(match[5]) || getZonedParts(now, timeZone).year
  const instant = () => new Date(localDateTimeToIso({ year, month, day, hour, minute }, timeZone))
  let start = instant()
  const past = /(?:прош|состоял|был)/u.test(match[0])
  // Search stays in the current year, but a new booking in January can follow December.
  if (!match[5] && newWork && !past && getAiDraftToday(start, timeZone) < getAiDraftToday(now, timeZone)) {
    year++
    start = instant()
  }
  if (!match[5] && start > now && past) {
    year--
    start = instant()
  }
  const zoned = getZonedParts(start, timeZone)
  if (zoned.day !== day || zoned.month !== month || zoned.hour !== hour || zoned.minute !== minute)
    return { question: 'Проверьте дату и время начала. Такое время не найдено в календаре.' }
  const end = hasTime ? new Date(+start + 60000) :
    new Date(localDateTimeToIso({ year, month, day: day + 1, hour: 0, minute: 0 }, timeZone))
  return {
    start, end, hasTime, year,
    label: start.toLocaleString('ru-RU', {
      timeZone, dateStyle: 'short', ...(hasTime ? { timeStyle: 'short' } : {}),
    }),
    date: match[0].trim(),
    originalDate: originalMatch?.[0].trim(),
    referenceReplies,
  }
}

export function aiPaymentDateTime(value, timeZone, workYear) {
  const match = new RegExp(`^(?:${paymentDateTimeSource})$`, 'u').test(value) && workDate.exec(`мероприятие ${value}`)
  if (!match?.[6] || match[0] !== `мероприятие ${value}`) return null
  const year = Number(match[5]) || workYear
  const day = Number(match[1] || match[3])
  const month = match[2] ? months.indexOf(match[2]) + 1 : Number(match[4])
  const hour = Number(match[6]), minute = Number(match[7])
  const iso = localDateTimeToIso({ year, month, day, hour, minute }, timeZone)
  const local = getZonedParts(new Date(iso), timeZone)
  return local.year === year && local.month === month && local.day === day &&
    local.hour === hour && local.minute === minute ? iso : null
}
