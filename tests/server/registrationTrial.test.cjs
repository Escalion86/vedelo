const assert = require('node:assert/strict')
const fs = require('node:fs')
const test = require('node:test')
const mongoose = require('mongoose')
const { NextResponse } = require('next/server')
const { loadBindings, transformSync } = require('next/dist/build/swc')

const load = (file, mocks) => {
  const { code } = transformSync(fs.readFileSync(file, 'utf8'), {
    filename: file,
    jsc: { parser: { syntax: 'ecmascript' } },
    module: { type: 'commonjs' },
  })
  const mockedModule = { exports: {} }
  const requireMock = (id) => {
    assert.ok(Object.hasOwn(mocks, id), `Missing mock for ${id}`)
    return mocks[id]
  }
  new Function('require', 'module', 'exports', code)(
    requireMock,
    mockedModule,
    mockedModule.exports
  )
  return mockedModule.exports
}

test('приветствие пробного тарифа использует актуальный бренд при чтении и сохранении', async () => {
  await loadBindings()
  const brand = await import('../../helpers/brand.mjs')
  const tariff = { _id: new mongoose.Types.ObjectId(), title: 'БИЗНЕС' }
  const template =
    'Спасибо за регистрацию в ArtistCRM! Тариф {tariff} (до {date}).'
  const updatedTemplate =
    'Спасибо за регистрацию в Ведело! Тариф {tariff} (до {date}).'
  let settings = {
    enabled: true,
    tariffId: tariff._id,
    durationDays: 30,
    welcomeMessage: template,
  }
  let user = { role: 'user' }
  let reads = 0
  let writes = 0
  const siteSettings = {
    findOne(filter) {
      assert.deepEqual(filter, { tenantId: null })
      reads++
      return {
        select: () => ({ lean: async () => ({ registrationTrial: settings }) }),
      }
    },
    async findOneAndUpdate(filter, update) {
      assert.deepEqual(filter, { tenantId: null })
      assert.equal(update.$set.tenantId, null)
      writes++
      settings = update.$set.registrationTrial
    },
  }
  const query = { lean: async () => tariff }
  const models = {
    '@models/SiteSettings': siteSettings,
    '@models/Tariffs': {
      findById(id) {
        assert.equal(String(id), String(tariff._id))
        return { ...query, select: () => query }
      },
    },
    '@helpers/brand.mjs': brand,
  }
  const trial = load('server/registrationTrial.js', {
    ...models,
    '@helpers/tariffFeatures': {
      getTariffFeatureKeys: () => ['allowDocuments'],
      getTariffFeatureLabels: () => ['Документы'],
    },
  })
  const route = load('app/api/site/registration-trial/route.js', {
    ...models,
    'next/server': { NextResponse },
    mongoose,
    '@server/dbConnect': async () => {},
    '@server/getTenantContext': async () => ({ user, tenantId: 'other-tenant' }),
    '@server/registrationTrial': trial,
  })
  const save = () =>
    route.POST(
      new Request('http://localhost', {
        method: 'POST',
        body: JSON.stringify({
          ...settings,
          welcomeMessage: template,
          tenantId: 'other-tenant',
        }),
      })
    )

  assert.equal((await route.GET()).status, 403)
  assert.equal((await save()).status, 403)
  assert.equal(reads, 0)
  assert.equal(writes, 0)

  user = { role: 'admin' }
  const result = await (await route.GET()).json()
  assert.equal(result.data.welcomeMessage, updatedTemplate)
  assert.equal(settings.welcomeMessage, template)

  const fields = await trial.buildRegistrationTrialUserFields(
    new Date('2026-12-06T00:00:00Z')
  )
  assert.equal(
    fields.registrationOffer.welcomeMessage,
    'Спасибо за регистрацию в Ведело! Тариф БИЗНЕС (до 05 января 2027 г.).'
  )
  assert.equal(
    fields.registrationOffer.endsAt.toISOString(),
    '2027-01-05T00:00:00.000Z'
  )

  assert.equal((await save()).status, 200)
  assert.equal(writes, 1)
  assert.equal(settings.welcomeMessage, updatedTemplate)
})

test('замена бренда сохраняет ссылки, адреса и идентификаторы внутри приветствия', async () => {
  const { normalizeRegistrationWelcomeBrand } = await import(
    '../../helpers/brand.mjs'
  )
  const links =
    'https://artistcrm.ru, artistcrm://events, https://t.me/ArtistCRM, @artistcrm, ArtistCRM@example.com и X-ArtistCRM-Service-Worker'
  assert.equal(
    normalizeRegistrationWelcomeBrand(`«ArtistCRM» (artistcrm). ${links}`),
    `«Ведело» (Ведело). ${links}`
  )
  assert.equal(
    normalizeRegistrationWelcomeBrand('Добро пожаловать в Ведело!'),
    'Добро пожаловать в Ведело!'
  )
  assert.equal(normalizeRegistrationWelcomeBrand(), '')
})
