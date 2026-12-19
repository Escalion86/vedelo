// Изолированный макет. Все изменения живут только до перезагрузки этой страницы.
const variant = { '?a': 'a', '?b': 'b', '?c': 'c', '?d': 'd' }[location.search] || 'a'
document.body.classList.add(variant)
const main = document.querySelector('main')
const nav = document.querySelector('nav')
const sheet = document.querySelector('dialog')
const live = document.querySelector('#status')
const paths = {
  calendar:
    'M6 3v4m12-4v4M3 10h18M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM8 14h.1m3.9 0h.1m3.9 0h.1M8 17.5h.1m3.9 0h.1',
  clock: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  phone: 'M5 3h3l2 5-2.5 2A14 14 0 0 0 14 16.5l2-2.5 5 2v3a2 2 0 0 1-2 2A17 17 0 0 1 3 5q0-2 2-2Z',
  person: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21q0-7 8-7t8 7',
  users:
    'M13 8a3.7 3.7 0 1 1-7.4 0 3.7 3.7 0 0 1 7.4 0ZM2 20q0-6 7.3-6t7.3 6M16 4.5q6 3.2 0 7M18 14q4 1 4 6',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M6 18 18 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  next: 'm9 6 6 6-6 6',
  prev: 'm15 6-6 6 6 6',
  dot: 'M12 12h.01',
  check: 'm4 12 5 5L20 6',
  pin: 'M19 10q0 5-7 12-7-7-7-12a7 7 0 1 1 14 0Zm-5 0a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  list: 'M9 6h12M9 12h12M9 18h12M3 6l1 1 2-2m-3 7 1 1 2-2m-3 7 1 1 2-2',
  menu: 'M3 6h18M3 12h18M3 18h18',
  file: 'M14 3H6q-2 0-2 2v14q0 2 2 2h12q2 0 2-2V9Zm0 0v6h6M8 13h8m-8 4h6',
  wallet:
    'M20 9V7H6a2 2 0 1 1 0-4h11v4M4 5v13a2 2 0 0 0 2 2h14v-5m1 0h-5a2 2 0 0 1 0-5h5ZM16.5 12.5h.01',
  work: 'M5 7h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V9q0-2 2-2Zm4 0V4h6v3m-12 5q9 3 18 0m-9 0v3',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  move: 'M5 5h14q2 0 2 2v5M3 10h18M7 3v4m10-4v4M3 7v12q0 2 2 2h5m2-4h9m-4-4 4 4-4 4',
  focus: 'M12 3 14.7 9l6.3.8-4.7 4.6 1.2 6.4L12 17.6l-5.5 3.2 1.2-6.4L3 9.8 9.3 9Z',
}
const icon = (name) => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const btn = (act, content, cls = '', label = '') =>
  `<button type="button" class="${cls}" data-act="${act}"${label ? ` aria-label="${esc(label)}" title="${esc(label)}"` : ''}>${content}</button>`
const symbol = (act, name, label) => btn(act, icon(name), 'square', label)
const rub = (n) => new Intl.NumberFormat('ru-RU', { useGrouping: 'always' }).format(n) + '\u00a0₽'
const today = '2026-12-15'
const tomorrow = '2026-12-16'
const later = '2026-12-17'
const initial = [
  {
    id: 1,
    name: 'Анна Белова',
    job: 'Семейная съёмка',
    task: 'Перезвонить',
    date: '2026-12-14',
    time: '16:00',
    icon: 'phone',
  },
  {
    id: 2,
    name: 'Кирилл Орлов',
    job: 'Съёмка интерьера',
    task: 'Отправить смету',
    date: today,
    time: '11:30',
    icon: 'file',
  },
  {
    id: 3,
    name: 'Ирина Соколова',
    job: 'Свадьба 26 декабря',
    task: 'Задаток',
    date: today,
    time: '14:00',
    icon: 'wallet',
    deposit: 8000,
    total: 32000,
  },
  { id: 4, name: 'Олег Миронов', job: 'Деловой портрет', task: 'Назначить контакт', icon: 'person' },
  {
    id: 5,
    name: 'Мария Волкова',
    job: 'Репортажная съёмка',
    task: 'Уточнить адрес',
    date: tomorrow,
    time: '10:00',
    icon: 'pin',
  },
  {
    id: 6,
    name: 'Максим Лебедев',
    job: 'Студийная съёмка',
    task: 'Согласовать время',
    date: later,
    time: '12:00',
    icon: 'clock',
  },
]
let rows, selected, focused, offset, undo, timer, back
const dateOf = (iso) => new Date(iso + 'T12:00:00')
const fmt = (iso) =>
  dateOf(iso)
    .toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'short',
      ...(iso.slice(0, 4) !== '2026' ? { year: 'numeric' } : {}),
    })
    .replace(/\.$/, '')
const label = (iso) =>
  !iso
    ? 'Без даты'
    : iso === today
      ? 'Сегодня'
      : iso === tomorrow
        ? 'Завтра'
        : iso === '2026-12-14'
          ? 'Вчера'
          : fmt(iso)
const when = (r) => (r.date ? label(r.date) + ', ' + r.time : 'Без следующего шага')
const due = (r) => !!r.date && !r.done && (r.date < today || (r.date === today && r.time < '10:00'))
const group = (r) =>
  r.done
    ? 'done'
    : !r.date
      ? 'free'
      : due(r)
        ? 'late'
        : r.date === today
          ? 'day'
          : r.date === tomorrow
            ? 'next'
            : 'future'
const sequence = ['late', 'free', 'day', 'next', 'future', 'done']
const names = {
  late: 'Просрочено',
  free: 'Без следующего шага',
  day: 'Сегодня',
  next: 'Завтра',
  future: 'Позднее',
  done: 'Выполнено',
}
const count = (key) => rows.filter((r) => group(r) === key).length
const openRows = () => rows.filter((r) => !r.done)
const sorted = () =>
  [...rows].sort(
    (a, b) =>
      sequence.indexOf(group(a)) - sequence.indexOf(group(b)) ||
      ((a.date || '') + a.time).localeCompare((b.date || '') + b.time)
  )
const title = (r) =>
  r.deposit ? (r.done ? 'Получено ' : 'Жду задаток ') + rub(r.paid || r.deposit) : r.task
const desc = (r) => (r.done && r.paid ? 'Осталось ' + rub(r.total - r.paid) : r.job)
const style = (r) =>
  r.done ? 'done' : due(r) ? 'late' : !r.date ? 'free' : r.deposit ? 'cash' : 'normal'
const avatar = (r) => `<span class="avatar ${style(r)}">${icon(r.done ? 'check' : r.icon)}</span>`
function reset() {
  if (sheet.open) sheet.close()
  rows = structuredClone(initial)
  selected = today
  offset = 0
  focused = 1
  undo = null
  hideMessage()
  render()
  main.scrollTop = 0
}
function hideMessage() {
  clearTimeout(timer)
  live.replaceChildren()
}
function message(text, reversible = false) {
  hideMessage()
  live.innerHTML =
    `<span>${esc(text)}</span>` +
    (reversible ? btn('undo', 'Отменить') : '') +
    symbol('hide', 'close', 'Скрыть уведомление')
  if (!reversible) timer = setTimeout(hideMessage, 5500)
}
function pageHeading() {
  const date = variant === 'b' ? selected : today
  const day = dateOf(date).toLocaleDateString('ru-RU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
  return `<header class="heading"><div><h1>Важное</h1><p>${day[0].toUpperCase() + day.slice(1)}</p></div>
    ${symbol('search', 'search', 'Найти клиента или задачу')}</header>`
}
function navigation() {
  const tabs = [
    ['home', 'focus', 'Важное'],
    ['orders', 'work', 'Заказы'],
    ['new', 'plus', 'Заявка'],
    ['clients', 'users', 'Клиенты'],
    ['menu', 'menu', 'Меню'],
  ]
  nav.innerHTML =
    `<div class="brand"><img alt="" width="34" height="34" src="../../../../public/brand/vedelo-mark.svg">Ведело</div>` +
    tabs
      .map(([action, key, text]) =>
        btn(action, icon(key) + `<span>${text}</span>`, action, action === 'new' ? 'Новая заявка' : text)
      )
      .join('')
  nav.querySelector('.home').setAttribute('aria-current', 'page')
}
function actions(r, compact = false) {
  if (r.done)
    return r.paid
      ? btn('view-' + r.id, 'Открыть оплату', 'sub')
      : btn('again-' + r.id, 'Вернуть в работу', 'sub')
  if (!r.date)
    return btn('assign-' + r.id, icon('calendar') + 'Назначить контакт', compact ? 'solid' : 'sub')
  const change = btn('move-' + r.id, icon('move') + 'Перенести', 'sub', 'Перенести · ' + r.name)
  const finish = r.deposit
    ? btn('pay-' + r.id, 'Записать задаток', compact ? 'solid' : 'sub')
    : btn('done-' + r.id, icon('check') + 'Готово', compact ? 'solid' : 'sub', 'Готово · ' + r.name)
  if ((variant === 'a' || variant === 'd') && !compact && !r.deposit && r.date <= today)
    return (
      finish +
      btn('tomorrow-' + r.id, 'На завтра', 'sub', 'Перенести на завтра · ' + r.name) +
      btn('move-' + r.id, icon('move'), 'sub custom', 'Перенести на другую дату · ' + r.name)
    )
  return finish + change
}
function rowText(r) {
  if (!r.date && variant === 'a')
    return `<span class="copy"><strong>${esc(r.name)}</strong><span>${esc(r.job)}</span></span>`
  return `<span class="copy"><strong>${esc(title(r))}</strong><span>${esc(r.name)}</span></span>`
}
function compactRow(r) {
  return btn(
    'view-' + r.id,
    avatar(r) +
      rowText(r) +
      `<span class="short ${style(r)}">${r.done ? 'Готово' : !r.date ? 'Заявка' : r.date === today && !due(r) ? r.time : label(r.date)}</span>` +
      icon('next'),
    'row'
  )
}
function heading(key, n = count(key)) {
  return `<h2 class="${key}">${names[key]} <span>${n}</span></h2>`
}
function listCard(r) {
  return `<article class="card ${style(r)}">
    ${btn('view-' + r.id, avatar(r) + rowText(r) + (r.date ? `<span class="short ${style(r)}">${r.done ? 'Готово' : (r.date === today || r.date === tomorrow) && !due(r) ? r.time : when(r)}</span>` : '') + icon('next'), 'summary')}
    <div class="actions">${actions(r)}</div>
  </article>`
}
function completed() {
  const done = rows.filter((r) => r.done)
  return done.length
    ? `<section>${heading('done')}<div class="stack">${done.map(compactRow).join('')}</div></section>`
    : ''
}
function urgency() {
  const sections = sequence
    .slice(0, -1)
    .filter((k) => count(k))
    .map(
      (key) => `<section id="g-${key}">${heading(key)}
    ${sorted()
      .filter((r) => group(r) === key)
      .map(listCard)
      .join('')}</section>`
    )
  return `<div class="columns">${sections.join('') || empty()}${completed()}</div>`
}
function empty() {
  return `<div class="empty">${icon('check')}<strong>Все дела выполнены</strong>${btn('new', 'Создать заявку', 'sub')}</div>`
}
function weekDate(i) {
  const d = dateOf('2026-12-14')
  d.setDate(d.getDate() + offset * 7 + i)
  return d.toISOString().slice(0, 10)
}
function week() {
  const first = dateOf(weekDate(0)),
    last = dateOf(weekDate(6))
  const month = (d) => d.toLocaleString('ru-RU', { month: 'long' })
  const m =
    month(first) +
    (first.getMonth() === last.getMonth() ? '' : ' — ' + month(last)) +
    ' ' +
    last.getFullYear()
  return `<div class="month">${symbol('prevWeek', 'prev', 'Предыдущая неделя')}<b>${m}</b>${symbol('nextWeek', 'next', 'Следующая неделя')}</div>
    <div class="week">${['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
      .map((day, i) => {
        const date = weekDate(i),
          n = openRows().filter((r) => r.date === date).length
        return `<button class="${n ? 'busy' : ''}" data-act="date-${date}" aria-pressed="${date === selected}" aria-label="${fmt(date)}, дел в плане — ${n}">${day}<b>${+date.slice(-2)}</b></button>`
      })
      .join('')}</div>`
}
function scheduledRow(r) {
  const date = variant === 'd' && group(r) === 'future' ? `<span>${fmt(r.date)}</span>` : ''
  return `<article class="stop ${style(r)}">
    <time datetime="${r.date}T${r.time}">${date}${r.time}</time><div>
    ${btn('view-' + r.id, rowText(r) + icon('next'), 'summary')}
    <p>${due(r) ? 'Просрочено · ' : ''}${esc(desc(r))}</p>
    <div class="actions">${actions(r)}</div></div></article>`
}
function timeline() {
  const reminders = sorted().filter((r) => !r.done && ((due(r) && r.date !== selected) || !r.date))
  const planned = sorted().filter((r) => r.date === selected && !r.done)
  return `<div class="schedule"><div><div class="calendar">${week()}</div>
    <div class="pending">${reminders.map((r) => btn('view-' + r.id, avatar(r) + `<span class="copy"><b class="${style(r)}">${due(r) ? 'Просрочено · ' + when(r) : 'Нет следующего контакта'}</b><strong>${esc(r.name)}</strong><span>${esc(r.date ? title(r) : r.job)}</span></span>` + icon('next'), 'row')).join('')}</div></div>
    <div><h2>${label(selected)} ${selected !== today ? btn('today', 'К сегодня', 'link') : ''}</h2>
    <div class="rail">${
      planned.map(scheduledRow).join('') || '<p>На этот день дел нет</p>'
    }</div>
    ${completed()}</div></div>`
}
function priorityRow(r) {
  const status = due(r) ? 'Просрочено · ' + when(r) : names.free
  const summary = `<span class="copy">
    <b class="${style(r)}">${status}</b>
    <strong>${esc(r.name)}</strong>
    <span>${esc(r.date ? title(r) : r.job)}</span>
  </span>`
  return `<article class="priority">
    ${btn('view-' + r.id, avatar(r) + summary + icon('next'), 'summary')}
    <div class="actions">${actions(r)}</div>
  </article>`
}
function agenda() {
  const queue = sorted()
  const priority = queue.filter((r) => due(r) || (!r.date && !r.done))
  const days = ['day', 'next', 'future']
    .map((key) => {
      const items = queue.filter((r) => group(r) === key)
      if (!items.length) return ''
      return `<section id="g-${key}">${heading(key, items.length)}
        <div class="rail">${items.map(scheduledRow).join('')}</div></section>`
    })
    .join('')
  const pending = priority.length
    ? `<section class="pending" aria-label="Требуют внимания">${priority.map(priorityRow).join('')}</section>`
    : ''
  const rest = days + completed()
  return `<div class="agenda${pending && rest ? ' schedule' : ''}">${pending}
    ${rest ? `<div class="days">${rest}</div>` : pending ? '' : empty()}</div>`
}
function focusView() {
  const queue = sorted().filter((r) => !r.done)
  const r = queue.find((r) => r.id === focused) || queue[0]
  if (!r) return empty() + completed()
  focused = r.id
  const rest = queue.filter((x) => x !== r)
  return `<div class="focusGrid"><div class="feature">
    <div class="pager"><span>${queue.indexOf(r) + 1} из ${queue.length}</span>${rest.length ? symbol('before', 'prev', 'Предыдущее дело') + symbol('after', 'next', 'Следующее дело') : ''}</div>
    <div class="due">${icon(r.icon)}${due(r) ? 'Просрочено · ' : ''}${when(r)}</div>
    <h2>${esc(title(r))}</h2>
    ${btn('view-' + r.id, esc(r.name) + icon('next'), 'who')}
    <p>${esc(desc(r))}</p>
    <div class="actions">${actions(r, true)}</div>
    </div>
    <div>${rest.length ? `<h2>Ещё в работе <span>${rest.length}</span></h2><div class="stack">${rest.map(compactRow).join('')}</div>` : ''}${completed()}</div></div>`
}
function render() {
  const views = { a: urgency, b: timeline, c: focusView, d: agenda }
  main.innerHTML = pageHeading() + views[variant]()
}

function show(title, content) {
  hideMessage()
  sheet.innerHTML = `<div class="sheetHead"><h2 id="modal-heading">${esc(title)}</h2>${symbol('close', 'close', 'Закрыть')}</div>${content}`
  if (!sheet.open) {
    back = document.activeElement
    sheet.showModal()
  }
  sheet.scrollTop = 0
  sheet.querySelector('input:not([type=date])')?.focus()
}
function dismiss() {
  const prompt = sheet.querySelector('.discard')
  if (prompt) {
    prompt.remove()
    sheet.querySelector('#edit').inert = false
    sheet.querySelector('#edit .solid').focus()
    return
  }
  const editor = sheet.querySelector('#edit')
  if (editor && editor.dataset.initial !== JSON.stringify([...new FormData(editor)])) {
    editor.inert = true
    editor.insertAdjacentHTML(
      'afterend',
      '<div class="discard" role="alert"><p>Закрыть форму и отменить изменения?</p><div class="actions">' +
        btn('discard', 'Закрыть без сохранения', 'sub') +
        btn('keep', 'Продолжить ввод', 'solid') +
        '</div></div>'
    )
    sheet.querySelector('[data-act=keep]').focus()
    return
  }
  sheet.close()
}
sheet.addEventListener('cancel', (e) => {
  e.preventDefault()
  dismiss()
})
function identify(r) {
  return `<div class="identity">${avatar(r)}<div><strong>${esc(r.name)}</strong><p>${esc(r.job)}</p></div></div>`
}
function details(r) {
  const money = r.deposit
    ? `<dl>
    <dt>Заказ</dt><dd>${rub(r.total)}</dd>
    <dt>${r.paid ? 'Получено' : 'Ожидается'}</dt><dd>${rub(r.paid || r.deposit)}</dd>
    ${r.paid ? `<dt>Способ оплаты</dt><dd>${esc(r.method)}</dd><dt>Осталось</dt><dd>${rub(r.total - r.paid)}</dd>` : ''}</dl>`
    : ''
  show(
    r.paid ? 'Задаток получен' : r.done ? 'Задача выполнена' : r.deposit ? 'Ожидается задаток' : r.task,
    identify(r) +
      (r.paid
        ? '<p>Заказ подтверждён</p>'
        : `<p class="${style(r)}">${due(r) ? 'Просрочено · ' : ''}${r.done ? esc(r.task) : when(r)}</p>`) +
      money +
      `<div class="actions">${r.paid ? btn('close', 'Закрыть', 'solid') : actions(r, true)}</div>`
  )
}
function form(kind, r) {
  const move = kind === 'move',
    assign = kind === 'assign',
    payment = kind === 'pay',
    create = kind === 'new'
  const heading = move
    ? 'Перенести на другую дату'
    : assign
      ? 'Назначить контакт'
      : payment
        ? 'Записать задаток'
        : 'Новая заявка'
  const submit = move
    ? 'Перенести'
    : assign
      ? 'Назначить контакт'
      : payment
        ? 'Подтвердить получение'
        : 'Создать заявку'
  const quick = (date, text) => (r.date !== date ? btn('quick-' + date, text, 'sub') : '')
  let fields = ''
  if (create)
    fields = `<label>Клиент<input name="client" autocomplete="off" maxlength="70" required placeholder="Имя и фамилия"></label>
    <label>Что нужно сделать<input name="job" maxlength="96" placeholder="Например, семейная съёмка"></label>`
  if (move || assign)
    fields =
      (move
        ? `<p>${esc(title(r))} · ${when(r)}</p>`
        : `<label>Задача<input name="task" required maxlength="76" value="Связаться с клиентом"></label>`) +
      `<div class="actions quick">${quick(tomorrow, 'Завтра')}${quick(later, 'Послезавтра')}</div>
    <label>Дата<input name="date" type="date" min="${today}" value="${r.date === tomorrow ? later : tomorrow}" required></label>
    <label>Время<input name="time" type="time" value="${r.time || '11:00'}" required></label>`
  if (payment)
    fields = `<label>Сумма задатка, ₽<input name="amount" type="number" inputmode="numeric" min="1" max="${r.total}" required value="${r.deposit}"></label>
    <label>Способ получения<select name="method"><option>Перевод</option><option>Наличные</option><option>Расчётный счёт</option><option>Бартер</option></select></label>
    <p>Подтвердите, только если деньги уже поступили. Заявка станет подтверждённым заказом.</p>`
  show(
    heading,
    (create ? '' : identify(r)) +
      `<form id="edit">${fields}<p class="error" role="alert"></p>
    <div class="actions">${btn('close', 'Отмена', 'sub')}<button class="solid">${submit}</button></div></form>`
  )
  const editor = sheet.querySelector('form')
  editor.dataset.initial = JSON.stringify([...new FormData(editor)])
  editor.onsubmit = (e) => {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(editor))
    const error = (text) => {
      editor.querySelector('.error').textContent = text
    }
    if (create && !f.client.trim()) return error('Введите имя клиента')
    if (assign && !f.task.trim()) return error('Укажите задачу')
    if (move && f.date === r.date && f.time === r.time) return error('Выберите другую дату или время')
    if ((move || assign) && f.date === today && f.time < '10:00')
      return error('Выберите время не раньше 10:00')
    if (create) {
      const item = {
        id: rows.length + 1,
        name: f.client.trim(),
        job: f.job.trim() || 'Новая заявка',
        icon: 'person',
        task: 'Назначить контакт',
      }
      rows.push(item)
      focused = item.id
      render()
      show(
        'Заявка создана',
        identify(item) +
          '<p>Следующий контакт пока не назначен.</p><div class="actions">' +
          btn('close', 'Позже', 'sub') +
          actions(item, true) +
          '</div>'
      )
      main.scrollTop = 0
      return
    }
    if (payment) {
      if (r.paid) return
      r.paid = +f.amount
      r.method = f.method
      r.done = true
      render()
      details(r)
      return
    }
    undo = { ...r }
    if (assign) {
      r.task = f.task.trim()
      r.icon = 'phone'
    }
    r.date = f.date
    r.time = f.time
    if (variant === 'b') selectDay(r.date)
    commit((assign ? 'Контакт назначен' : 'Перенесено') + ' · ' + when(r), true, r)
  }
}
function selectDay(date) {
  selected = date
  offset = Math.floor(Math.round((dateOf(date) - dateOf('2026-12-14')) / 86400000) / 7)
}
function commit(text, reversible, row) {
  if (sheet.open) sheet.close()
  if (variant === 'c') focused = sorted().find((item) => !item.done)?.id
  render()
  const target = main.querySelector('[data-act="view-' + row.id + '"]')
  if (target && variant !== 'c') {
    target.focus({ preventScroll: true })
    const item = variant === 'd' ? target.closest('article') || target : target
    item.scrollIntoView({ block: 'nearest' })
  } else main.scrollTop = 0
  message(text, reversible)
}
function directory(key) {
  const titles = {
    search: 'Поиск',
    orders: 'Заявки и заказы',
    clients: 'Клиенты',
    money: 'Оплаты',
    completed: 'Выполнено',
  }
  const source = sorted().filter((r) =>
    key === 'money' ? r.deposit : key === 'completed' ? r.done : true
  )
  const filter = (text) => {
    const clean = text.toLocaleLowerCase('ru').trim()
    const results = source.filter((r) =>
      [r.name, r.task, r.job].join(' ').toLocaleLowerCase('ru').includes(clean)
    )
    sheet.querySelector('.results').innerHTML =
      results
        .map((r) =>
          btn(
            'view-' + r.id,
            avatar(r) +
              `<span class="copy"><strong>${esc(r.name)}</strong><span>${esc(key === 'orders' ? r.job + (r.paid ? ' · Подтверждено' : '') : title(r))}</span></span>` +
              icon('next'),
            'row'
          )
        )
        .join('') ||
      (source.length ? '<p>Совпадений нет. Измените запрос.</p>' : '<p>Выполненных дел пока нет</p>')
  }
  show(
    titles[key],
    (key === 'search'
      ? '<input type="search" aria-label="Поиск по клиентам и делам" placeholder="Имя клиента или дело">'
      : '') + '<div class="results"></div>'
  )
  filter('')
  if (key === 'search') sheet.querySelector('input').oninput = (e) => filter(e.target.value)
}
document.addEventListener('click', (e) => {
  const button = e.target.closest('button[data-act]')
  if (!button) return
  const [cmd, ...values] = button.dataset.act.split('-')
  const id = values.join('-')
  const r = rows.find((x) => x.id === +id)
  const queue = sorted().filter((x) => !x.done)
  if (cmd === 'discard') {
    sheet.close()
    return
  }
  if (cmd === 'close' || cmd === 'keep') {
    dismiss()
    return
  }
  if (cmd === 'hide') {
    hideMessage()
    return
  }
  if (cmd === 'home') {
    selected = today
    offset = 0
    focused = queue[0]?.id
    render()
    main.scrollTop = 0
    hideMessage()
    return
  }
  if (cmd === 'menu') {
    show(
      'Меню',
      btn('money', icon('wallet') + 'Оплаты', 'row') +
        btn('completed', icon('check') + 'Выполнено', 'row') +
        '<p>Здесь доступны только разделы, связанные с примерами. Изменения не попадают в CRM.</p>'
    )
    return
  }
  if (['orders', 'clients', 'search', 'money', 'completed'].includes(cmd)) return directory(cmd)
  if (cmd === 'view') return details(r)
  if (['move', 'pay', 'assign', 'new'].includes(cmd)) return form(cmd, r)
  if (cmd === 'tomorrow') {
    undo = { ...r }
    r.date = tomorrow
    commit('Перенесено · ' + when(r), true, r)
    return
  }
  if (cmd === 'quick') {
    sheet.querySelector('[name=date]').value = id
    sheet.querySelector('[name=time]').focus()
    return
  }
  if (cmd === 'done' || cmd === 'again') {
    undo = { ...r }
    r.done = cmd === 'done'
    commit(r.done ? 'Задача выполнена' : 'Задача возвращена в работу', true, r)
    return
  }
  if (cmd === 'undo' && undo) {
    const target = undo
    rows = rows.map((x) => (x.id === target.id ? target : x))
    undo = null
    if (variant === 'b') selectDay(target.date || today)
    commit('Изменение отменено', false, target)
    return
  }
  if (cmd === 'after' || cmd === 'before')
    focused =
      queue[
        (queue.findIndex((x) => x.id === focused) + (cmd === 'after' ? 1 : -1) + queue.length) %
          queue.length
      ].id
  if (cmd === 'nextWeek' || cmd === 'prevWeek') {
    offset += cmd === 'nextWeek' ? 1 : -1
    selected = weekDate(0)
  }
  if (cmd === 'date') selected = id
  if (cmd === 'today') selectDay(today)
  render()
  main.querySelector('[data-act="' + button.dataset.act + '"]')?.focus({ preventScroll: true })
})
sheet.addEventListener('close', () => {
  if (back?.isConnected) back.focus({ preventScroll: true })
  else if (document.activeElement === document.body)
    main.querySelector('button')?.focus({ preventScroll: true })
})
window.addEventListener('message', (e) => {
  if (e.source !== window.parent || !e.data) return
  if (e.data.reset === true) reset()
  if (typeof e.data.dark === 'boolean') document.body.classList.toggle('night', e.data.dark)
})
navigation()
reset()
