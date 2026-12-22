const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { JSDOM } = require('jsdom')
const { loadBindings, transformSync } = require('next/dist/build/swc')
const dom = new JSDOM('<!doctype html><html><body></body></html>')
global.window = dom.window
global.document = dom.window.document
global.getComputedStyle = dom.window.getComputedStyle.bind(dom.window)
global.IS_REACT_ACT_ENVIRONMENT = true
global.requestAnimationFrame = (fn) => setTimeout(fn, 0)
global.cancelAnimationFrame = clearTimeout
const { createRoot } = require('react-dom/client')
const cache = new Map()
const empty = []
const futureDate = new Date(Date.now() + 2 * 86_400_000).toISOString()
const legacyUser = { role: 'user', createdAt: '2026-12-14T16:59:59.999Z' }
let user = { role: 'dev' }
let compactProps
let saved = []
let confirmation
let transactionEventId
let transactionProps
let renderTransactions = false
let renderCompact = false
let allowDocuments = true
let eventFromQuery
let eventPending = false
let transactions = empty
let clients = empty
let servicesQuery = { data: empty }
let localServices = empty
let queryClientMock = { invalidateQueries: async () => {} }
const settings = {}
const atoms = {
  loggedUserAtom: 'user', siteSettingsAtom: 'settings', servicesAtom: 'services',
  tariffsAtom: empty, modalsFuncAtom: { add(config) { confirmation = config }, event: {}, transaction: { add(id, props) { transactionEventId = id; transactionProps = props } } },
  itemsFuncAtom: { event: { set: async (payload) => { saved.push(payload); return { ...payload, _id: payload._id || 'saved' } } } },
}
const Box = ({ children }) => React.createElement('div', null, children)
const noop = () => {}
const mocks = {
  '@tanstack/react-query': { useQueryClient: () => queryClientMock },
  './FieldHelp': () => null,
  jotai: {
    useAtomValue: (atom) => atom === 'user' ? user : atom,
    useAtom: (atom) => [atom === atoms.servicesAtom ? localServices : settings, noop],
  },
  '@helpers/useEventsQuery': { useEventQuery: () => ({ data: eventFromQuery, isPending: eventPending }), useEventsQuery: () => ({ data: undefined }) },
  '@helpers/useClientsQuery': { useClientsQuery: () => ({ data: clients }) },
  '@helpers/useEntityQueries': { useServicesQuery: () => servicesQuery },
  '@helpers/useTransactionsQuery': { useTransactionsQuery: () => ({ data: transactions }), useEventTransactionsQuery: () => ({}), useDeleteTransactionMutation: () => ({}) },
  '@helpers/useSnackbar': () => ({ error: noop, success: noop }),
  '@helpers/tariffAccess': { getUserTariffAccess: () => ({ allowDocuments }) },
  '@helpers/firstRunWizard.mjs': { shouldShowColleagueTransferControls: () => true },
  '@helpers/documentTemplates': { normalizeDocumentTemplatesFromSettings: () => empty },
  '@helpers/generateContractTemplate': { getContractTemplateVariablesMap: () => ({}) },
  '@helpers/generateActTemplate': { getActTemplateVariablesMap: () => ({}) },
  '@components/CompactEventForm': (props) => { compactProps = props; return renderCompact ? React.createElement(Compact, props) : React.createElement('main', { 'data-compact': true }, props.fields.description, props.fields.address, props.fields.reminders, props.fields.status, props.fields.finance, renderTransactions ? props.fields.transactions : null) },
  '@components/AddressPoolPicker': ({ label }) => React.createElement('div', { 'data-address-field': true, 'data-address-label': label ?? 'undefined' }, label),
  '@components/AddIconButton': ({ onClick, title, disabled, label }) => React.createElement('button', { onClick, title, disabled }, label || '+'),
  '@components/AppButton': ({ children, onClick }) => React.createElement('button', { onClick }, children),
  '@components/LabeledContainer': ({ label, children, className }) => React.createElement('section', { 'data-labeled-container': label, className }, React.createElement('span', null, label), children),
  '@components/AiFieldHighlight': ({ children, className }) => React.createElement('section', { 'data-ai-field-highlight': true, className }, children),
  '@components/IconCheckBox': ({ label }) => React.createElement('button', { title: label }, label),
  '@components/ValuePicker/EventStatusPicker': ({ label = 'Статус мероприятия' }) => React.createElement('section', { 'data-status-label': label }, label),
  '@components/Textarea': ({ label, ariaLabel, value, onChange, maxLength }) => React.createElement('textarea', { 'aria-label': ariaLabel ?? label, value, maxLength, onChange: (e) => onChange(e.target.value) }),
  '@fortawesome/react-fontawesome': { FontAwesomeIcon: () => null },
  '@helpers/CRUD': { postData: noop },
}
function load(file, customMocks = mocks) {
  const filename = path.resolve(file)
  if (filename.endsWith('.json')) return JSON.parse(readFileSync(filename, 'utf8'))
  const key = filename + (customMocks === mocks ? '' : ':component')
  if (cache.has(key)) return cache.get(key).exports
  const mod = { exports: {} }; cache.set(key, mod)
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'ecmascript', jsx: true }, transform: { react: { runtime: 'automatic' } } }, module: { type: 'commonjs' },
  })
  function resolve(id) {
    if (id in customMocks) return customMocks[id]
    if (id === '@state/atoms') return atoms
    if (id.startsWith('@state/')) return atoms[path.basename(id)]
    if (id === '@components/IconActionButton') return load('components/IconActionButton.js')
    if (id === '@components/ClientPicker') return load('components/ClientPicker.js')
    if (id === '@components/CompactEventSection') return load('components/CompactEventSection.js')
    if (id.startsWith('@components/')) return Box
    if (id.startsWith('@helpers/')) {
      const target = `helpers/${id.slice(9)}`
      return load(path.extname(target) ? target : target + '.js')
    }
    if (id.startsWith('./') || id.startsWith('../')) {
      if (id === './eventFormValues' || id === './ImportantNoteEditor') {
        return load(path.resolve(path.dirname(filename), id + '.js'), customMocks)
      }
      if (filename.includes(path.sep + 'modalsFunc' + path.sep)) return noop
      const target = path.resolve(path.dirname(filename), id)
      return load(path.extname(target) ? target : target + '.js')
    }
    return require(id)
  }
  new Function('require', 'module', 'exports', code)(resolve, mod, mod.exports)
  return mod.exports
}
let eventFunc
let Compact
let transactionFunc
let eventFuncWithDocuments
function loadEventFuncWithDocuments() {
  if (eventFuncWithDocuments) return eventFuncWithDocuments
  const documentsEditor = load('components/DocumentsEditor.js', {
    ...mocks,
    '@components/FieldHelp': () => null,
    '@components/IconActionButton': ({ title, onClick, disabled }) =>
      React.createElement('button', { title, onClick, disabled }, title),
  }).default
  eventFuncWithDocuments = load('layouts/modals/modalsFunc/eventFunc.js', {
    ...mocks,
    '@components/DocumentsEditor': documentsEditor,
  }).default
  return eventFuncWithDocuments
}
const transactionMocks = {
  ...mocks,
  '@helpers/useEventsQuery': { useEventsQuery: () => ({ data: { data: [] } }), useEventQuery: () => ({}) },
  '@helpers/useClientsQuery': { useClientsQuery: () => ({ data: empty }), useClientRelationsQuery: () => ({}) },
  '@helpers/useTransactionsQuery': {
    useTransactionsQuery: () => ({ data: empty }),
    useCreateTransactionMutation: () => ({ mutateAsync: noop }),
    useUpdateTransactionMutation: () => ({ mutateAsync: noop }),
  },
  '@components/Input': ({ label, value }) => React.createElement('input', { 'aria-label': label, value: value ?? '', readOnly: true }),
  '@components/InputWrapper': ({ label, children }) => React.createElement('section', { 'aria-label': label }, children),
  '@state/atoms/loadingAtom': () => null,
  '@state/atoms/errorAtom': () => null,
  '@state/storeHelpers': { setAtomValue: noop },
}
test.before(async () => {
  await loadBindings()
  eventFunc = load('layouts/modals/modalsFunc/eventFunc.js').default
  Compact = load('components/CompactEventForm.js').default
  transactionFunc = load('layouts/modals/modalsFunc/transactionFunc.js', transactionMocks).default
})
test.after(() => dom.window.close())
async function mount(t, Component, props = {}) {
  const el = document.createElement('div'); document.body.append(el)
  const root = createRoot(el)
  await React.act(async () => root.render(React.createElement(Component, props)))
  t.after(async () => { await React.act(async () => root.unmount()); el.remove() })
  return { el, root }
}
function modalHarness(Modal, overrides = {}) {
  return function Harness() {
    const [confirm, setConfirm] = React.useState(null)
    const setOnConfirmFunc = React.useCallback((fn) => setConfirm(() => fn), [])
    return React.createElement(React.Fragment, null,
      React.createElement(Modal, { closeModal: noop, setOnConfirmFunc, setOnDeclineFunc: noop, setOnCloseButtonFunc: noop, setOnShowOnCloseConfirmDialog: noop, setDisableConfirm: noop, setComponentInFooter: noop, setConfirmButtonName: noop, setTitle: noop, ...overrides }),
      confirm ? React.createElement('button', { onClick: confirm, 'data-save': true }, 'Сохранить') : null)
  }
}
test('compact form is the default for every role without a modal switch', async (t) => {
  for (const [role, custom] of [['user', undefined], ['admin', {}], [undefined, { eventFormVariant: 'unknown' }], ['dev', { eventFormVariant: 'compact' }]]) {
    settings.custom = custom
    user = role ? { role } : null
    const { el } = await mount(t, modalHarness(eventFunc(null, false, 'draft').Children))
    assert.equal(Boolean(el.querySelector('[data-compact]')), true)
    assert.equal(el.textContent.includes('Прежняя форма'), false)
    assert.equal(el.textContent.includes('Локация'), false)
    assert.equal(el.querySelector('[data-address-field]').dataset.addressLabel, '')
    assert.equal(el.textContent.includes('Добавить задачу/событие'), true)
    assert.equal(el.querySelector('[data-status-label]').dataset.statusLabel, '')
    assert.equal(
      el
        .querySelector('button[title="Добавить задачу/событие"]')
        .closest('section').dataset.labeledContainer,
      undefined
    )
  }
})
test('new accounts and unknown registration dates use compact even with a cached classic setting', async (t) => {
  settings.custom = { eventFormVariant: 'classic' }
  t.after(() => { settings.custom = {}; eventFromQuery = null })
  for (const createdAt of ['2026-12-14T17:00:00.000Z', '2026-12-16T00:00:00Z', undefined, 'invalid']) {
    user = { role: 'dev', createdAt }
    for (const id of [null, 'existing']) {
      eventFromQuery = id ? { _id: id, status: 'draft', clientId: 'client' } : null
      const { el } = await mount(t, modalHarness(eventFunc(id, false, 'draft').Children))
      assert.ok(el.querySelector('[data-compact]'))
    }
  }
})
test('classic form follows the saved organization setting for users registered before the cutoff', async (t) => {
  user = legacyUser
  settings.custom = { eventFormVariant: 'classic' }
  const { el } = await mount(t, modalHarness(eventFunc(null, false, 'draft', { initialEvent: { description: 'Договорённость из звонка', eventType: 'Праздник' } }).Children))
  assert.equal(el.querySelector('[data-compact]'), null)
  assert.equal(el.querySelector('textarea[aria-label="Комментарий"]').value, 'Договорённость из звонка')
  assert.equal(el.textContent.includes('Компактная форма'), false)
  assert.equal(el.textContent.includes('Локация'), true)
  assert.equal(el.querySelector('[data-address-field]').dataset.addressLabel, 'Локация')
  assert.equal(
    el.querySelector('[data-status-label]').dataset.statusLabel,
    'Статус мероприятия'
  )
  settings.custom = {}
})
test('Обе формы объясняют недоступность документов и используют выбранное название заказа', async (t) => {
  const previous = { user, custom: settings.custom, renderCompact, allowDocuments }
  t.after(() => {
    user = previous.user
    settings.custom = previous.custom
    renderCompact = previous.renderCompact
    allowDocuments = previous.allowDocuments
  })
  user = legacyUser
  allowDocuments = false
  renderCompact = true
  for (const eventFormVariant of ['classic', 'compact']) {
    settings.custom = { eventFormVariant, primaryEntityTerminology: 'orders' }
    const { el } = await mount(t, modalHarness(eventFunc(null, false, 'draft').Children))
    assert.match(el.textContent, /Файлы и документы недоступны на текущем тарифе/)
    assert.doesNotMatch(el.textContent, /Статус мероприятия|после завершения мероприятия|Документов: 0/)
    if (eventFormVariant === 'classic') assert.match(el.textContent, /Статус заказа/)
    else assert.match(el.querySelector('.compact-event-form').textContent, /Недоступно на текущем тарифе/)
  }
})

test('classic draft saves without dates while other required fields and statuses stay protected', async (t) => {
  user = legacyUser; saved = []
  settings.custom = { eventFormVariant: 'classic' }
  t.after(() => { settings.custom = {} })
  for (const [status, initialEvent, shouldSave] of [
    ['draft', { clientId: 'client' }, true],
    ['active', { clientId: 'client' }, false],
    ['draft', { description: 'Без клиента' }, false],
    ['draft', { clientId: 'client', eventDate: '2026-10-03T12:00:00Z', dateEnd: '2026-10-02T12:00:00Z' }, false],
    ['active', { clientId: 'client', eventDate: futureDate }, true],
  ]) {
    const before = saved.length
    const { el } = await mount(t, modalHarness(eventFunc(null, false, status, { initialEvent }).Children))
    await React.act(async () => el.querySelector('[data-save]').click())
    assert.equal(saved.length, before + Number(shouldSave))
  }
  assert.equal(saved[0].status, 'draft')
  assert.equal(saved[0].eventDate, null)
  assert.equal(saved[0].dateEnd, null)
})

test('cancellation requires a nonblank reason, trims it and clears it for other statuses in both editors', async (t) => {
  user = legacyUser
  saved = []
  t.after(() => { settings.custom = {} })
  for (const eventFormVariant of ['compact', 'classic']) {
    settings.custom = { eventFormVariant }
    for (const [status, cancelReason, expected, eventDate = futureDate] of [
      ['canceled', '', null],
      ['canceled', '   ', null],
      ['canceled', '  Передумал  ', 'Передумал'],
      ['canceled', '  Передумал  ', 'Передумал', null],
      ['canceled', '  ', null, null],
      ['active', '', null, null],
      ['active', 'Прежняя причина', ''],
    ]) {
      const before = saved.length
      const { el } = await mount(t, modalHarness(eventFunc(null, false, status, {
        initialEvent: { clientId: 'client', eventDate, cancelReason },
      }).Children))
      await React.act(async () => el.querySelector('[data-save]').click())
      assert.equal(saved.length, before + Number(expected !== null))
      if (expected !== null) assert.equal(saved.at(-1).cancelReason, expected)
      if (expected !== null && !eventDate) assert.equal(saved.at(-1).eventDate, null)
    }
  }
})

test('services are optional for every status while confirmed work still requires a date', async (t) => {
  user = { role: 'user' }; saved = []
  for (const status of ['draft', 'active']) {
    const { el } = await mount(t, modalHarness(eventFunc(null, false, status, { initialEvent: { clientId: 'client' } }).Children))
    await React.act(async () => el.querySelector('[data-save]').click())
    if (status === 'active') {
      assert.ok(compactProps.errors.eventDate)
      assert.equal(compactProps.errors.servicesIds, undefined)
    }
  }
  const { el } = await mount(t, modalHarness(eventFunc(null, false, 'active', {
    initialEvent: { clientId: 'client', eventDate: futureDate },
  }).Children))
  await React.act(async () => el.querySelector('[data-save]').click())
  assert.equal(saved.length, 2)
  assert.equal(saved[0].status, 'draft')
  assert.equal(saved[0].eventDate, null)
  assert.deepEqual(saved[0].servicesIds, [])
  assert.equal(saved[1].status, 'active')
  assert.deepEqual(saved[1].servicesIds, [])
})

test('a newly selected past date waits for confirmation and shows the year', async (t) => {
  saved = []; confirmation = null; settings.custom = {}
  const { el } = await mount(t, modalHarness(eventFunc(null, false, 'active', {
    initialEvent: { clientId: 'client', eventDate: '2025-10-15T12:00:00' },
  }).Children))
  assert.equal(confirmation, null)
  await React.act(async () => el.querySelector('[data-save]').click())
  assert.equal(saved.length, 0)
  assert.equal(confirmation.title, 'Дата уже прошла')
  assert.equal(confirmation.declineButtonName, 'Вернуться')
  assert.match(renderToStaticMarkup(confirmation.text), /Дата начала 15\.10\.2025 уже прошла/)
  await React.act(async () => confirmation.onConfirm())
  assert.equal(saved.length, 1)
})

test('календарь заполняет дату новой заявки без импорта и подсветки ИИ', async (t) => {
  const initialEventDate = '2099-12-30T12:15:00.000Z'
  await mount(t, modalHarness(eventFunc(null, false, 'draft', { initialEventDate }).Children))
  assert.equal(compactProps.eventDate, initialEventDate)
  assert.equal(compactProps.isNew, true)
  assert.equal(compactProps.aiHighlightedFields.size, 0)
})

test('свободный интервал календаря заполняет обе даты нового заказа', async (t) => {
  const initialEventDate = '2099-12-30T12:15:00.000Z'
  const initialDateEnd = '2099-12-30T13:45:00.000Z'
  await mount(t, modalHarness(eventFunc(null, false, 'active', { initialEventDate, initialDateEnd }).Children))
  assert.equal(compactProps.eventDate, initialEventDate)
  assert.equal(compactProps.dateEnd, initialDateEnd)
  assert.equal(compactProps.isDraft, false)
  assert.equal(compactProps.aiHighlightedFields.size, 0)
})

test('an unchanged past calendar day and today save without a warning', async (t) => {
  saved = []; settings.custom = {}
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  for (const [before, after] of [
    ['2025-10-15T10:00:00', '2025-10-15T12:00:00'],
    [futureDate, startOfToday.toISOString()],
  ]) {
    confirmation = null
    eventFromQuery = { _id: 'existing', status: 'active', clientId: 'client', eventDate: before }
    try {
      const { el } = await mount(t, modalHarness(eventFunc('existing').Children))
      await React.act(async () => compactProps.fields.dates.props.children.props.children[0].props.children.props.onChange(after))
      await React.act(async () => el.querySelector('[data-save]').click())
      assert.equal(confirmation?.title === 'Дата уже прошла', false)
      assert.equal(saved.at(-1)?.eventDate, after)
    } finally {
      eventFromQuery = undefined
    }
  }
})

test('moving only the end date to a past day requires confirmation', async (t) => {
  saved = []; confirmation = null; settings.custom = {}
  eventFromQuery = { _id: 'existing', status: 'active', clientId: 'client', eventDate: '2025-10-15T10:00:00', dateEnd: futureDate }
  try {
    const { el } = await mount(t, modalHarness(eventFunc('existing').Children))
    const [, end] = compactProps.fields.dates.props.children.props.children
    await React.act(async () => end.props.children.props.onChange('2025-10-16T12:00:00'))
    await React.act(async () => el.querySelector('[data-save]').click())
    assert.equal(saved.length, 0)
    assert.match(renderToStaticMarkup(confirmation.text), /Дата окончания 16\.10\.2025 уже прошла/)
  } finally {
    eventFromQuery = undefined
  }
})
test('saving a draft preserves private attachments in the outgoing payload', async (t) => {
  user = { role: 'user' }; saved = []; settings.custom = {}
  const storageKey = 'vedelo/tenant/events/existing/documents/private'
  eventFromQuery = {
    _id: 'existing', status: 'draft', clientId: 'client',
    documents: [{ id: 'private', type: 'other', file: { name: 'brief.pdf', storageKey } }],
  }
  try {
    const { el } = await mount(t, modalHarness(eventFunc('existing').Children))
    await React.act(async () => el.querySelector('[data-save]').click())
    assert.equal(saved.length, 1)
    assert.equal(saved[0].documents.length, 1)
    assert.equal(saved[0].documents[0].file.storageKey, storageKey)
  } finally {
    eventFromQuery = undefined
  }
})

test('сбой чтения после замены блокирует сохранение заявки до восстановления документов', async (t) => {
  const { QueryClient } = require('@tanstack/react-query')
  const previous = {
    user, custom: settings.custom, renderCompact, eventFromQuery, saved,
    confirmation, queryClientMock, fetch: global.fetch,
  }
  const a = { id: 'a', type: 'other', title: 'А', file: { storageKey: 'old', name: 'a.pdf' } }
  const c = { id: 'c', type: 'other', title: 'С', url: 'https://example.test/c' }
  const extra = { id: 'b', type: 'other', title: 'Б', url: 'https://example.test/b' }
  const entity = {
    _id: 'entity', status: 'draft', clientId: 'client', description: 'Исходное',
    syncVersion: 1, updatedAt: '2026-12-01T00:00:00Z', documents: [a, c],
  }
  const changed = { ...a, title: 'Заменён А', file: { storageKey: 'latest', name: 'latest.pdf' } }
  const fresh = { ...entity, syncVersion: 3, updatedAt: '2026-12-03T00:00:00Z', documents: [changed, c, extra] }
  const requests = []
  let getCalls = 0
  let resolvePatch
  user = { role: 'dev' }
  settings.custom = {}
  renderCompact = true
  saved = []
  confirmation = null
  eventFromQuery = entity
  queryClientMock = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClientMock.setQueryData(['event', 'entity'], entity)
  queryClientMock.setQueryData(['events'], { data: [entity], total: 1 })
  global.fetch = async (url, options = {}) => {
    requests.push({ url, method: options.method })
    if (options.method === 'GET') {
      getCalls += 1
      return getCalls === 1
        ? { ok: false, status: 503, json: async () => ({ success: false, error: 'Ошибка чтения' }) }
        : { ok: true, status: 200, json: async () => ({ success: true, data: fresh }) }
    }
    if (options.method === 'PATCH') {
      return new Promise((resolve) => {
        resolvePatch = (value) => resolve(value)
      })
    }
    return { ok: true, json: async () => ({ success: true }) }
  }
  t.after(() => {
    queryClientMock?.clear?.()
    user = previous.user
    settings.custom = previous.custom
    renderCompact = previous.renderCompact
    eventFromQuery = previous.eventFromQuery
    saved = previous.saved
    confirmation = previous.confirmation
    queryClientMock = previous.queryClientMock
    global.fetch = previous.fetch
  })
  const EventModal = loadEventFuncWithDocuments()('entity', false, 'draft', { initialTab: 'Файлы и документы' })
  const { el } = await mount(t, modalHarness(EventModal.Children))
  await React.act(async () => el.querySelector('button[title="Редактировать документ"]').click())
  assert.equal(confirmation.title, 'Редактировать документ')
  let saving
  await React.act(async () => {
    saving = confirmation.Children({}).props.onSave({ title: 'Заменён А' }, new Blob(['new']))
    await Promise.resolve()
  })
  await React.act(async () => el.querySelector('[data-save]').click())
  const savesDuringReplacement = saved.length
  await React.act(async () => {
    queryClientMock.setQueryData(['events', 'filtered'], { data: [{ _id: 'entity', syncVersion: 3 }] })
  })
  await React.act(async () => {
    resolvePatch({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: {
          entity: { ...entity, syncVersion: 2, updatedAt: '2026-12-02T00:00:00Z', documents: [changed, c] },
          document: changed,
        },
      }),
    })
    await assert.rejects(saving, /Ошибка чтения/)
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  confirmation = null
  assert.equal(savesDuringReplacement, 0)
  assert.match(el.textContent, /Не удалось получить актуальные документы/)
  const retry = [...el.querySelectorAll('button')].find((button) => button.textContent.includes('Обновить документы'))
  assert.ok(retry)
  await React.act(async () => el.querySelector('[data-save]').click())
  assert.equal(saved.length, 0)
  await React.act(async () => retry.click())
  await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
  assert.deepEqual(requests.map((item) => item.method), ['PATCH', 'GET', 'GET'])
  assert.deepEqual(compactProps.documents.map((item) => item.id).sort(), ['a', 'b', 'c'])
  assert.equal(compactProps.documents.find((item) => item.id === 'a').file.storageKey, 'latest')
  await React.act(async () => el.querySelector('[data-save]').click())
  assert.equal(saved.length, 1)
  assert.deepEqual(saved[0].documents.map((item) => item.id).sort(), ['a', 'b', 'c'])
  assert.equal(saved[0].documents.find((item) => item.id === 'a').file.storageKey, 'latest')
  assert.equal(saved[0].description, 'Исходное')
  assert.equal(saved[0].clientId, 'client')
})

test('draft still needs client and rejects an inverted date range, but type is optional', async (t) => {
  user = { role: 'dev' }; saved = []
  const { el } = await mount(t, modalHarness(eventFunc(null, false, 'draft', { initialEvent: { eventDate: '2026-10-03T12:00:00Z', dateEnd: '2026-10-02T12:00:00Z' } }).Children))
  await React.act(async () => el.querySelector('[data-save]').click())
  assert.ok(compactProps.errors.clientId)
  assert.equal(compactProps.errors.eventType, undefined)
  assert.ok(compactProps.errors.dateEnd)
  assert.equal(saved.length, 0)
})
const compactBase = {
  fields: { dates: React.createElement('input', { defaultValue: 'Дата для проверки' }) }, errors: {}, initialTab: 'Общие', isDraft: true, isNew: true,
  services: [], servicesIds: [], additionalEvents: [], otherContacts: [], documents: [], statusLabel: 'Заявка', address: {},
}

test('unknown date action is a secondary button shown only for a draft with a start date', async (t) => {
  let cleared = 0
  const props = { ...compactBase, onClearDates: () => { cleared += 1 } }
  const { el, root } = await mount(t, Compact, props)
  assert.equal(el.textContent.includes('Дата пока неизвестна'), false)

  await React.act(async () => root.render(React.createElement(Compact, {
    ...props,
    eventDate: '2026-10-17T18:00:00',
  })))
  const button = [...el.querySelectorAll('button')]
    .find((item) => item.textContent.includes('Дата пока неизвестна'))
  assert.ok(button)
  assert.match(button.className, /ui-btn-secondary/)
  await React.act(async () => button.click())
  assert.equal(cleared, 1)

  await React.act(async () => root.render(React.createElement(Compact, {
    ...props,
    eventDate: '2026-10-17T18:00:00',
    isDraft: false,
  })))
  assert.equal(el.textContent.includes('Дата пока неизвестна'), false)
  await React.act(async () => root.render(React.createElement(Compact, {
    ...props, isDraft: false, status: 'canceled', eventDate: '2026-10-17T18:00:00',
  })))
  const clearCanceled = [...el.querySelectorAll('button')]
    .find((item) => item.textContent.includes('Убрать даты'))
  await React.act(async () => clearCanceled.click())
  assert.equal(cleared, 2)
})

test('finance shortcut opens only the finance section', async (t) => {
  const { el } = await mount(t, Compact, { ...compactBase, initialTab: 'Финансы' })
  const openSections = [...el.querySelectorAll('details')]
    .filter((section) => section.open)
    .map((section) => section.querySelector('summary').textContent)
  assert.equal(openSections.length, 1)
  assert.match(openSections[0], /Финансы/)
})

test('date shortcut opens dates without changing the saved status', async (t) => {
  const { el } = await mount(t, Compact, { ...compactBase, openDatesInitially: true })
  const openSections = [...el.querySelectorAll('details')].filter((section) => section.open)
  assert.equal(openSections.length, 1)
  assert.match(openSections[0].textContent, /Дата и время/)
})

test('Обе формы сохраняют важную заметку отдельно от комментария и не теряют ввод при обновлении заказа', async (t) => {
  const previous = { user, custom: settings.custom, renderCompact, saved, eventFromQuery, eventPending }
  t.after(() => {
    settings.custom = previous.custom
    ;({ user, renderCompact, saved, eventFromQuery, eventPending } = previous)
  })
  const type = async (field, text) => React.act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    setter.call(field, text)
    field.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  const formData = { _id: 'note', status: 'draft', clientId: 'client', description: 'Комментарий клиента' }
  const note = el => el.querySelector('textarea[aria-label="Важно"]')
  const add = el => [...el.querySelectorAll('button')].find(button => button.textContent === 'Добавить важное')
  user = legacyUser
  renderCompact = true
  saved = []
  for (const eventFormVariant of ['compact', 'classic']) {
    settings.custom = { eventFormVariant }
    let dirty
    eventFromQuery = formData
    const Editor = modalHarness(eventFunc('note').Children, {
      setOnShowOnCloseConfirmDialog: value => { dirty = value },
    })
    const { el, root } = await mount(t, Editor)
    assert.equal(dirty, false)
    const compact = eventFormVariant === 'compact'
    if (compact) {
      const section = note(el).closest('details')
      assert.equal(section.open, false)
      assert.match(section.querySelector('summary').textContent, /Важное.*Добавить заметку/)
      await React.act(async () => section.querySelector('summary').click())
      assert.equal(section.open, true)
    } else {
      assert.equal(note(el), null)
      assert.equal(add(el).closest('details'), null)
      await React.act(async () => add(el).click())
      assert.equal(document.activeElement === note(el), true)
    }
    assert.equal(dirty, false)
    assert.equal(note(el).maxLength, 500)
    await type(note(el), '  Запасной вход\nКод 12  ')
    assert.equal(dirty, true)
    eventFromQuery = { ...formData, importantNote: 'Старая заметка с сервера' }
    await React.act(async () => root.render(React.createElement(Editor)))
    assert.equal(note(el).value, '  Запасной вход\nКод 12  ')
    await React.act(async () => el.querySelector('[data-save]').click())
    assert.equal(saved.at(-1).importantNote, 'Запасной вход\nКод 12')
    assert.equal(saved.at(-1).description, formData.description)

    eventPending = true
    eventFromQuery = undefined
    const slow = await mount(t, Editor)
    assert.equal(add(slow.el), undefined)
    eventFromQuery = saved.at(-1)
    eventPending = false
    await React.act(async () => slow.root.render(React.createElement(Editor)))
    assert.equal(note(slow.el).value, eventFromQuery.importantNote)
    if (compact) {
      const summary = note(slow.el).closest('details').querySelector('summary')
      assert.match(summary.textContent, /Есть заметка/)
      assert.doesNotMatch(summary.textContent, /Запасной вход/)
      await React.act(async () => summary.click())
    } else assert.equal(note(slow.el).closest('details'), null)
    await type(slow.el.querySelector('textarea[aria-label="Комментарий"]'), 'Только комментарий')
    await React.act(async () => slow.el.querySelector('[data-save]').click())
    assert.equal(saved.at(-1).importantNote, 'Запасной вход\nКод 12')
    assert.equal(saved.at(-1).description, 'Только комментарий')
    await React.act(async () => slow.el.querySelector('[aria-label="Убрать важное"]').click())
    if (compact) {
      const section = note(slow.el).closest('details')
      assert.equal(note(slow.el).value, '')
      assert.equal(section.open, false)
      assert.equal(document.activeElement === section.querySelector('summary'), true)
    } else {
      assert.equal(note(slow.el), null)
      assert.equal(document.activeElement === add(slow.el), true)
    }
    await React.act(async () => slow.el.querySelector('[data-save]').click())
    assert.equal(saved.at(-1).importantNote, '')

    eventFromQuery = null
    const created = await mount(t, modalHarness(eventFunc(null, false, 'draft', {
      initialEvent: { clientId: 'client', description: 'Обычный комментарий' },
    }).Children))
    await React.act(async () => (compact ? note(created.el).closest('details').querySelector('summary') : add(created.el)).click())
    await type(note(created.el), 'я'.repeat(500))
    await React.act(async () => created.el.querySelector('[data-save]').click())
    assert.equal(saved.at(-1).importantNote, 'я'.repeat(500))
    eventFromQuery = { ...formData, importantNote: 'Встречать у входа' }
    const copied = await mount(t, modalHarness(eventFunc('note', true).Children))
    assert.equal(note(copied.el).value, eventFromQuery.importantNote)
  }
})

test('editor waits for an uncached past request before initializing fields', async (t) => {
  eventFromQuery = undefined
  eventPending = true
  const Harness = modalHarness(eventFunc('uncached', false, null, { focusDates: true }).Children)
  const { el, root } = await mount(t, Harness)
  assert.equal(el.querySelector('[data-compact]'), null)
  eventFromQuery = { _id: 'uncached', status: 'draft', clientId: 'client', description: 'Сохранённая заявка', eventDate: '2026-01-01T12:00:00Z' }
  eventPending = false
  await React.act(async () => root.render(React.createElement(Harness)))
  assert.equal(compactProps.status, 'draft')
  assert.equal(compactProps.eventDate, eventFromQuery.eventDate)
  assert.equal(compactProps.openDatesInitially, true)
  assert.equal(el.querySelector('textarea[aria-label="Комментарий"]').value, 'Сохранённая заявка')
  eventFromQuery = undefined
})

test('метки полного ИИ-плана различают старые задачи, правки и одинаковые новые записи без ID', () => {
  const { aiEventEditorOptions } = require('../../helpers/aiEventEditor.mjs')
  const event = { _id: 'review', additionalEvents: [
    { _id: 'kept', title: 'Без правок' },
    { title: 'Совпадение' },
    { _id: 'changed', title: 'Было' },
  ] }
  const plan = { planId: 'plan', eventId: 'review', eventPatch: { additionalEvents: [
    { title: 'Без правок', _id: 'kept', kind: 'task', description: '', date: null, done: false, googleSyncMode: 'event', googleDurationMinutes: 30 },
    { title: 'Совпадение' },
    { title: 'Совпадение' },
    { _id: 'changed', title: 'Стало' },
    { kind: 'event', title: 'Новое событие', date: '2099-12-30T12:00:00Z' },
  ] } }
  const before = JSON.stringify({ event, plan })
  const options = aiEventEditorOptions(plan, event)
  assert.deepEqual(options.aiAdditionalEventIndexes, [2, 3, 4])
  assert.equal(JSON.stringify({ event, plan }), before)
  assert.equal('aiAdditionalEventIndexes' in options.initialEvent, false)
})

test('compact section headers reflect AI-filled fields until their highlights are cleared', async (t) => {
  const props = {
    ...compactBase,
    aiHighlightedFields: new Set([
      'description',
      'servicesIds',
      'dateEnd',
      'address',
      'depositExpectedAmount',
    ]),
  }
  const { el, root } = await mount(t, Compact, props)
  const highlightedTitles = () =>
    [...el.querySelectorAll('details[data-ai-filled="true"] > summary')].map(
      (summary) => summary.textContent
    )

  assert.equal(highlightedTitles().length, 5)
  assert.ok(highlightedTitles().some((title) => title.includes('Другие детали')))
  assert.ok(!highlightedTitles().some((title) => title.includes('Клиент и прочие контакты')))
  assert.ok(highlightedTitles().some((title) => title.includes('услугу и тип события')))
  assert.ok(highlightedTitles().some((title) => title.includes('Дата и время')))
  assert.ok(highlightedTitles().some((title) => title.includes('Место проведения')))
  assert.ok(highlightedTitles().some((title) => title.includes('Финансы')))

  await React.act(async () => root.render(React.createElement(Compact, {
    ...props,
    aiHighlightedFields: new Set(['eventType']),
  })))
  assert.equal(highlightedTitles().length, 1)
  assert.ok(highlightedTitles()[0].includes('услугу и тип события'))
})

test('draft transaction asks for confirmation and promotes the work item before opening transaction form', async (t) => {
  user = { role: 'user' }; saved = []; confirmation = null; transactionEventId = null; renderTransactions = true
  settings.custom = { primaryEntityTerminology: 'orders' }
  const { el } = await mount(t, modalHarness(eventFunc(null, false, 'draft', {
    initialEvent: { clientId: 'client', eventDate: '2026-10-03T12:00:00Z' },
  }).Children))
  assert.equal(el.textContent.includes('Добавить транзакцию'), true)
  await React.act(async () => el.querySelector('[title="Добавить транзакцию"]').click())
  assert.match(confirmation.text, /статус заказа будет изменён на «Подтверждено»/)
  assert.equal(saved.length, 0)
  await React.act(async () => confirmation.onConfirm())
  assert.equal(saved.length, 1)
  assert.equal(saved[0].status, 'active')
  assert.deepEqual(saved[0].servicesIds, [])
  assert.equal(transactionEventId, 'saved')
  assert.equal(compactProps.status, 'active')
  renderTransactions = false; settings.custom = {}
})

test('transactions use a labeled field with the add action and cards inside', async (t) => {
  user = { role: 'user' }; renderTransactions = true; settings.custom = {}
  eventFromQuery = {
    _id: 'existing', status: 'active', clientId: 'client',
    eventDate: '2026-10-03T12:00:00Z', servicesIds: ['service'],
  }
  try {
    transactions = empty
    const { el: emptyEl } = await mount(t, modalHarness(eventFunc('existing').Children))
    const emptyField = emptyEl.querySelector('[data-labeled-container="Транзакции"]')
    assert.ok(emptyField)
    assert.ok(emptyField.querySelector('[title="Добавить транзакцию"]'))
    assert.equal(emptyField.textContent.includes('Пока никаких транзакций не было'), false)

    transactions = [{
      _id: 'transaction-1', eventId: 'existing', type: 'income',
      amount: 5000, category: 'deposit', date: '2026-10-03T12:00:00Z',
    }]
    const { el: filledEl } = await mount(t, modalHarness(eventFunc('existing').Children))
    const field = filledEl.querySelector('[data-labeled-container="Транзакции"]')
    assert.ok(field)
    assert.ok(field.querySelector('[title="Добавить транзакцию"]'))
    assert.match(field.textContent.replace(/\s/g, ''), /5000₽/)
  } finally {
    renderTransactions = false; eventFromQuery = undefined; transactions = empty
  }
})

test('выход после распределения не повторяет вопрос о закрытии, обычная оплата сохраняет его', async (t) => {
  user = { role: 'user' }; renderTransactions = true; settings.custom = {}
  eventFromQuery = {
    _id: 'existing', status: 'active', clientId: 'client', contractSum: 500,
    eventDate: '2021-10-03T12:00:00Z', servicesIds: ['service'],
  }
  try {
    for (const split of [true, false]) {
      let dismiss
      let closed = 0
      confirmation = null
      transactionProps = null
      transactions = empty
      const Harness = modalHarness(eventFunc('existing').Children, {
        setOnCloseButtonFunc: (fn) => { if (fn) dismiss = fn },
        setOnDeclineFunc: (fn) => { if (fn) dismiss = fn },
        closeModal: () => { closed += 1 },
      })
      const { el, root } = await mount(t, Harness)
      await React.act(async () => el.querySelector('[title="Добавить транзакцию"]').click())
      const payment = split
        ? { _id: 'split-payment', type: 'income', amount: 800, allocations: [
            { eventId: 'existing', amount: 500 }, { eventId: 'other', amount: 300 },
          ] }
        : { _id: 'payment', type: 'income', amount: 500, eventId: 'existing' }
      transactionProps.onPaymentSaved(payment)
      transactions = [payment]
      await React.act(async () => root.render(React.createElement(Harness)))
      await React.act(async () => dismiss())
      if (split) {
        assert.equal(confirmation, null)
        assert.equal(closed, 1)
      } else {
        assert.match(confirmation.title, /Закрыть мероприятие/)
        assert.equal(closed, 0)
      }
    }
  } finally {
    renderTransactions = false; eventFromQuery = undefined; transactions = empty
    transactionProps = null; confirmation = null
  }
})

test('new transaction prefills an expected deposit until it is received', async (t) => {
  user = { role: 'user' }; renderTransactions = true; settings.custom = {}
  transactionEventId = null; transactionProps = null
  eventFromQuery = {
    _id: 'existing', status: 'active', clientId: 'client',
    eventDate: '2026-10-03T12:00:00Z', servicesIds: ['service'],
    contractSum: 25000, waitDeposit: true, depositExpectedAmount: 7000,
  }
  try {
    transactions = empty
    const { el } = await mount(t, modalHarness(eventFunc('existing').Children))
    await React.act(async () => el.querySelector('[title="Добавить транзакцию"]').click())
    assert.equal(transactionEventId, 'existing')
    assert.deepEqual(transactionProps.initialValues, {
      type: 'income', category: 'deposit', amount: 7000,
    })
  } finally {
    renderTransactions = false; eventFromQuery = undefined; transactions = empty
    transactionProps = null
  }
})

test('received deposit does not override defaults for the next transaction', async (t) => {
  user = { role: 'user' }; renderTransactions = true; settings.custom = {}
  transactionEventId = null; transactionProps = null
  eventFromQuery = {
    _id: 'existing', status: 'active', clientId: 'client',
    eventDate: '2026-10-03T12:00:00Z', servicesIds: ['service'],
    contractSum: 25000, waitDeposit: true, depositExpectedAmount: 7000,
  }
  transactions = [{
    _id: 'deposit', eventId: 'existing', type: 'income',
    category: 'deposit', amount: 7000,
  }]
  try {
    const { el } = await mount(t, modalHarness(eventFunc('existing').Children))
    await React.act(async () => el.querySelector('[title="Добавить транзакцию"]').click())
    assert.equal(transactionEventId, 'existing')
    assert.equal(transactionProps.initialValues, undefined)
  } finally {
    renderTransactions = false; eventFromQuery = undefined; transactions = empty
    transactionProps = null
  }
})

test('transaction form applies passed deposit category and amount', async (t) => {
  const config = transactionFunc({
    eventId: 'existing',
    contractSum: 25000,
    initialValues: { type: 'income', category: 'deposit', amount: 7000 },
  })
  const { el } = await mount(t, modalHarness(config.Children))
  assert.equal(el.querySelector('input[aria-label="Сумма"]').value, '7000')
  const depositButton = [...el.querySelectorAll('button')].find(
    (button) => button.textContent === 'Задаток'
  )
  assert.ok(depositButton)
  assert.equal(depositButton.getAttribute('aria-pressed'), 'true')
})

test('finance controls and transactions have distinct vertical spacing', async (t) => {
  user = { role: 'user' }; renderTransactions = true; settings.custom = {}
  const { el } = await mount(t, modalHarness(eventFunc(null, false, 'draft').Children))
  const waitDeposit = el.querySelector('button[title="Ждем задаток"]')
  const byContract = el.querySelector('button[title="По договору"]')
  const transactionsField = el.querySelector('[data-labeled-container="Транзакции"]')
  assert.match(waitDeposit.closest('.mt-3').className, /mt-3/)
  assert.match(byContract.closest('[data-ai-field-highlight]').className, /mt-3/)
  assert.match(transactionsField.className, /mt-3/)
  renderTransactions = false
})

test('draft transaction keeps draft status when required confirmation fields are missing', async (t) => {
  user = { role: 'user' }; saved = []; confirmation = null; transactionEventId = null; renderTransactions = true
  settings.custom = {}
  const { el } = await mount(t, modalHarness(eventFunc(null, false, 'draft', {
    initialEvent: { clientId: 'client' },
  }).Children))
  await React.act(async () => el.querySelector('[title="Добавить транзакцию"]').click())
  await React.act(async () => confirmation.onConfirm())
  assert.equal(saved.length, 0)
  assert.equal(transactionEventId, null)
  assert.equal(compactProps.status, 'draft')
  assert.ok(compactProps.errors.eventDate)
  assert.equal(compactProps.errors.servicesIds, undefined)
  renderTransactions = false
})

test('saved draft keeps its status when confirmation is cancelled and updates before transaction opens', async (t) => {
  user = { role: 'user' }; saved = []; confirmation = null; transactionEventId = null; renderTransactions = true
  settings.custom = { primaryEntityTerminology: 'events' }
  eventFromQuery = {
    _id: 'existing', status: 'draft', clientId: 'client',
    eventDate: '2026-10-03T12:00:00Z', servicesIds: ['service'],
  }
  const { el } = await mount(t, modalHarness(eventFunc('existing').Children))
  await React.act(async () => el.querySelector('[title="Добавить транзакцию"]').click())
  assert.match(confirmation.text, /статус мероприятия будет изменён на «Подтверждено»/)
  assert.equal(saved.length, 0)
  assert.equal(transactionEventId, null)
  await React.act(async () => confirmation.onConfirm())
  assert.equal(saved.length, 1)
  assert.equal(saved[0]._id, 'existing')
  assert.equal(saved[0].status, 'active')
  assert.equal(transactionEventId, 'existing')
  renderTransactions = false; eventFromQuery = undefined; settings.custom = {}
})

test('classic editor also offers draft transaction with confirmation', async (t) => {
  user = legacyUser; saved = []; confirmation = null; transactionEventId = null
  settings.custom = { eventFormVariant: 'classic', primaryEntityTerminology: 'orders' }
  eventFromQuery = {
    _id: 'classic', status: 'draft', clientId: 'client',
    eventDate: '2026-10-03T12:00:00Z', servicesIds: [],
  }
  const { el } = await mount(t, modalHarness(eventFunc('classic').Children))
  await React.act(async () => el.querySelector('[title="Добавить транзакцию"]').click())
  assert.match(confirmation.text, /статус заказа будет изменён на «Подтверждено»/)
  await React.act(async () => confirmation.onConfirm())
  assert.equal(saved[0].status, 'active')
  assert.equal(transactionEventId, 'classic')
  eventFromQuery = undefined; settings.custom = {}
})

test('date summary uses local days, uppercase weekdays and compact same-day time ranges', async (t) => {
  const cases = [
    ['2026-10-17T18:00:00', '2026-10-17T19:00:00', '17 окт. СБ 18:00 - 19:00'],
    ['2026-10-17T18:00:00', '2026-10-18T19:00:00', '17 окт. СБ 18:00 - 18 окт. ВС 19:00'],
    ['2026-10-17T18:00:00', null, '17 окт. СБ 18:00'],
    [null, null, 'Пока неизвестны'],
    ['2026-10-17T18:00:00', '2027-10-17T19:00:00', '17 окт. СБ 18:00 - 17 окт. 2027 ВС 19:00'],
  ]
  for (const [eventDate, dateEnd, expected] of cases) {
    const { el } = await mount(t, Compact, { ...compactBase, eventDate, dateEnd })
    const summary = [...el.querySelectorAll('summary')].find((item) => item.textContent.includes('Дата и время'))
    assert.equal(summary.textContent, `Дата и время${expected}`)
  }
})

test('selected service chips belong to the services section and remove the chosen service', async (t) => {
  let removed
  const { el } = await mount(t, Compact, {
    ...compactBase, services: [{ _id: 'service-1', title: 'Ведущий' }], servicesIds: ['service-1'],
    onRemoveService: (id) => { removed = id },
  })
  const chip = el.querySelector('[aria-label="Убрать услугу «Ведущий»"]')
  const section = chip.closest('details')
  assert.ok(section.querySelector('summary').textContent.includes('Услуги и тип события'))
  assert.equal(section.open, false)
  section.open = true
  await React.act(async () => chip.click())
  assert.equal(removed, 'service-1')
})

test('тип работы и услуги видны в разных строках заголовка', async (t) => {
  const { el } = await mount(t, Compact, {
    ...compactBase, eventType: 'Банкет', services: [{ _id: 'svc', title: 'Ведущий' }], servicesIds: ['svc'],
  })
  const summary = el.querySelector('[aria-label="Убрать услугу «Ведущий»"]').closest('details').querySelector('summary')
  assert.equal(summary.querySelector('span > span:first-child').textContent, 'Банкет')
  assert.equal(summary.querySelector('span > span:last-child').textContent, 'Ведущий')
})

test('comment lives in other details while client validation opens contacts only', async (t) => {
  const props = {
    ...compactBase,
    isNew: false,
    fields: {
      description: React.createElement('textarea', { 'aria-label': 'Комментарий' }),
      contacts: React.createElement('div', { 'data-contacts': true }, 'Прочие контакты'),
      documents: React.createElement('div', { 'data-documents': true }, 'Документы'),
    },
  }
  const { el, root } = await mount(t, Compact, props)
  assert.equal(el.querySelectorAll('textarea').length, 1)
  const details = el.querySelector('textarea').closest('details')
  assert.match(details.querySelector('summary').textContent, /Другие детали/)
  const section = el.querySelector('[data-contacts]').closest('details')
  assert.ok(section.querySelector('summary').textContent.includes('Клиент и прочие контакты'))
  assert.equal(section.open, true)
  section.open = false
  assert.equal(section.querySelector('textarea'), null)
  assert.equal(section.querySelector('[data-documents]'), null)
  await React.act(async () => root.render(React.createElement(Compact, { ...props, errors: { clientId: 'Выберите клиента' }, validationAttempt: 1 })))
  assert.equal(section.open, true)
  assert.equal(details.open, false)
})

test('новая заявка открывает контакты, дела доступны отдельно и показывают ближайшее', async (t) => {
  const { el } = await mount(t, Compact, {
    ...compactBase,
    isNew: true,
    isDraft: true,
    fields: {
      client: React.createElement('span', { 'data-main': true }),
      contacts: React.createElement('span', { 'data-extra': true }),
      reminders: React.createElement('span', { 'data-tasks': true }),
    },
    additionalEvents: [
      { title: 'Выполнено', done: true, date: '2026-01-01' },
      { title: 'Перезвонить', date: '2026-01-03' },
      { title: 'Уточнить адрес', date: '2026-01-02' },
    ],
  })
  const contacts = el.querySelector('[data-main]').closest('details')
  assert.ok(contacts.open)
  assert.equal(el.querySelector('[data-extra]').closest('details'), contacts)
  const tasks = el.querySelector('[data-tasks]').closest('details')
  assert.notEqual(tasks, contacts)
  assert.match(tasks.querySelector('summary').textContent, /Задачи и события.*Уточнить адрес.*Ещё 1/)
  assert.match(el.textContent, /можно сохранить без даты/)
})

test('незаполненная причина отмены раскрывает раздел статуса', async (t) => {
  const { el } = await mount(t, Compact, {
    ...compactBase,
    status: 'canceled',
    fields: { status: React.createElement('input', { 'aria-label': 'Причина отмены' }) },
    errors: { cancelReason: 'Укажите причину отмены' },
    validationAttempt: 1,
  })
  assert.ok(el.querySelector('[aria-label="Причина отмены"]').closest('details').open)
})

test('загрузка и повторный запрос каталога сохраняют выбранные услуги и правки в форме', async (t) => {
  renderCompact = true
  settings.custom = {}
  eventFromQuery = {
    _id: 'from-history', status: 'draft', clientId: 'client', servicesIds: ['s1', 's2'],
  }
  servicesQuery = { isPending: true }
  t.after(() => {
    renderCompact = false
    eventFromQuery = undefined
    servicesQuery = { data: empty }
  })
  const Editor = modalHarness(eventFunc('from-history').Children)
  const { root, el } = await mount(t, Editor)
  const render = () => React.act(async () => root.render(React.createElement(Editor)))
  assert.match(el.textContent, /Выбрано услуг: 2/)
  assert.match(el.textContent, /Загружаем услуги/)
  assert.equal(el.querySelector('[title="Выбрать услуги"]'), null)
  assert.equal(el.querySelector('.compact-event-service'), null)

  let retries = 0
  servicesQuery = { isError: true, refetch: () => { retries++ } }
  await render()
  assert.match(el.textContent, /Не удалось загрузить услуги/)
  assert.doesNotMatch(el.textContent, /Услуги не добавлены/)
  await React.act(async () => el.querySelector('[data-save]').click())
  assert.deepEqual(saved.at(-1).servicesIds, ['s1', 's2'])
  const retry = [...el.querySelectorAll('button')].find(button => button.textContent === 'Повторить')
  await React.act(async () => retry.click())
  assert.equal(retries, 1)

  servicesQuery = { data: [{ _id: 's1', title: 'Ведущий' }, { _id: 's2', title: 'Звук' }] }
  await render()
  assert.match(el.textContent, /Ведущий, Звук/)
  await React.act(async () => el.querySelector('[aria-label="Убрать услугу «Звук»"]').click())
  servicesQuery = { data: [...servicesQuery.data, { _id: 's3', title: 'Свет' }] }
  await render()
  await React.act(async () => el.querySelector('[data-save]').click())
  assert.deepEqual(saved.at(-1).servicesIds, ['s1'])
})

test('локальные правки услуг остаются видимыми при отключённой синхронизации', async (t) => {
  settings.custom = { disableServerSync: true }
  localServices = [{ _id: 's1', title: 'Локальная правка', _localOnly: true }]
  servicesQuery = { data: [{ _id: 's1', title: 'Исходная услуга' }] }
  t.after(() => {
    settings.custom = {}
    localServices = empty
    servicesQuery = { data: empty }
  })
  await mount(t, modalHarness(eventFunc(null, false, 'draft').Children))
  assert.equal(compactProps.services[0].title, 'Локальная правка')
})

test('service selection stages changes until apply and allows clearing all services', async (t) => {
  let pickerProps
  let applied
  const selectServices = load('layouts/modals/modalsFunc/selectEventServicesFunc.js', {
    ...mocks,
    '@components/ServiceMultiSelect': (props) => { pickerProps = props; return null },
  }).default
  const modal = selectServices(['original'], (ids) => { applied = ids })
  const { el } = await mount(t, modalHarness(modal.Children))
  assert.deepEqual(pickerProps.value, ['original'])
  await React.act(async () => pickerProps.onChange(['new']))
  assert.equal(applied, undefined)
  await React.act(async () => pickerProps.onChange([]))
  await React.act(async () => el.querySelector('[data-save]').click())
  assert.deepEqual(applied, [])
})

test('finance summary distinguishes actual payments, costs and expected deposit', async (t) => {
  const props = { ...compactBase, contractSum: 30000, paidAmount: 10000, expenseAmount: 2000 }
  const { el, root } = await mount(t, Compact, props)
  const summary = () => [...el.querySelectorAll('summary')].find((item) => item.textContent.includes('Финансы'))
  assert.match(summary().textContent.replace(/\s/g, ''), /Оплачено:10000₽•Затраты:2000₽•Договорнаясумма:30000₽/)
  assert.ok(summary().querySelector('.whitespace-normal'))
  await React.act(async () => root.render(React.createElement(Compact, { ...props, paidAmount: 0, expenseAmount: 0, waitDeposit: true, depositExpectedAmount: 5000 })))
  assert.match(summary().textContent, /Оплачено: 0 ₽/)
  assert.equal(summary().textContent.includes('Затраты:'), false)
  assert.match(summary().textContent.replace(/\s/g, ''), /ждёмзадаток5000₽/)
})
test('collapsed sections retain field state and expose summaries; invalid dates open automatically', async (t) => {
  const props = { ...compactBase, contractSum: 25000, waitDeposit: true, depositExpectedAmount: 5000 }
  const { el, root } = await mount(t, Compact, props)
  const section = [...el.querySelectorAll('details')].find((item) => item.textContent.includes('Дата и время'))
  assert.equal(section.open, false)
  assert.match(el.textContent, /25.*000.*₽/)
  const field = section.querySelector('input'); field.value = 'Изменённая дата'
  section.open = true; section.open = false
  assert.equal(field.value, 'Изменённая дата')
  await React.act(async () => root.render(React.createElement(Compact, { ...props, errors: { dateEnd: 'Неверный интервал' }, validationAttempt: 1 })))
  assert.equal(section.open, true)
})

test('transfer caption names the colleague while the section stays collapsed', async (t) => {
  const props = {
    ...compactBase,
    isTransferred: true,
    colleague: {
      _id: 'colleague-1',
      firstName: 'Михаил',
      secondName: 'Гладких',
    },
  }
  const { el, root } = await mount(t, Compact, props)
  const section = () =>
    [...el.querySelectorAll('details')].find((item) =>
      item.textContent.includes('Другие детали')
    )
  const caption = () => section().querySelector('summary').textContent

  assert.equal(caption().includes('Передано: Михаил Гладких'), true)
  assert.equal(section().open, false)

  await React.act(async () =>
    root.render(React.createElement(Compact, { ...props, colleague: null }))
  )
  assert.equal(caption().includes('Передано коллеге'), true)
  assert.equal(caption().includes('Михаил'), false)

  await React.act(async () =>
    root.render(React.createElement(Compact, { ...props, isTransferred: false }))
  )
  assert.match(caption(), /Комментарий, дата заявки, передача коллеге/)
  await React.act(async () =>
    root.render(React.createElement(Compact, { ...compactBase, showColleagueTransferControls: false }))
  )
  assert.match(caption(), /Комментарий, дата заявки$/)
})

test('compact editor passes the transfer state and the chosen colleague to the caption', async (t) => {
  user = { role: 'user' }
  clients = [
    {
      _id: 'colleague-1',
      clientType: 'colleague',
      firstName: 'Михаил',
      secondName: 'Гладких',
      phone: '+79233176270',
    },
  ]
  try {
    await mount(t, modalHarness(eventFunc(null, false, 'draft', {
      initialEvent: { isTransferred: true, colleagueId: 'colleague-1' },
    }).Children))
    assert.equal(compactProps.isTransferred, true)
    assert.equal(compactProps.colleague.firstName, 'Михаил')
    assert.equal(compactProps.colleague.phone, '+79233176270')
  } finally {
    clients = empty
  }
})

test('editor renders the transfer caption with the colleague name in the collapsed section', async (t) => {
  user = { role: 'user' }
  renderCompact = true
  clients = [
    {
      _id: 'colleague-1',
      clientType: 'colleague',
      firstName: 'Михаил',
      secondName: 'Гладких',
      phone: '+79233176270',
    },
  ]
  try {
    const { el } = await mount(t, modalHarness(eventFunc(null, false, 'draft', {
      initialEvent: { isTransferred: true, colleagueId: 'colleague-1' },
    }).Children))
    const section = [...el.querySelectorAll('details')].find((item) =>
      item.querySelector('summary')?.textContent.includes('Другие детали')
    )
    assert.ok(section)
    assert.equal(section.open, false)
    assert.match(
      section.querySelector('summary').textContent,
      /Передано: Михаил Гладких/
    )
  } finally {
    renderCompact = false
    clients = empty
  }
})

test('regular users can save a compact draft without services and date', async (t) => {
  user = { role: 'user' }; saved = []
  const { el } = await mount(t, modalHarness(eventFunc(null, false, 'draft', { initialEvent: { clientId: 'client', eventType: 'Праздник' } }).Children))
  await React.act(async () => el.querySelector('[data-save]').click())
  assert.equal(saved.length, 1)
  assert.ok(el.querySelector('[data-compact]'))
})
test('retrying validation reopens a manually collapsed invalid section', async (t) => {
  const props = { ...compactBase, errors: { eventType: 'Выберите тип' }, validationAttempt: 1 }
  const { el, root } = await mount(t, Compact, props)
  const section = el.querySelector('[data-invalid="true"] details')
  assert.equal(section.open, true)
  section.open = false
  await React.act(async () => {
    root.render(React.createElement(Compact, { ...props, validationAttempt: 2 }))
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
  assert.equal(section.open, true)
})

test('выбор, редактирование и создание клиента в компактном заказе работают независимо', async (t) => {
  const actions = []
  let created
  clients = [{ _id: 'first', firstName: 'Надежда' }, { _id: 'second', firstName: 'Анна' }]
  atoms.modalsFuncAtom.client = {
    select(done) { actions.push('select'); done('first') },
    view(id) { actions.push(['view', id]) },
    edit(id) { actions.push(['edit', id]) },
    add(done) { actions.push('add'); created = done },
  }
  renderCompact = true
  t.after(() => {
    renderCompact = false
    clients = empty
    delete atoms.modalsFuncAtom.client
  })
  const { el } = await mount(t, modalHarness(eventFunc(null, false, 'draft').Children))
  const field = el.querySelector('[data-relation-field]')
  const select = field.querySelector('button[aria-label="Выбрать клиента"]')
  const add = () => field.querySelector('button[aria-label="Создать нового клиента"]')
  const edit = () => field.querySelector('button[aria-label="Редактировать клиента"]')
  const view = () => field.querySelector('button[aria-label="Просмотреть клиента"]')
  const clear = () => field.querySelector('button[aria-label="Очистить выбор клиента"]')
  assert.equal(el.textContent.includes('Новый клиент'), false)
  assert.equal(edit(), null)
  assert.ok(add().classList.contains('action-icon-button--success'))
  assert.equal(add().textContent, '')
  await React.act(async () => add().click())
  assert.equal(compactProps.selectedClient, null)
  await React.act(async () => select.click())
  assert.equal(select.textContent, 'Надежда')
  assert.equal(view().nextElementSibling, edit())
  assert.equal(edit().nextElementSibling, clear())
  assert.equal(clear().nextElementSibling, add())
  await React.act(async () => view().click())
  await React.act(async () => edit().click())
  await React.act(async () => add().click())
  assert.equal(select.textContent, 'Надежда')
  await React.act(async () => created(clients[1]))
  assert.equal(select.textContent, 'Анна')
  await React.act(async () => edit().click())
  await React.act(async () => clear().click())
  assert.equal(compactProps.selectedClient, null)
  assert.equal(field.querySelectorAll('[data-relation-actions] button').length, 1)
  await React.act(async () => el.querySelector('[data-save]').click())
  assert.equal(compactProps.errors.clientId, 'Выберите клиента')
  await React.act(async () => select.click())
  assert.ok(!compactProps.errors.clientId)
  assert.deepEqual(actions, ['add', 'select', ['view', 'first'], ['edit', 'first'], 'add', ['edit', 'second'], 'select'])
})

test('в закрытом заказе заблокированы выбор клиента и все четыре действия', async (t) => {
  renderCompact = true
  atoms.modalsFuncAtom.client = { view: noop }
  eventFromQuery = { _id: 'closed', status: 'closed', clientId: 'first' }
  t.after(() => {
    renderCompact = false
    eventFromQuery = undefined
    delete atoms.modalsFuncAtom.client
  })
  const { el } = await mount(t, modalHarness(eventFunc('closed').Children))
  const buttons = el.querySelectorAll('[data-relation-field] button')
  assert.equal(buttons.length, 6)
  assert.equal(el.querySelector('[data-relation-toggle]').getAttribute('aria-expanded'), 'false')
  assert.ok([...buttons].every(button => button.disabled))
})
