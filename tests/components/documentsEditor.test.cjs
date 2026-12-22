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
let openedModal

const mocks = {
  '@helpers/fieldHelp.json': require('../../helpers/fieldHelp.json'),
  '@components/FieldHelp': () => null,
  jotai: {
    useAtomValue: () => ({ add: (config) => { openedModal = config } }),
  },
  '@tanstack/react-query': {
    useQueryClient: () => ({ setQueryData() {}, setQueriesData() {} }),
  },
  '@state/atoms': { modalsFuncAtom: {} },
  '@components/Notice': ({ children }) => React.createElement('div', null, children),
  '@components/AddIconButton': ({ title, label, onClick }) => React.createElement('button', { title, onClick }, label),
  '@components/IconActionButton': ({ title, variant, onClick }) => React.createElement('button', { title, 'data-variant': variant || 'neutral', onClick }),
  '@components/DocumentCreateDialog': () => null,
  '@components/DocumentEditDialog': () => React.createElement('div', { 'data-edit-dialog': true }),
  '@components/ReceiptPaymentDialog': () => null,
  '@helpers/documentWorkflow': { getPaymentsWithoutReceipts: () => [] },
  '@helpers/documentTypes': {
    getDocumentDefaultTitle: () => 'Документ',
    getDocumentTypeLabel: (type, customTypeName) => customTypeName || type,
  },
  '@helpers/eventDocuments': { normalizeEventDocuments: (items) => items },
  '@helpers/apiClient': { apiJson: async () => ({}) },
  '@fortawesome/free-regular-svg-icons': { faTrashAlt: {} },
  '@fortawesome/free-solid-svg-icons/faPencilAlt': { faPencilAlt: {} },
}

function load(filename, dependencies = mocks) {
  const absolute = path.resolve(filename)
  const { code } = transformSync(readFileSync(absolute, 'utf8'), {
    filename: absolute,
    jsc: {
      parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } },
    },
    module: { type: 'commonjs' },
  })
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', code)(
    (id) => (id in dependencies ? dependencies[id] : require(id)),
    mod,
    mod.exports
  )
  return mod.exports
}

test.before(async () => loadBindings())
test.after(() => dom.window.close())

async function replacementFixture(t, { entityType = 'clients', initial, local, beforeSave, getResponse } = {}) {
  const { QueryClient, QueryClientProvider, useQuery, skipToken } = require('@tanstack/react-query')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const documentHelpers = await import('../../helpers/eventDocuments.js')
  const normalize = items => documentHelpers.normalizeEventDocuments(items, { trustStorageKey: true })
  const singular = entityType === 'clients' ? 'client' : 'event'
  const a = { id: 'a', type: 'other', title: 'А', file: { storageKey: 'old', name: 'a.pdf' } }
  const b = { id: 'b', type: 'other', title: 'Б', url: 'https://example.test/b' }
  const entity = { _id: 'entity', name: 'Исходное имя', updatedAt: '2026-12-01T00:00:00Z', documents: [a], ...initial }
  client.setQueryData([singular, entity._id], entity)
  client.setQueryData([entityType], entityType === 'clients' ? [entity] : { data: [entity], total: 1 })
  client.setQueryData([entityType, 'filtered'], entityType === 'clients' ? [entity, { _id: 'other' }] : { data: [entity] })
  const DocumentsEditor = load('components/DocumentsEditor.js', {
    ...mocks,
    '@tanstack/react-query': require('@tanstack/react-query'),
    '@helpers/eventDocuments': documentHelpers,
    '@helpers/apiClient': await import('../../helpers/apiClient.js'),
  }).default
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const requests = []
  let resolveResponse, formDocuments, changeLocal
  const originalFetch = global.fetch
  global.fetch = async (url, options) => {
    requests.push({ url, ...options })
    if (options.method === 'GET' && getResponse) return getResponse()
    if (options.method !== 'PATCH') return { ok: true, json: async () => ({ success: true }) }
    return new Promise(resolve => { resolveResponse = value => resolve({ ok: true, json: async () => value }) })
  }
  function Form() {
    const { data } = useQuery({ queryKey: [singular, entity._id], queryFn: skipToken })
    const [documents, setDocuments] = React.useState(() => normalize(local || entity.documents))
    formDocuments = documents
    changeLocal = items => setDocuments(normalize(items))
    return React.createElement(DocumentsEditor, {
      documents: entityType === 'clients' ? data.documents : documents,
      entityType, entityId: entity._id,
      onChange: entityType === 'clients'
        ? next => fetch(`/api/clients/${entity._id}`, { method: 'PUT', body: JSON.stringify({ ...data, documents: next }) })
        : setDocuments,
    })
  }
  t.after(async () => {
    await React.act(async () => root.unmount())
    global.fetch = originalFetch
    client.clear()
    container.remove()
  })
  await React.act(async () => root.render(React.createElement(QueryClientProvider, { client }, React.createElement(Form))))
  if (beforeSave) await React.act(async () => beforeSave(client, entity, b))
  await React.act(async () => container.querySelector('button[title="Редактировать документ"]').click())
  let saving
  await React.act(async () => { saving = openedModal.Children({}).props.onSave({ title: 'Заменён А' }, new Blob(['new'])) })
  return {
    client, container, requests, a, b, entity, changeLocal,
    get formDocuments() { return formDocuments },
    async finish(responseEntity) {
      await React.act(async () => {
        resolveResponse({ success: true, data: { entity: responseEntity, document: responseEntity.documents[0] } })
        await saving
        await new Promise(resolve => setTimeout(resolve, 10))
      })
    },
  }
}

test('замена клиента не отправляет повторный PUT и показывает соседний документ в обоих кэшах', async t => {
  const f = await replacementFixture(t)
  const changed = { ...f.a, title: 'Заменён А', file: { storageKey: 'new', name: 'new.pdf' } }
  const current = { ...f.entity, name: 'Правка соседнего поля' }
  f.client.setQueryData(['client', 'entity'], current)
  await f.finish({ ...f.entity, updatedAt: '2026-12-02T00:00:00Z', documents: [changed, f.b] })
  assert.deepEqual(f.requests.map(item => item.method), ['PATCH'])
  assert.equal(f.client.getQueryData(['client', 'entity']).name, current.name)
  assert.deepEqual(f.client.getQueryData(['client', 'entity']).documents, [changed, f.b])
  for (const key of [['clients'], ['clients', 'filtered']]) {
    assert.deepEqual(f.client.getQueryData(key)[0].documents, [changed, f.b])
  }
  assert.equal(f.client.getQueryData(['clients', 'filtered'])[1]._id, 'other')
  assert.ok(f.container.querySelector('[data-document-card="a"]'))
  assert.ok(f.container.querySelector('[data-document-card="b"]'))
})

test('сохранение формы заявки после замены сохраняет соседний документ, локальные правки и legacy, но не удалённые документы', async t => {
  const a = { id: 'a', title: 'А', file: { storageKey: 'old', name: 'a.pdf' } }
  const c = { id: 'c', title: 'С', url: 'https://example.test/c' }
  const removed = { id: 'removed', title: 'Удалён', url: 'https://example.test/removed' }
  const legacy = { mobileUploadId: 'legacy', name: 'Старый файл', url: 'https://example.test/legacy' }
  const localNew = { id: 'local', title: 'Локальная ссылка', url: 'https://example.test/local' }
  const f = await replacementFixture(t, { entityType: 'events', initial: { documents: [a, c, removed], documentFiles: [legacy] }, local: [a, c, removed, { id: 'legacy', title: legacy.name, file: legacy }] })
  await React.act(async () => f.changeLocal([a, { ...c, title: 'Несохранённая правка' }, removed, { id: 'legacy', title: legacy.name, file: legacy }, localNew]))
  const changed = { ...a, file: { storageKey: 'new', name: 'new.pdf' } }
  await f.finish({ ...f.entity, updatedAt: '2026-12-02T00:00:00Z', documents: [changed, c, f.b] })
  const savedForm = JSON.parse(JSON.stringify({ documents: f.formDocuments }))
  assert.deepEqual(savedForm.documents.map(item => item.id).sort(), ['a', 'b', 'c', 'legacy', 'local'])
  assert.equal(savedForm.documents.find(item => item.id === 'c').title, 'Несохранённая правка')
  assert.equal(savedForm.documents.find(item => item.id === 'a').file.storageKey, 'new')
  assert.ok(f.container.querySelector('[data-document-card="b"]'))
})

for (const entityType of ['clients', 'events']) {
  test(`запоздалый ответ замены ${entityType} не публикуется поверх новой версии`, async t => {
    const f = await replacementFixture(t, { entityType })
    const singular = entityType === 'clients' ? 'client' : 'event'
    const newer = { ...f.entity, updatedAt: '2026-12-03T00:00:00Z', documents: [{ ...f.a, title: 'Новее' }, f.b] }
    await React.act(async () => {
      f.client.setQueryData([singular, 'entity'], newer)
      f.client.setQueryData([entityType, 'filtered'], entityType === 'clients' ? [newer] : { data: [newer] })
      if (entityType === 'events') f.changeLocal(newer.documents)
    })
    const latestForm = f.formDocuments
    await f.finish({ ...f.entity, updatedAt: '2026-12-02T00:00:00Z', documents: [{ ...f.a, title: 'Устаревший ответ' }] })
    assert.deepEqual(f.client.getQueryData([singular, 'entity']), newer)
    assert.deepEqual(entityType === 'clients' ? f.client.getQueryData([entityType, 'filtered'])[0] : f.client.getQueryData([entityType, 'filtered']).data[0], newer)
    if (entityType === 'events') assert.deepEqual(f.formDocuments, latestForm)
    assert.deepEqual(f.requests.map(item => item.method), ['PATCH'])
  })
}

test('запоздалый PATCH согласует только обновившийся кэш с формой и сохраняет разрешённые привязки', async t => {
  const c = { id: 'c', title: 'С', url: 'https://example.test/c' }
  const f = await replacementFixture(t, { entityType: 'events', initial: { syncVersion: 1, documents: [
    { id: 'a', title: 'А', file: { storageKey: 'old', name: 'a.pdf' } }, c,
  ] } })
  await React.act(async () => f.changeLocal([f.a, { ...c, title: 'Локальная правка' }]))
  const changed = { ...f.a, file: { storageKey: 'latest', name: 'latest.pdf' } }
  const extra = { ...f.b, url: '', file: { storageKey: 'extra', name: 'extra.pdf' } }
  // Версия важнее времени: часы источников могут расходиться.
  const newer = { ...f.entity, syncVersion: 3, documents: [changed, c, extra] }
  await React.act(async () => f.client.setQueryData(['events', 'filtered'], { data: [newer] }))
  assert.equal(f.formDocuments[0].file.storageKey, 'old')
  await f.finish({ ...f.entity, syncVersion: 2, updatedAt: '2026-12-02T00:00:00Z', documents: [
    { ...f.a, file: { storageKey: 'intermediate', name: 'intermediate.pdf' } }, c,
  ] })
  const { normalizeEntityDocuments, getDocumentStorageKeys } = await import('../../helpers/entityDocuments.js')
  const saved = normalizeEntityDocuments(JSON.parse(JSON.stringify(f.formDocuments)), {
    allowedStorageKeys: getDocumentStorageKeys(newer.documents),
  })
  assert.deepEqual(saved.map(item => item.file?.storageKey).filter(Boolean).sort(), ['extra', 'latest'])
  assert.equal(saved.find(item => item.id === 'c').title, 'Локальная правка')
  assert.deepEqual(f.client.getQueryData(['events', 'filtered']).data[0], newer)
  assert.equal(f.client.getQueryData(['event', 'entity']).syncVersion, 1)
  assert.deepEqual(f.requests.map(item => item.method), ['PATCH'])
})

for (const fails of [false, true]) {
  test(`неполный новый кэш требует полного GET; ошибка=${fails}`, async t => {
    let fresh
    const f = await replacementFixture(t, {
      entityType: 'events', initial: { syncVersion: 1 },
      getResponse: () => ({ ok: !fails, status: fails ? 503 : 200, json: async () => fails
        ? { success: false, error: 'Ошибка чтения' }
        : { success: true, data: fresh } }),
    })
    fresh = { ...f.entity, syncVersion: 3, documents: [
      { ...f.a, file: { storageKey: 'latest', name: 'latest.pdf' } }, f.b,
    ] }
    await React.act(async () => f.client.setQueryData(['events', 'filtered'], {
      data: [{ _id: 'entity', syncVersion: 3 }],
    }))
    const finish = () => f.finish({ ...f.entity, syncVersion: 2, documents: [f.a] })
    if (fails) {
      await assert.rejects(finish, /Ошибка чтения/)
      assert.equal(f.formDocuments[0].file.storageKey, 'old')
    } else {
      await finish()
      assert.deepEqual(f.formDocuments.map(item => item.id), ['a', 'b'])
      assert.equal(f.formDocuments[0].file.storageKey, 'latest')
    }
    assert.deepEqual(f.requests.map(item => item.method), ['PATCH', 'GET'])
    assert.equal(f.requests[1].url, '/api/events/entity')
  })
}

test('заявка: при замене только что добавленного файла подтверждённая версия важнее исходного черновика', async t => {
  const added = { id: 'a', type: 'other', title: 'А', file: { storageKey: 'old', name: 'a.pdf' } }
  const f = await replacementFixture(t, { entityType: 'events', initial: { documents: [] }, local: [added] })
  const changed = { ...added, title: 'Сохранённый акт', file: { storageKey: 'new', name: 'new.pdf' } }
  await f.finish({ ...f.entity, documents: [changed, f.b] })
  assert.deepEqual(f.formDocuments.map(item => item.id), ['a', 'b'])
  assert.equal(f.formDocuments[0].file.storageKey, 'new')
  assert.equal(f.formDocuments[0].title, changed.title)
})

test('обновление кэша до PATCH не превращает добавление из другой вкладки в локальное удаление', async t => {
  const f = await replacementFixture(t, {
    entityType: 'events',
    beforeSave(client, entity, b) {
      client.setQueryData(['event', entity._id], { ...entity, documents: [...entity.documents, b] })
    },
  })
  await f.finish({ ...f.entity, updatedAt: '2026-12-02T00:00:00Z', documents: [{ ...f.a, file: { storageKey: 'new', name: 'new.pdf' } }, f.b] })
  assert.deepEqual(f.formDocuments.map(item => item.id), ['a', 'b'])
})

test('document actions keep edit before delete to the right of title and description', async () => {
  const DocumentsEditor = load('components/DocumentsEditor.js').default
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await React.act(async () => {
    root.render(
      React.createElement(DocumentsEditor, {
        documents: [
          {
            id: 'brief',
            type: 'other',
            customTypeName: 'Бриф',
            title: 'Бриф клиента',
            url: 'https://example.test/brief',
          },
        ],
        onChange() {},
      })
    )
  })

  const edit = container.querySelector('button[title="Редактировать документ"]')
  const remove = container.querySelector('button[title="Удалить документ"]')
  assert.ok(edit)
  assert.ok(remove)
  assert.equal(edit.parentElement, remove.parentElement)
  assert.ok(edit.compareDocumentPosition(remove) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING)
  assert.match(edit.parentElement.parentElement.className, /justify-between/)
  assert.equal(remove.dataset.variant, 'danger')

  await React.act(async () => edit.click())
  assert.equal(openedModal.title, 'Редактировать документ')
  assert.equal(openedModal.confirmButtonName, 'Сохранить')

  await React.act(async () => root.unmount())
  container.remove()
})

test('read-only document list only opens files and hides editing actions', async () => {
  const baseMocks = {
    ...mocks,
    '@helpers/documentWorkflow': {
      getPaymentsWithoutReceipts: () => [
        { _id: 'payment-1', amount: 5000, date: '2026-12-01' },
      ],
    },
  }
  const DocumentsEditor = load('components/DocumentsEditor.js', baseMocks).default
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    await React.act(async () => {
      root.render(
        React.createElement(DocumentsEditor, {
          readOnly: true,
          showHeading: false,
          documents: [
            {
              id: 'brief',
              type: 'other',
              customTypeName: 'Бриф',
              title: 'Бриф клиента',
              url: 'https://example.test/brief',
            },
          ],
        })
      )
    })
    assert.equal(container.querySelector('button[title="Добавить документ"]'), null)
    assert.equal(container.querySelector('button[title="Редактировать документ"]'), null)
    assert.equal(container.querySelector('button[title="Удалить документ"]'), null)
    assert.doesNotMatch(container.textContent, /привязан чек/)
    const openButton = [...container.querySelectorAll('button')]
      .find((button) => button.textContent.includes('example.test/brief'))
    assert.ok(openButton, 'документ должен оставаться кликабельным для открытия')
    assert.equal(openButton.disabled, false)
  } finally {
    await React.act(async () => root.unmount())
    container.remove()
  }
})

test('чек показывает долю заказа, открывает весь платёж и привязывает только подходящие поступления', async (t) => {
  const { QueryClient, QueryClientProvider, useQuery, skipToken } = require('@tanstack/react-query')
  const { queryKeys } = load('helpers/queryKeys.js')
  const client = new QueryClient()
  const eventId = 'event'
  const split = {
    _id: 'split', type: 'income', amount: 800, date: '2026-12-01',
    allocations: [{ eventId, amount: 300 }, { eventId: 'other', amount: 500 }],
  }
  client.setQueryData(queryKeys.eventTransactions(eventId), [split])
  let field, opened
  const Picker = load('components/ReceiptPaymentPicker.js', {
    '@components/RelationSelect': (props) => { field = props; return null },
    '@helpers/documentWorkflow': load('helpers/documentWorkflow.js'),
    '@helpers/transactionAllocations.mjs': await import('../../helpers/transactionAllocations.mjs'),
    '@helpers/queryKeys': { queryKeys },
    '@helpers/useTransactionsQuery': {
      useEventTransactionsQuery: (id) => useQuery({ queryKey: queryKeys.eventTransactions(id), queryFn: skipToken }),
    },
  }).default
  const root = createRoot(document.createElement('div'))
  t.after(async () => {
    await React.act(async () => root.unmount())
    client.clear()
  })
  function Form({ onOpenPayment }) {
    const [value, onChange] = React.useState(split._id)
    return React.createElement(Picker, { eventId, value, onChange, onOpenPayment })
  }
  const render = (onOpenPayment) => React.act(async () => root.render(
    React.createElement(QueryClientProvider, { client }, React.createElement(Form, { onOpenPayment }))
  ))
  await render()
  assert.equal(field.onEdit, undefined)
  assert.equal(field.onCreate, undefined)
  await render((id, save, payment) => { opened = { id, save, payment } })
  assert.match(field.items[1].name, /^300 ₽/)
  field.onEdit()
  assert.equal(opened.id, split._id)
  assert.deepEqual(opened.payment, split)
  field.onCreate()
  assert.equal(opened.id, null)
  assert.equal(field.value, split._id)
  const income = { _id: 'new', eventId, type: 'income', amount: 50, date: '2026-12-02' }
  await React.act(async () => opened.save(income))
  assert.equal(field.value, income._id)
  assert.match(field.items[1].name, /^50 ₽/)
  for (const patch of [{ type: 'expense' }, { paymentMethod: 'obligation' }, { eventId: 'other' }]) {
    field.onEdit()
    await React.act(async () => opened.save({ ...income, ...patch }))
    assert.equal(field.value, '')
    assert.deepEqual(field.items.map(item => item.value), ['', split._id])
    field.onCreate()
    await React.act(async () => opened.save(income))
  }
  await React.act(async () => field.onClear())
  assert.equal(field.value, '')
  assert.equal(field.items.length, 3)
})
