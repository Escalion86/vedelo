const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')

// Только временная Mongo и облако в памяти. Никаких внешних подключений.
test('Замена файла через веб-маршруты: атомарность, доступ, повторы и сохранность', { timeout: 90000 }, async (t) => {
  assert.ok(process.env.MONGOD_BINARY, 'Нужна изолированная Mongo')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vedelo-replacement-'))
  const probe = net.createServer()
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve))
  const port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  const mongo = spawn(process.env.MONGOD_BINARY, ['--dbpath', dir, '--bind_ip', '127.0.0.1', '--port', String(port), '--quiet'], { stdio: 'ignore' })
  const exited = once(mongo, 'exit')
  const id = () => String(new mongoose.Types.ObjectId())
  const tenantId = id(), foreignTenant = id(), userId = id()
  const cloud = new Map(), uploads = []
  let allowDocuments = true, failUpload = false, beforeUpload
  const loader = await createLoader({
    '@server/dbConnect': async () => {},
    '@server/getRequestContext': async req => ({ user: req.headers.has('x-actor') ? { _id: userId } : null, tenantId: req.headers.get('x-actor') === 'foreign' ? foreignTenant : tenantId }),
    '@server/getUserTariffAccess': async () => ({ allowDocuments }),
    '@server/escalionCloud': {
      uploadPrivateFileToEscalionCloud: async ({ file, storageKey, uploadId }) => {
        if (beforeUpload) await beforeUpload()
        if (failUpload) throw new Error('Синтетический отказ облака')
        assert.ok(!cloud.has(storageKey), 'Каждая попытка получает свежий ключ')
        uploads.push({ storageKey, uploadId, name: file.name })
        cloud.set(storageKey, Buffer.from(await file.arrayBuffer()))
        return { storageKey, name: file.name, size: file.size, contentType: file.type }
      },
      deletePrivateFileFromEscalionCloud: async () => assert.fail('Замена не должна удалять старые или разделяемые файлы'),
      createPrivateFileAccessUrl: async ({ storageKey }) => {
        assert.ok(cloud.has(storageKey), 'Файл доступен после записи и при ошибке')
        return { url: `https://synthetic.invalid/${storageKey}` }
      },
    },
  })
  try {
    await mongoose.connect(`mongodb://127.0.0.1:${port}/replacement`, { serverSelectionTimeoutMS: 30000 })
    const Events = loader.load('models/Events.js').default
    const Clients = loader.load('models/Clients.js').default
    const routes = Object.fromEntries(['events', 'clients'].map(type => [type, loader.load(`app/api/${type}/[id]/files/route.js`)]))
    assert.equal(typeof routes.events.PATCH, 'function', 'У веб-файлов нужен отдельный PATCH, не DELETE/POST')
    assert.equal(typeof routes.clients.PATCH, 'function')
    const call = async (type, record, form, actor = 'owner') => {
      const response = await routes[type].PATCH(new Request('http://localhost/files', { method: 'PATCH', headers: actor ? { 'x-actor': actor } : {}, body: form }), { params: Promise.resolve({ id: String(record._id) }) })
      return { status: response.status, ...(await response.json()) }
    }
    const make = async (type = 'events', overrides = {}) => {
      const entityId = id()
      const key = `artistcrm/${tenantId}/${type}/${entityId}/documents/legacy`
      cloud.set(key, Buffer.from('Старое содержимое'))
      return (type === 'events' ? Events : Clients).create({ _id: entityId, tenantId, status: 'draft', documents: [{ id: 'stable', type: 'contract', title: 'Договор', number: '42', documentDate: '2026-12-01', templateId: 'original', createdAt: new Date('2026-01-02'), file: { name: 'Старый.pdf', storageKey: key, size: 12, contentType: 'application/pdf' }, ...overrides }] })
    }
    const form = (doc, text = 'Новое содержимое', changes = {}) => {
      const data = new FormData()
      data.set('documentId', doc.id)
      data.set('expectedFile', JSON.stringify(doc.file))
      data.set('file', new File([text], 'Новый.pdf', { type: 'application/pdf' }))
      for (const [field, value] of Object.entries(changes)) data.set(field, value)
      return data
    }
    const read = async (type, record) => (type === 'events' ? Events : Clients).findOne({ _id: record._id, tenantId }).lean()
    const access = async (type, record) => {
      const route = loader.load(`app/api/${type}/[id]/files/access-url/route.js`)
      const response = await route.POST(new Request('http://localhost/access', { method: 'POST', headers: { 'x-actor': 'owner' }, body: JSON.stringify({ documentId: 'stable' }) }), { params: Promise.resolve({ id: String(record._id) }) })
      assert.equal(response.status, 200)
    }
    await t.test('Один документ, прежние ID, дата, номер и шаблон; повтор без дублей', async () => {
      for (const type of ['events', 'clients']) {
        const record = await make(type), old = record.toObject().documents[0]
        const result = await call(type, record, form(old, undefined, { title: 'Исправленный договор', storageKey: 'foreign/key', tenantId: foreignTenant }))
        assert.equal(result.status, 200, JSON.stringify(result))
        const stored = await read(type, record), doc = stored.documents[0]
        assert.equal(stored.documents.length, 1)
        assert.equal(doc.id, old.id)
        for (const field of ['number', 'documentDate', 'templateId']) assert.equal(doc[field], old[field])
        assert.equal(doc.createdAt.toISOString(), old.createdAt.toISOString())
        assert.equal(doc.title, 'Исправленный договор')
        assert.equal(doc.file.name, 'Новый.pdf')
        assert.match(doc.file.storageKey, new RegExp(`^vedelo/${tenantId}/${type}/${record._id}/documents/`))
        assert.notEqual(doc.file.storageKey, old.file.storageKey)
        assert.ok(cloud.has(old.file.storageKey))
        const count = uploads.length
        const repeat = await call(type, record, form(old, undefined, { title: 'Исправленный договор' }))
        assert.equal(repeat.status, 200, JSON.stringify(repeat))
        assert.equal(repeat.data.document.file.storageKey, doc.file.storageKey)
        assert.equal(uploads.length, count, 'Потерянный ответ не запускает повторную загрузку')
        await access(type, record)
      }
    })
    await t.test('Отказы до облака: сессия, тариф, чужой tenant, размер, формат, платёж, ссылка', async () => {
      const record = await make(), doc = record.toObject().documents[0], count = uploads.length
      assert.equal((await call('events', record, form(doc), null)).status, 401)
      assert.equal((await call('events', record, form(doc), 'foreign')).status, 404)
      allowDocuments = false
      assert.equal((await call('events', record, form(doc))).status, 403)
      allowDocuments = true
      for (const [file, status] of [[new File([], 'empty.pdf'), 400], [new File([Buffer.alloc(5 * 1024 * 1024 + 1)], 'big.pdf'), 413], [new File(['x'], 'bad.exe'), 415], [new File(['x'], 'bad.wav', { type: 'audio/wav' }), 415]]) {
        const data = form(doc); data.set('file', file)
        assert.equal((await call('events', record, data)).status, status)
      }
      const multiple = form(doc); multiple.append('files', new File(['x'], 'extra.txt'))
      assert.equal((await call('events', record, multiple)).status, 400)
      assert.equal((await call('events', record, form(doc, undefined, { type: 'receipt', transactionId: id() }))).status, 400)
      const link = await make('events', { file: null, url: 'https://synthetic.invalid/link' })
      assert.equal((await call('events', link, form(link.toObject().documents[0]))).status, 400)
      assert.equal(uploads.length, count)
      await access('events', record)
    })
    await t.test('Связь чека проверяется и сохраняется', async () => {
      const record = await make()
      const transactionId = id()
      await mongoose.connection.db.collection('transactions').insertOne({ _id: new mongoose.Types.ObjectId(transactionId), tenantId: new mongoose.Types.ObjectId(tenantId), eventId: record._id, type: 'income', amount: 100 })
      const result = await call('events', record, form(record.toObject().documents[0], undefined, { type: 'receipt', transactionId }))
      assert.equal(result.status, 200, JSON.stringify(result))
      assert.equal(result.data.document.transactionId, transactionId)
      const doc = (await read('events', record)).documents[0]
      assert.equal((await call('events', record, form(doc, 'Ещё один файл'))).data.document.transactionId, transactionId)
    })
    await t.test('Ошибка облака или БД оставляет старый документ читаемым', async () => {
      const record = await make(), old = record.toObject().documents[0]
      failUpload = true
      assert.equal((await call('events', record, form(old))).status, 502)
      failUpload = false
      const original = Events.findOneAndUpdate
      Events.findOneAndUpdate = () => ({ lean: async () => { throw new Error('Синтетический отказ БД') } })
      try { assert.equal((await call('events', record, form(old))).status, 500) } finally { Events.findOneAndUpdate = original }
      assert.equal((await read('events', record)).documents[0].file.storageKey, old.file.storageKey)
      await access('events', record)
    })
    await t.test('Потеря ответа БД после фиксации распознаётся чтением', async () => {
      const record = await make(), old = record.toObject().documents[0]
      const original = Events.findOneAndUpdate
      Events.findOneAndUpdate = function (...args) { return { lean: async () => { await original.apply(this, args).lean(); throw new Error('Потерян ответ БД') } } }
      try { assert.equal((await call('events', record, form(old))).status, 200) } finally { Events.findOneAndUpdate = original }
      assert.equal((await read('events', record)).documents.length, 1)
    })
    await t.test('Разные параллельные замены: один победитель и явный конфликт', async () => {
      const record = await make(), old = record.toObject().documents[0]
      let arrive = 0, release
      const gate = new Promise(resolve => { release = resolve })
      beforeUpload = async () => { if (++arrive === 2) release(); await gate }
      let results
      try { results = await Promise.all(['А', 'Б'].map(text => call('events', record, form(old, text)))) } finally { beforeUpload = null }
      assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
      assert.equal((await read('events', record)).documents.length, 1)
      const stale = await call('events', record, form(old, 'Устаревшая замена'))
      assert.equal(stale.status, 409)
      assert.ok(cloud.has(old.file.storageKey))
    })
    await t.test('Параллельные одинаковые повторы возвращают один сохранённый файл', async () => {
      const record = await make(), old = record.toObject().documents[0]
      const results = await Promise.all(Array.from({ length: 3 }, () => call('events', record, form(old))))
      assert.ok(results.every(r => r.status === 200), JSON.stringify(results))
      assert.equal(new Set(results.map(r => r.data.document.file.storageKey)).size, 1)
      assert.equal((await read('events', record)).documents.length, 1)
    })
    await t.test('Метаданные, изменившиеся во время загрузки, не затираются', async () => {
      const record = await make(), old = record.toObject().documents[0]
      beforeUpload = async () => Events.updateOne({ _id: record._id, tenantId }, { $set: { 'documents.0.number': 'Параллельная правка' } })
      try { assert.equal((await call('events', record, form(old))).status, 409) } finally { beforeUpload = null }
      assert.equal((await read('events', record)).documents[0].number, 'Параллельная правка')
      await access('events', record)
    })
    await t.test('Аудио остаётся в GridFS, старое и разделяемое не удаляется', async () => {
      const record = await make(), doc = record.toObject().documents[0]
      const wav = Buffer.from('524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000', 'hex')
      const data = form(doc); data.set('file', new File([wav], 'Звонок.wav', { type: 'audio/wav' }))
      const result = await call('events', record, data)
      assert.equal(result.status, 200, JSON.stringify(result))
      assert.match(result.data.document.file.storageKey, /^vedelo\/audio\//)
      assert.equal((await call('events', record, data)).status, 200)
      const audioDoc = (await read('events', record)).documents[0]
      const audioKey = audioDoc.file.storageKey
      assert.equal((await call('events', record, form(audioDoc, 'После аудио'))).status, 200)
      assert.ok(await mongoose.connection.db.collection('entityDocumentAudio.files').findOne({ _id: new mongoose.Types.ObjectId(audioKey.split('/').at(-1)) }))
      assert.ok(cloud.has(doc.file.storageKey))
    })
  } finally {
    await mongoose.disconnect()
    mongo.kill()
    await exited.catch(() => {})
    fs.rmSync(dir, { recursive: true, force: true })
  }
})