const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const React = require('react')
const { JSDOM } = require('jsdom')
const { loadBindings, transformSync } = require('next/dist/build/swc')

const dom = new JSDOM('<!doctype html><html><body></body></html>')
global.window = dom.window
global.document = dom.window.document
global.IS_REACT_ACT_ENVIRONMENT = true
const { createRoot } = require('react-dom/client')

let queryState = { data: undefined, isPending: true, isError: false }
let openedTaskEditor
const emptyList = []
const emptyTransactionsState = { data: emptyList, isPending: false, isError: false }
let eventTransactionsState = emptyTransactionsState
let requestedEventId
let cabinetTransactionsReads = 0
const atoms = {
  servicesAtom: emptyList,
  siteSettingsAtom: {},
  loggedUserAtom: { role: 'user' },
  tariffsAtom: [],
  windowDimensionsTailwindSelector: 'phoneV',
  modalsFuncAtom: { event: {} },
  itemsFuncAtom: {},
}
const cache = new Map()
const Box = ({ children }) => React.createElement('div', null, children)
const eventTerms = {
  mode: 'events',
  label: 'мероприятие',
  labelCapitalized: 'Мероприятие',
  genitive: 'мероприятия',
  dative: 'мероприятию',
  accusative: 'мероприятие',
  plural: 'мероприятия',
  pluralCapitalized: 'Мероприятия',
  pluralGenitive: 'мероприятий',
}
const mocks = {
  jotai: {
    useAtomValue: (value) => React.useMemo(() => value, [value]),
    useAtom: (value) => [value, () => {}],
  },
  '@tanstack/react-query': {
    useQueryClient: () => ({ getQueryData: () => queryState.data }),
    useQuery: () => ({}),
  },
  '@components/AppButton': ({ children, onClick }) => React.createElement('button', { onClick }, children),
  './eventAdditionalEventEditorModal': options => { openedTaskEditor = options },
  '@helpers/useEventsQuery': { useEventQuery: () => queryState },
  '@helpers/useClientsQuery': { useClientsQuery: () => ({ data: emptyList }) },
  '@helpers/useEntityQueries': { useServicesQuery: () => ({ data: [{ _id: 's1', title: 'Ведущий' }] }) },
  '@helpers/useTransactionsQuery': {
    useTransactionsQuery: () => {
      cabinetTransactionsReads += 1
      return emptyTransactionsState
    },
    useEventTransactionsQuery: (eventId) => {
      requestedEventId = eventId
      return eventTransactionsState
    },
  },
  '@helpers/useCopyToClipboard': (value) => React.useCallback(() => value, [value]),
  '@helpers/useWorkItemTerminology': () => eventTerms,
  '@helpers/switchImpersonation': async () => {},
  '@helpers/workItemTerminology.mjs': {
    resolveWorkItemTerminology: () => eventTerms,
  },
  '@components/DocumentsEditor': ({ documents = [], readOnly }) =>
    React.createElement(
      'div',
      { 'data-documents-readonly': String(Boolean(readOnly)) },
      documents.map((item) => item.title).join(', ')
    ),
  '@components/EventPublishedProposals': ({ eventId, readOnly, includeAll }) =>
    React.createElement('div', {
      'data-proposals-event': eventId,
      'data-readonly': String(Boolean(readOnly)),
      'data-include-all': String(Boolean(includeAll)),
    }),
  '@fortawesome/react-fontawesome': { FontAwesomeIcon: () => null },
}

// Compile the real JSX without a dev server or access to any CRM account.
function loadComponent(file) {
  const filename = path.resolve(file)
  if (cache.has(filename)) return cache.get(filename).exports
  const compiledModule = { exports: {} }
  cache.set(filename, compiledModule)
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename,
    jsc: {
      parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } },
    },
    module: { type: 'commonjs' },
  })
  const resolve = (id) => {
    if (id in mocks) return mocks[id]
    if (id === '@state/atoms') return atoms
    if (id.startsWith('@state/')) return atoms[path.basename(id)]
    if (id === '../../cards/RecordPhone') return loadComponent('layouts/cards/RecordPhone.js')
    if (id === '@components/CardButtons') return loadComponent('components/CardButtons.js')
    if (id === '@components/Notice') return loadComponent('components/Notice.js')
    if (id === '@components/ImportantNote') return loadComponent('components/ImportantNote.js')
    if (id === './CabinetIcon') return loadComponent('components/CabinetIcon.js')
    if (id.startsWith('@components/') || id === 'next/image') return Box
    if (id.startsWith('@helpers/')) {
      const helperFile = `helpers/${id.slice(9)}`
      return loadComponent(path.extname(helperFile) ? helperFile : `${helperFile}.js`)
    }
    if (id === './CardButton') {
      return ({ tooltipText, onClick }) => React.createElement('button', { onClick }, tooltipText)
    }
    if (id === './DropDown') {
      return ({ trigger, children }) => React.createElement(
        'div', null, typeof trigger === 'function' ? trigger(false) : trigger, children
      )
    }
    if (id.startsWith('./')) {
      if (id === './EventOperationRow') {
        return loadComponent(path.resolve(path.dirname(filename), id + '.js'))
      }
      if (filename.startsWith(path.resolve('helpers') + path.sep)) {
        const helperFile = path.resolve(path.dirname(filename), id)
        return loadComponent(path.extname(helperFile) ? helperFile : `${helperFile}.js`)
      }
      return Box
    }
    return require(id)
  }
  new Function('require', 'module', 'exports', code)(resolve, compiledModule, compiledModule.exports)
  return compiledModule.exports
}

test.before(async () => loadBindings())
test.after(() => dom.window.close())

test('CardButtons survives missing → loaded → removed items without changing hook order', async () => {
  const CardButtons = loadComponent('components/CardButtons.js').default
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    for (const item of [undefined, null, {}, { _id: 'event-test', status: 'active' }, undefined]) {
      await React.act(async () => {
        root.render(React.createElement(CardButtons, { item, typeOfItem: 'event', alwaysCompact: true }))
      })
      assert.equal(Boolean(container.querySelector('button')), Boolean(item?._id))
    }
  } finally {
    await React.act(async () => root.unmount())
  }
})

test('event card menu shows edit shortcuts for the selected form', async () => {
  const CardButtons = loadComponent('components/CardButtons.js').default
  const container = document.createElement('div')
  const root = createRoot(container)
  const item = { _id: 'event-test', status: 'active' }
  const edit = () => {}
  try {
    await React.act(async () => root.render(React.createElement(CardButtons, {
      item, typeOfItem: 'event', minimalActions: true, alwaysCompact: true,
      onEdit: edit, onEditClientContacts: edit, onEditFinanceDocs: edit,
    })))
    assert.match(container.textContent, /Клиент и контакты/)
    assert.match(container.textContent, /Финансы и документы/)

    await React.act(async () => root.render(React.createElement(CardButtons, {
      item, typeOfItem: 'event', minimalActions: true, alwaysCompact: true,
      onEdit: edit, onEditFinanceDocs: edit, editFinanceLabel: 'Финансы',
    })))
    assert.doesNotMatch(container.textContent, /Клиент и контакты/)
    assert.match(container.textContent, /Финансы/)
    assert.doesNotMatch(container.textContent, /Финансы и документы/)
  } finally {
    await React.act(async () => root.unmount())
  }
})

test('card menus have no copy ID action for developers', async () => {
  const CardButtons = loadComponent('components/CardButtons.js').default
  const container = document.createElement('div')
  const root = createRoot(container)
  atoms.loggedUserAtom.role = 'dev'
  try {
    for (const typeOfItem of ['event', 'client', 'transaction', 'user']) {
      await React.act(async () => root.render(React.createElement(CardButtons, {
        item: { _id: 'test-id', status: 'active' }, typeOfItem,
        alwaysCompact: true,
      })))
      assert.doesNotMatch(container.textContent, /Скопировать ID/)
    }
  } finally {
    atoms.loggedUserAtom.role = 'user'
    await React.act(async () => root.unmount())
  }
})

test('event view with an empty detail cache shows loading and no header actions', async () => {
  const eventViewFunc = loadComponent('layouts/modals/modalsFunc/eventViewFunc.js').default
  const View = eventViewFunc('past-event-not-in-cache').Children
  const container = document.createElement('div')
  const root = createRoot(container)
  function Harness() {
    const [header, setTopLeftComponent] = React.useState(null)
    return React.createElement(React.Fragment, null,
      React.createElement('header', null, header),
      React.createElement(View, { setTopLeftComponent })
    )
  }
  try {
    queryState = { data: undefined, isPending: true, isError: false }
    await React.act(async () => root.render(React.createElement(Harness)))
    assert.match(container.textContent, /Загружаем мероприятие/)
    assert.equal(container.querySelector('header').textContent, '')
    assert.equal(container.querySelector('button'), null)

    queryState = {
      data: {
        _id: 'past-event-not-in-cache',
        eventType: 'Тестовое прошедшее мероприятие',
        description: 'Проверить время заезда',
        status: 'active',
        eventDate: '2026-08-01T12:00:00.000Z',
        servicesIds: ['s1'],
        additionalEvents: [],
      },
      isPending: false,
      isError: false,
    }
    await React.act(async () => root.render(React.createElement(Harness)))
    assert.ok(container.querySelector('header button'))
    assert.doesNotMatch(container.textContent, /Важно /)
    const importantNote = '<b>Вход со двора</b>\n' + 'я'.repeat(450)
    queryState.data = { ...queryState.data, importantNote }
    await React.act(async () => root.render(React.createElement(Harness)))
    assert.ok(container.textContent.includes('Важно ' + importantNote))
    assert.ok(container.textContent.indexOf(importantNote) < container.textContent.indexOf(queryState.data.eventType))
    assert.ok([...container.querySelectorAll('h3')].some((title) => title.textContent === 'Комментарий'))
    assert.match(container.textContent, /Проверить время заезда/)
    assert.match(container.textContent, /Ведущий/)
    assert.doesNotMatch(container.textContent, /Загружаем мероприятие/)
    assert.match(container.textContent, /Задачи и события/)
    assert.match(container.textContent, /Задач и событий пока нет/)
    const addTask = container.querySelector('button[aria-label="Добавить задачу"]')
    assert.ok(addTask)
    await React.act(async () => addTask.click())
    const existing = { title: 'Сохранено в другом редакторе' }
    queryState.data = { ...queryState.data, additionalEvents: [existing] }
    const added = { title: 'Новая задача' }
    let saved
    atoms.itemsFuncAtom.event = { set: async value => { saved = value } }
    await openedTaskEditor.onConfirm(added)
    assert.deepEqual(saved, { _id: 'past-event-not-in-cache', additionalEvents: [existing, added] })

    queryState = { data: undefined, isPending: false, isError: true }
    await React.act(async () => root.render(React.createElement(Harness)))
    assert.match(container.textContent, /Не удалось загрузить мероприятие/)
    assert.equal(container.querySelector('button'), null)

    queryState = { data: null, isPending: false, isError: false }
    await React.act(async () => root.render(React.createElement(Harness)))
    assert.match(container.textContent, /Мероприятие не найдено/)
  } finally {
    delete atoms.itemsFuncAtom.event
    await React.act(async () => root.unmount())
  }
})

test('closed event view loads its own payments with an empty cabinet cache and retries errors', async () => {
  const eventId = 'closed-event-from-client'
  const eventViewFunc = loadComponent('layouts/modals/modalsFunc/eventViewFunc.js').default
  const View = eventViewFunc(eventId).Children
  const container = document.createElement('div')
  const root = createRoot(container)
  const initialQueryState = queryState
  const initialCabinetReads = cabinetTransactionsReads
  const render = () => React.act(async () => root.render(React.createElement(View)))
  const getMetric = (label) => {
    const metric = [...container.querySelectorAll('[data-finance-metric]')].find(
      (item) => item.firstElementChild.textContent === label
    )
    return metric?.lastElementChild.textContent.replace(/\s+/g, ' ')
  }
  let retries = 0

  try {
    queryState = {
      data: {
        _id: eventId,
        eventType: 'Тестовое закрытое мероприятие',
        status: 'closed',
        eventDate: '2025-12-19T11:15:00.000Z',
        contractSum: 20000,
        clientId: 'client',
      },
      isPending: false,
      isError: false,
    }
    eventTransactionsState = { isPending: true, isError: false }
    await render()
    assert.match(container.textContent, /Загружаем транзакции/)
    assert.equal(requestedEventId, eventId)
    assert.equal(getMetric('Получено'), undefined)
    assert.doesNotMatch(container.textContent, /Операции \(0\)/)

    eventTransactionsState = {
      isPending: false,
      isError: true,
      refetch: () => { retries += 1 },
    }
    await render()
    assert.match(container.textContent, /Не удалось загрузить транзакции/)
    assert.equal(getMetric('Получено'), undefined)
    const retryButton = [...container.querySelectorAll('button')]
      .find((button) => button.textContent === 'Повторить')
    assert.ok(retryButton)
    await React.act(async () => retryButton.click())
    assert.equal(retries, 1)

    eventTransactionsState = {
      data: [
        { _id: 'payment', type: 'income', amount: 20000, eventId, paymentMethod: 'cash' },
        {
          _id: 'import-payment',
          type: 'income',
          amount: 20000,
          eventId,
          paymentMethod: 'transfer',
          comment: 'Импорт из календаря: оплата остатка',
        },
        { _id: 'expense', type: 'expense', amount: 4000, eventId, paymentMethod: 'transfer' },
      ],
      isPending: false,
      isError: false,
    }
    await render()
    assert.equal(getMetric('Получено'), '40 000 ₽')
    assert.equal(getMetric('Расходы'), '4 000 ₽')
    assert.equal(getMetric('Итог'), '36 000 ₽')
    const balance = container.querySelector('[data-finance-metric]').closest('button[aria-expanded]')
    assert.equal(balance.getAttribute('aria-expanded'), 'false')
    assert.equal(balance.querySelector('[data-highlight="true"]').textContent.replace(/\s+/g, ' '), '36 000 ₽')
    assert.equal(balance.nextElementSibling.hidden, true)
    await React.act(async () => balance.click())
    assert.equal(balance.getAttribute('aria-expanded'), 'true')
    assert.equal(balance.nextElementSibling.hidden, false)
    assert.match(container.textContent, /Операции \(3\)/)
    assert.match(container.textContent, /Импорт из календаря: оплата остатка/)

    eventTransactionsState = {
      ...emptyTransactionsState,
      data: [{
        _id: 'shared', type: 'income', amount: 50000, paymentMethod: 'transfer',
        allocations: [
          { eventId, category: 'deposit', amount: 15000 },
          { eventId: 'other', category: 'final_payment', amount: 35000 },
        ],
      }],
    }
    await render()
    assert.equal(getMetric('Получено'), '15 000 ₽')
    assert.match(container.textContent, /Операции \(1\)/)
    assert.match(container.textContent, /из платежа на 50\s000 ₽/)
    assert.doesNotMatch(container.textContent, /35\s000/)

    queryState = { ...queryState, data: { ...queryState.data, status: 'active' } }
    eventTransactionsState = {
      ...eventTransactionsState,
      data: [
        ...eventTransactionsState.data,
        { _id: 'tip', eventId, type: 'income', amount: 500, category: 'tips' },
        { _id: 'refund', eventId, type: 'expense', amount: 1000, category: 'refund' },
        { _id: 'future', eventId, type: 'income', amount: 6000, category: 'final_payment', paymentMethod: 'obligation' },
        { _id: 'tax', eventId, type: 'expense', amount: 100, category: 'taxes', paymentMethod: 'obligation' },
      ],
    }
    await render()
    assert.equal(getMetric('Получено'), '15 500 ₽')
    assert.equal(getMetric('Расходы'), '1 000 ₽')
    assert.equal(getMetric('Итог'), '14 500 ₽')
    assert.match(container.textContent, /По договору получено 14\s000 ₽/)
    assert.match(container.textContent, /Осталось получить 6\s000 ₽/)
    assert.match(container.textContent, /Ожидаемая прибыль 20\s400 ₽/)

    eventTransactionsState = emptyTransactionsState
    await render()
    assert.equal(getMetric('Получено'), '0 ₽')
    assert.match(container.textContent, /Операции \(0\)/)
    assert.equal(cabinetTransactionsReads, initialCabinetReads)
  } finally {
    queryState = initialQueryState
    eventTransactionsState = emptyTransactionsState
    await React.act(async () => root.unmount())
  }
})

test('draft event view shows both calendar-imported operations with their original comments', async () => {
  const eventId = 'draft-event-with-calendar-payments'
  const eventViewFunc = loadComponent('layouts/modals/modalsFunc/eventViewFunc.js').default
  const View = eventViewFunc(eventId).Children
  const container = document.createElement('div')
  const root = createRoot(container)
  const initialQueryState = queryState
  const render = () => React.act(async () => root.render(React.createElement(View)))
  const normalizedText = () => container.textContent.replace(/\s+/g, ' ')

  try {
    queryState = {
      data: { _id: eventId, status: 'draft', contractSum: 20000 },
      isPending: false,
      isError: false,
    }
    eventTransactionsState = emptyTransactionsState
    await render()
    assert.equal(container.querySelector('.event-view-status')?.textContent, 'Заявка')
    assert.doesNotMatch(normalizedText(), /Финансы/)

    eventTransactionsState = {
      ...emptyTransactionsState,
      data: [
        {
          _id: 'import-deposit', eventId, type: 'income', amount: 5000,
          category: 'deposit', paymentMethod: 'transfer',
          comment: 'Импорт из календаря: задаток',
        },
        {
          _id: 'import-remainder', eventId, type: 'income', amount: 15000,
          category: 'final_payment', paymentMethod: 'transfer',
          comment: 'Импорт из календаря: оплата остатка',
        },
      ],
    }
    await render()
    assert.equal(container.querySelector('.event-view-status')?.textContent, 'Заявка')
    assert.match(normalizedText(), /Финансы/)
    assert.match(normalizedText(), /Операции \(2\)/)
    assert.match(normalizedText(), /\+5 000 ₽[^+]*Импорт из календаря: задаток/)
    assert.match(normalizedText(), /\+15 000 ₽[^+]*Импорт из календаря: оплата остатка/)
  } finally {
    queryState = initialQueryState
    eventTransactionsState = emptyTransactionsState
    await React.act(async () => root.unmount())
  }
})

test('closed event view keeps files and proposals readable and hides ID from non-developers', async () => {
  const eventId = 'closed-event-readonly-docs'
  const eventViewFunc = loadComponent('layouts/modals/modalsFunc/eventViewFunc.js').default
  const View = eventViewFunc(eventId).Children
  const container = document.createElement('div')
  const root = createRoot(container)
  const initialQueryState = queryState
  const user = atoms.loggedUserAtom
  const initialUser = { ...user }
  const initialTariffs = [...atoms.tariffsAtom]
  const initialModals = atoms.modalsFuncAtom
  const render = () => React.act(async () => root.render(React.createElement(View)))
  emptyList.length = 0
  atoms.tariffsAtom.splice(0, atoms.tariffsAtom.length,
    { _id: 'tariff', allowDocuments: true, allowProposals: true })
  Object.assign(user, { role: 'user', tariffId: 'tariff' })
  atoms.modalsFuncAtom = {
    event: { edit() {}, statusEdit() {}, view() {}, history() {} },
    client: { view() {} },
    confirm() {},
    custom() {},
  }
  try {
    queryState = {
      data: {
        _id: eventId,
        eventType: 'Закрытое мероприятие с документами',
        status: 'closed',
        eventDate: '2025-12-19T11:15:00.000Z',
        contractSum: 20000,
        documents: [
          {
            id: 'doc-1',
            type: 'contract',
            title: 'Договор с клиентом',
            url: 'https://example.test/contract.pdf',
          },
        ],
        documentFiles: [
          {
            _id: 'legacy-file-1',
            name: 'Скан акта.pdf',
            description: 'Подписанный акт',
            url: 'https://example.test/act.pdf',
          },
        ],
      },
      isPending: false,
      isError: false,
    }
    eventTransactionsState = emptyTransactionsState
    await render()

    const filesTitle = [...container.querySelectorAll('h3')]
      .find((title) => title.textContent === 'Файлы и документы')
    assert.ok(filesTitle, 'у закрытого мероприятия должна быть секция файлов')
    const filesSection = filesTitle.closest('section')
    const documentsBlock = filesSection.querySelector('[data-documents-readonly="true"]')
    assert.ok(documentsBlock, 'документы должны открываться в режиме чтения')
    assert.match(documentsBlock.textContent, /Договор с клиентом/)
    assert.match(documentsBlock.textContent, /Подписанный акт/)
    assert.equal(container.querySelector('button[aria-label="Добавить задачу"]')?.closest('section') === filesSection, false)

    const proposalsBlock = container.querySelector('[data-proposals-event]')
    assert.ok(proposalsBlock, 'блок коммерческих предложений должен оставаться доступным')
    assert.equal(proposalsBlock.getAttribute('data-proposals-event'), eventId)
    assert.equal(proposalsBlock.getAttribute('data-readonly'), 'true')
    assert.equal(proposalsBlock.getAttribute('data-include-all'), 'true')

    const dtValues = () => [...container.querySelectorAll('dt')].map((node) => node.textContent)
    assert.equal(dtValues().includes('ID'), false)
    assert.equal(container.textContent.includes(eventId), false)

    user.role = 'dev'
    await render()
    const idTerm = [...container.querySelectorAll('dt')].find((node) => node.textContent === 'ID')
    assert.ok(idTerm, 'разработчик должен видеть ID в подробностях')
    assert.equal(idTerm.nextElementSibling.textContent, eventId)

    queryState = { ...queryState, data: { ...queryState.data, status: 'active' } }
    await render()
    const activeProposals = container.querySelector('[data-proposals-event]')
    assert.equal(activeProposals.getAttribute('data-readonly'), 'false')
    assert.equal(activeProposals.getAttribute('data-include-all'), 'false')
  } finally {
    queryState = initialQueryState
    for (const key of Object.keys(user)) delete user[key]
    Object.assign(user, initialUser)
    atoms.tariffsAtom.splice(0, atoms.tariffsAtom.length, ...initialTariffs)
    atoms.modalsFuncAtom = initialModals
    emptyList.length = 0
    eventTransactionsState = emptyTransactionsState
    await React.act(async () => root.unmount())
  }
})

test('event view contacts have no phone line or channel expander, menu has no duplicate edit/status', async () => {
  const eventId = 'active-event-contacts-menu'
  const eventViewFunc = loadComponent('layouts/modals/modalsFunc/eventViewFunc.js').default
  const View = eventViewFunc(eventId).Children
  const container = document.createElement('div')
  const root = createRoot(container)
  const initialQueryState = queryState
  const initialModals = atoms.modalsFuncAtom
  emptyList.length = 0
  emptyList.push({
    _id: 'client-1',
    firstName: 'Екатерина',
    secondName: 'Сцена',
    phone: '79991234567',
    whatsapp: '79991234567',
  })
  atoms.modalsFuncAtom = {
    event: { edit() {}, statusEdit() {}, view() {} },
    client: { view() {} },
    confirm() {},
    custom() {},
  }
  try {
    queryState = {
      data: {
        _id: eventId,
        eventType: 'Корпоратив',
        status: 'active',
        eventDate: '2099-12-20T09:00:00.000Z',
        clientId: 'client-1',
        otherContacts: [],
      },
      isPending: false,
      isError: false,
    }
    eventTransactionsState = emptyTransactionsState
    await React.act(async () => root.render(React.createElement(View)))

    const contactsTitle = [...container.querySelectorAll('h3')]
      .find((title) => title.textContent === 'Клиент и контакты')
    const contacts = contactsTitle?.closest('section')
    assert.ok(contacts, 'секция клиента и контактов должна быть на экране')
    assert.match(contacts.textContent, /Екатерина/)
    assert.doesNotMatch(contacts.textContent, /999|WhatsApp|Телефон/)
    assert.equal(contacts.querySelector('details'), null)
    assert.equal(contacts.querySelector('summary'), null)

    const menuItems = [...container.querySelectorAll('[role="menuitem"]')]
      .map((item) => item.textContent.trim())
    assert.ok(menuItems.includes('Сделать копию'))
    assert.ok(menuItems.includes('История изменений'))
    assert.equal(menuItems.includes('Редактировать'), false)
    assert.equal(menuItems.includes('Редактирование'), false)
    assert.equal(menuItems.some((text) => text.includes('изменить статус')), false)

    assert.ok(container.querySelector('button[aria-label="Редактировать мероприятие"]'))
    assert.ok(container.querySelector('button[aria-label="Изменить статус · В работе"]'))
  } finally {
    queryState = initialQueryState
    atoms.modalsFuncAtom = initialModals
    emptyList.length = 0
    eventTransactionsState = emptyTransactionsState
    await React.act(async () => root.unmount())
  }
})

test('transferred request shows a visible transfer badge and colleague contact in event view', async () => {
  const eventId = 'transferred-request-view'
  const eventViewFunc = loadComponent('layouts/modals/modalsFunc/eventViewFunc.js').default
  const View = eventViewFunc(eventId).Children
  const container = document.createElement('div')
  const root = createRoot(container)
  const initialQueryState = queryState
  const initialModals = atoms.modalsFuncAtom
  emptyList.length = 0
  emptyList.push({ _id: 'client-1', firstName: 'Наталья', secondName: 'Клиентова' })
  emptyList.push({ _id: 'colleague-1', firstName: 'Платон', secondName: 'Коллегов' })
  atoms.modalsFuncAtom = {
    event: { edit() {}, statusEdit() {}, view() {} },
    client: { view() {} },
    confirm() {},
    custom() {},
  }
  const event = {
    _id: eventId,
    eventType: 'Корпоратив',
    status: 'draft',
    eventDate: '2099-12-26T11:00:00.000Z',
    clientId: 'client-1',
    isTransferred: true,
    colleagueId: 'colleague-1',
    otherContacts: [],
  }
  try {
    queryState = { data: event, isPending: false, isError: false }
    eventTransactionsState = emptyTransactionsState
    await React.act(async () => root.render(React.createElement(View)))

    const badge = [...container.querySelectorAll('[role="status"]')]
      .find((node) => /Передано коллеге/.test(node.textContent))
    assert.ok(badge, 'в просмотре должна быть видимая отметка о передаче')
    assert.match(badge.textContent, /Передано коллеге: Платон Коллегов/)
    assert.ok(badge.firstElementChild, 'у отметки есть значок')
    const contactsTitle = [...container.querySelectorAll('h3')]
      .find((title) => title.textContent === 'Клиент и контакты')
    const contacts = contactsTitle?.closest('section')
    assert.match(contacts.textContent, /Платон Коллегов/)
    assert.match(contacts.textContent, /Передано коллеге/)

    queryState = {
      ...queryState,
      data: { ...event, colleagueId: 'missing-colleague' },
    }
    await React.act(async () => root.render(React.createElement(View)))
    const missingBadge = [...container.querySelectorAll('[role="status"]')]
      .find((node) => /Передано коллеге/.test(node.textContent))
    assert.ok(missingBadge, 'отметка остаётся, даже если коллега не найден')
    assert.equal(missingBadge.textContent.trim(), 'Передано коллеге')
  } finally {
    queryState = initialQueryState
    atoms.modalsFuncAtom = initialModals
    emptyList.length = 0
    eventTransactionsState = emptyTransactionsState
    await React.act(async () => root.unmount())
  }
})
