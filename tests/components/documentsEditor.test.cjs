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
