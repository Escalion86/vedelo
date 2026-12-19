const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { loadBindings, transformSync } = require('next/dist/build/swc')

function load(file, mocks = {}) {
  const filename = resolve(file)
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename,
    jsc: { parser: { syntax: 'ecmascript', jsx: true }, transform: { react: { runtime: 'automatic' } } },
    module: { type: 'commonjs' },
  })
  const output = {}
  new Function('require', 'exports', code)(
    (id) => Object.hasOwn(mocks, id) ? mocks[id] : require(id),
    output
  )
  return output
}

let menu
test.before(async () => {
  await loadBindings()
  menu = load('helpers/constants.js', { './clientTypes.mjs': {} })
})

const run = async (page, role, currentRole = role) => {
  const calls = []
  const user = { _id: 'test-owner', role, tenantId: 'test-owner' }
  const route = load('app/cabinet/[page]/page.js', {
    './cabinet': () => null,
    '../../api/auth/[...nextauth]/_options': {},
    '@helpers/constants': menu,
    'next-auth': { getServerSession: async () => role ? { user } : null },
    '@server/getTenantContext': async () => currentRole
      ? { user: { ...user, role: currentRole }, tenantId: user.tenantId }
      : { user: null, tenantId: null },
    '@server/fetchProps': async (actor, name) => {
      calls.push([actor.role, name])
      return { loggedUser: actor }
    },
    'next/navigation': { redirect: (url) => url },
  })
  const result = await route.default({ params: Promise.resolve({ page }) })
  return { destination: typeof result === 'string' ? result : result.props.page, calls }
}

test('Прямые ссылки проверяют роли из меню до загрузки данных кабинета', async () => {
  const restricted = menu.pages.filter(item => item.accessRoles)
  assert.ok(restricted.some(item => item.href === 'users'))
  assert.ok(restricted.some(item => item.href === 'dev'))
  for (const { href, accessRoles } of restricted) {
    for (const role of ['user', 'admin', 'dev']) {
      const expected = accessRoles.includes(role)
        ? { destination: href, calls: [[role, href]] }
        : { destination: '/cabinet/attention', calls: [] }
      assert.deepEqual(await run(href, role), expected, href + ' ' + role)
    }
  }
})

test('Устаревшая роль, удалённая учётная запись и анонимный переход', async () => {
  const denied = { destination: '/cabinet/attention', calls: [] }
  assert.deepEqual(await run('users', 'admin', 'user'), denied)
  assert.deepEqual(await run('dev', 'dev', 'admin'), denied)
  assert.deepEqual(await run('dev', 'dev', null), denied)
  assert.deepEqual(await run('users', null), { destination: '/login', calls: [] })
  assert.deepEqual(await run('clients', 'user'), { destination: 'clients', calls: [['user', 'clients']] })
  assert.deepEqual(await run('requests', 'user'), { destination: '/cabinet/eventsUpcoming', calls: [] })
})
