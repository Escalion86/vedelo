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
global.navigator = dom.window.navigator
global.IS_REACT_ACT_ENVIRONMENT = true

const { createRoot } = require('react-dom/client')
const openedModals = []
const requests = []
const cacheCalls = []
const snack = { success() {}, info() {}, error() {} }
const queryClient = { getQueryData: () => [], invalidateQueries: async () => {} }

const Box = ({ children }) => React.createElement('div', null, children)
const Button = ({ children, label, title, disabled, onClick, ...rest }) =>
  React.createElement(
    'button',
    { type: 'button', title, disabled, onClick, ...rest },
    label || children
  )

let data = []
let current = null
const mocks = {
  jotai: {
    useAtomValue: () => ({ add: (config) => openedModals.push(config) }),
  },
  '@state/atoms': { modalsFuncAtom: 'modals' },
  'next/dynamic': () => () => null,
  '@components/Notice': Box,
  '@components/ProposalStatusChip': () => null,
  '@components/SurfaceCard': Box,
  '@components/AppButton': Button,
  '@components/IconActionButton': Button,
  '@fortawesome/free-solid-svg-icons/faPencilAlt': { faPencilAlt: {} },
  '@helpers/proposalStatus.mjs': require('../../helpers/proposalStatus.mjs'),
  '@helpers/useSnackbar': () => snack,
  '@tanstack/react-query': { useQueryClient: () => queryClient },
  '@layouts/modals/modalsFunc/proposalExpiryDateFunc': (props) =>
    openedModals.push({ expiryModal: props }),
  '@helpers/formatMoney': { formatMoney: (value) => String(value) },
  '@helpers/useEventProposalsQuery': {
    useEventProposalsQuery: () => ({ data }),
    cacheEventProposal: async (client, eventId, proposal) => {
      cacheCalls.push({ eventId, proposal })
    },
  },
  '@helpers/apiClient': {
    apiJson: async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : null
      requests.push({ url: String(url), method: options.method || 'GET', body })
      if (options.method === 'PATCH' && body?.action === 'revoke')
        return { data: { ...current, status: 'revoked' } }
      if (options.method === 'PATCH')
        return {
          data: {
            ...current,
            contentRevision: (current.contentRevision || 0) + 1,
            validUntil: body.validUntil,
            status: 'published',
          },
        }
      return { data: current }
    },
  },
}

const load = (file) => {
  const filename = path.resolve(file)
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename,
    jsc: {
      parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } },
    },
    module: { type: 'commonjs' },
  })
  const mod = { exports: {} }
  const resolve = (id) => (id in mocks ? mocks[id] : require(id))
  new Function('require', 'module', 'exports', code)(resolve, mod, mod.exports)
  return mod.exports
}

const mount = async (t, Component, props) => {
  const element = document.createElement('div')
  document.body.append(element)
  const root = createRoot(element)
  await React.act(async () => {
    root.render(React.createElement(Component, props))
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  t.after(async () => {
    await React.act(async () => root.unmount())
    element.remove()
  })
  return element
}

test.before(async () => {
  await loadBindings()
})

test.after(() => dom.window.close())

test('event view can edit proposal term and revoke available proposals', async (t) => {
  openedModals.length = 0
  requests.length = 0
  cacheCalls.length = 0
  current = {
    _id: 'published',
    eventId: 'event-1',
    title: 'Опубликованное КП',
    status: 'published',
    version: 2,
    validUntil: '2030-01-05T12:00:00.000Z',
    contentRevision: 3,
    packages: [],
  }
  data = [
    current,
    {
      _id: 'accepted',
      title: 'Принятое КП',
      status: 'expired',
      selectedPackageId: 'main',
      packages: [{ id: 'main', title: 'Основной', total: 1000 }],
    },
  ]
  const View = load('components/EventPublishedProposals.js').default
  const element = await mount(t, View, { eventId: 'event-1' })
  const list = element.querySelector('section > div')
  const cards = [...list.children]
  assert.equal(cards.length, 2)
  const button = (card, text) =>
    [...card.querySelectorAll('button')].find((item) => item.textContent === text)

  const changePublished = button(cards[0], 'Изменить срок')
  const revokePublished = button(cards[0], 'Отозвать')
  const revokeAccepted = button(cards[1], 'Отозвать')
  assert.ok(changePublished)
  assert.ok(revokePublished)
  assert.equal(revokePublished.disabled, false)
  assert.equal(revokeAccepted.disabled, true)
  assert.equal(revokeAccepted.title, 'Принятое клиентом предложение нельзя отозвать')
  assert.ok(button(cards[1], 'Изменить срок'))

  await React.act(async () => changePublished.click())
  const modal = openedModals.at(-1).expiryModal
  assert.equal(modal.mode, 'edit')
  assert.equal(modal.title, 'Опубликованное КП')
  assert.equal(modal.currentValidUntil, current.validUntil)
  await React.act(async () => {
    await modal.onConfirm('2031-12-31')
    modal.onClose()
  })
  assert.deepEqual(
    requests.slice(0, 2),
    [
      { url: '/api/proposals/published', method: 'GET', body: null },
      {
        url: '/api/proposals/published',
        method: 'PATCH',
        body: { contentRevision: 3, validUntil: '2031-12-31' },
      },
    ]
  )
  assert.equal(cacheCalls.at(-1).proposal.validUntil, '2031-12-31')

  requests.length = 0
  await React.act(async () => revokePublished.click())
  assert.deepEqual(requests, [
    {
      url: '/api/proposals/published',
      method: 'PATCH',
      body: { action: 'revoke' },
    },
  ])
  assert.equal(cacheCalls.at(-1).proposal.status, 'revoked')
})
