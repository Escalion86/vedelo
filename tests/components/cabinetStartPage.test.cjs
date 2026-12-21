const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { loadBindings, transformSync } = require('next/dist/build/swc')

const user = { _id: 'start-user', tenantId: 'start-tenant' }
function load(file, mocks = {}) {
  const filename = resolve(file)
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename,
    jsc: { parser: { syntax: 'ecmascript', jsx: true } },
    module: { type: 'commonjs' },
  })
  const output = {}
  new Function('require', 'exports', code)(
    (id) => Object.hasOwn(mocks, id) ? mocks[id] : require(id), output
  )
  return output
}
async function run(actor = user, jar = {}, failCookies = false) {
  let reads = 0
  const page = load('app/cabinet/page.js', {
    '../api/auth/[...nextauth]/_options': {},
    '@helpers/cabinetStartPage.mjs': load('helpers/cabinetStartPage.mjs'),
    'next-auth': { getServerSession: async () => actor === null ? null : { user: actor } },
    'next/headers': { cookies: async () => {
      reads++
      if (failCookies) throw new Error('Недоступно')
      return { get: (name) => jar[name] === undefined ? undefined : { value: jar[name] } }
    } },
    'next/navigation': { redirect: (url) => { throw { destination: url } } },
  })
  try { await page.default() } catch (error) {
    if (error.destination) return { destination: error.destination, reads }
    throw error
  }
  assert.fail('Сервер должен сразу перенаправить запрос')
}

test.before(() => loadBindings())

test('Новая сессия открывает Важное без зависимости от настроек команды', async () => {
  const page = load('app/cabinet/page.js', {
    '../api/auth/[...nextauth]/_options': {},
    '@helpers/cabinetStartPage.mjs': load('helpers/cabinetStartPage.mjs'),
    'next-auth': { getServerSession: async () => ({ user }) },
    'next/headers': { cookies: async () => ({ get: () => undefined }) },
    'next/navigation': { redirect: (url) => url },
  })
  assert.equal(await page.default(), '/cabinet/attention')
})

test('Все восемь предпочтений дают штатный серверный путь; календарь имеет короткий ключ', async () => {
  const helper = load('helpers/cabinetStartPage.mjs')
  const name = helper.getCabinetStartCookieName(user)
  const expected = [
    ['attention', '/cabinet/attention'],
    ['eventsUpcoming', '/cabinet/eventsUpcoming'],
    ['calendar', '/cabinet/eventsUpcoming?view=calendar'],
    ['tasks', '/cabinet/tasks'], ['clients', '/cabinet/clients'],
    ['transactions', '/cabinet/transactions'], ['statistics', '/cabinet/statistics'],
    ['history', '/cabinet/history'],
  ]
  assert.deepEqual(helper.cabinetStartOptions({ pluralCapitalized: 'Заказы' }).map(x => x.value), expected.map(x => x[0]))
  for (const [value, destination] of expected)
    assert.deepEqual(await run(user, { [name]: value }), { destination, reads: 1 })
})

test('Гость, повреждения, отсутствие идентификаторов и сбой cookies безопасны', async () => {
  const helper = load('helpers/cabinetStartPage.mjs')
  const name = helper.getCabinetStartCookieName(user)
  assert.deepEqual(await run(null), { destination: '/login', reads: 0 })
  for (const value of ['__proto__', 'constructor', 'calendar?view=evil', 'eventsUpcoming?view=calendar', '/cabinet/clients', 'https://example.test', '//example.test', 'dev', '%63lients', '', null])
    assert.equal((await run(user, { [name]: value })).destination, '/cabinet/attention')
  for (const actor of [undefined, {}, { tenantId: 'start-tenant' }, { _id: 'bad;key' }])
    assert.equal((await run(actor || {})).destination, '/cabinet/attention')
  assert.equal((await run(user, {}, true)).destination, '/cabinet/attention')
})

test('Предпочтения разделены по пользователю и организации, включая владельца без tenantId', async () => {
  const helper = load('helpers/cabinetStartPage.mjs')
  const name = helper.getCabinetStartCookieName(user)
  const jar = { [name]: 'clients' }
  for (const actor of [{ ...user, _id: 'another' }, { ...user, tenantId: 'another' }, { _id: user._id }]) {
    assert.notEqual(helper.getCabinetStartCookieName(actor), name)
    assert.equal((await run(actor, jar)).destination, '/cabinet/attention')
  }
  assert.equal(helper.getCabinetStartCookieName({ _id: 'owner' }), helper.getCabinetStartCookieName({ _id: 'owner', tenantId: 'owner' }))
  assert.notEqual(helper.getCabinetStartCookieName({ _id: 'a', tenantId: 'b-c' }), helper.getCabinetStartCookieName({ _id: 'c-a', tenantId: 'b' }))
})

test('Cookie ограничена кабинетом и текущим хостом, постоянна, Secure только на HTTPS', () => {
  const helper = load('helpers/cabinetStartPage.mjs')
  const name = helper.getCabinetStartCookieName(user)
  const plain = helper.cabinetStartCookie(name, 'calendar', false)
  assert.match(plain, /Path=\/cabinet/)
  assert.match(plain, /SameSite=Lax/)
  assert.match(plain, /Max-Age=31536000/)
  assert.doesNotMatch(plain, /Domain=|Secure/)
  assert.match(helper.cabinetStartCookie(name, 'calendar', true), /; Secure$/)
  assert.equal(helper.readCabinetStartCookie(`other=clients; ${name}=calendar`, name), 'calendar')
  assert.equal(helper.readCabinetStartCookie(`${name}=__proto__`, name), 'attention')
})
