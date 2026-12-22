const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const http = require('node:http')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const mongoose = require('mongoose')
const { transformSync } = require('next/dist/build/swc')
const { createLoader } = require('./loadWithAliases.cjs')

const original = 'Акт_№30_от_18.12.2026_с_реквизитами.docx'
const damaged = (name) => Buffer.from(name, 'utf8').toString('latin1')
const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const bytes = Buffer.from('Синтетическое содержимое документа, не настоящий DOCX')
const now = '2026-12-18T12:00:00.000Z'
const fixture = (name) => ({
  id: 'legacy', type: 'other', title: 'Не менять заголовок', createdAt: now,
  file: {
    name, storageKey: 'vedelo/test/documents/legacy', url: 'https://files.example/Ð-name',
    path: '/Ð-path', size: 100, contentType: mime, checksum: 'unchanged',
  },
})

const renderCaption = (loader, documents) => {
  const React = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const filename = path.resolve('components/DocumentsEditor.js')
  const { code } = transformSync(fs.readFileSync(filename, 'utf8'), {
    filename,
    jsc: { parser: { syntax: 'ecmascript', jsx: true }, transform: { react: { runtime: 'automatic' } } },
    module: { type: 'commonjs' },
  })
  const mocks = {
    jotai: { useAtomValue: () => ({}) },
    '@tanstack/react-query': { useQueryClient: () => ({}) },
    '@state/atoms': { modalsFuncAtom: {} },
    '@helpers/documentWorkflow': loader.load('helpers/documentWorkflow.js'),
    '@helpers/documentTypes': loader.load('helpers/documentTypes.js'),
    '@helpers/eventDocuments': loader.load('helpers/eventDocuments.js'),
    '@helpers/apiClient': { apiJson: () => assert.fail('При рендере сеть не нужна') },
    '@fortawesome/free-regular-svg-icons': { faTrashAlt: {} },
    '@fortawesome/free-solid-svg-icons/faPencilAlt': { faPencilAlt: {} },
  }
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', code)((id) => {
    if (Object.hasOwn(mocks, id)) return mocks[id]
    if (id.startsWith('@components/')) return () => null
    return require(id)
  }, mod, mod.exports)
  return renderToStaticMarkup(React.createElement(mod.exports.default, {
    documents, readOnly: true, showHeading: false,
  }))
}

test('старые имена восстанавливаются без изменения других полей и повторного декодирования', async () => {
  const loader = await createLoader()
  const { normalizeEntityDocument, mergeLegacyEventDocuments } = loader.load('helpers/entityDocuments.js')
  const source = fixture(damaged(original))
  const normalized = normalizeEntityDocument(source, { trustStorageKey: true })
  assert.equal(normalized.file.name, original)
  assert.deepEqual(normalized, { ...source, url: '', customTypeName: '',
    ...loader.load('helpers/documentWorkflow.js').normalizeDocumentMetadata(source),
    file: { ...source.file, name: original } })
  assert.equal(source.file.name, damaged(original), 'Входные данные не мутируют')
  assert.deepEqual(normalizeEntityDocument(normalized, { trustStorageKey: true }), normalized)
  const legacy = mergeLegacyEventDocuments({ documentFiles: [{ name: damaged(original), url: 'https://files.example/legacy' }] }, { now })[0]
  assert.equal(legacy.file.name, original)
  assert.equal(legacy.title, damaged(original), 'Заголовок не исправляем')
})

test('правильная кириллица, иностранные и невосстановимые имена остаются прежними', async () => {
  const loader = await createLoader({
    '@server/getUserTariffAccess': () => assert.fail('Тариф в чистой проверке не нужен'),
    '@server/entityDocumentAudio': {},
    '@server/escalionCloud': {},
    '@server/documentPaymentLinks': {},
  })
  const { normalizeDocumentFile } = loader.load('helpers/entityDocuments.js')
  const { sanitizeEntityFileName } = loader.load('server/entityDocumentFiles.js')
  const names = [original, 'Акт №30.pdf', 'François_Müller_Øresund_Ðorđe_Łukasz.docx',
    'São_Paulo_İstanbul_中文_日本語.pdf', 'Ã©.txt', 'Ð.txt', 'Ñанду.pdf',
    'Потерянное_�.docx', 'Ð\u0090_ÿ.docx', `Смешанное_${damaged('Акт')}.docx`,
    'plain.txt', '№30.docx']
  for (const name of names) {
    assert.equal(normalizeDocumentFile({ name, url: 'https://files.example/file' }).name, name, name)
    assert.equal(sanitizeEntityFileName(name), name, name)
  }
  assert.equal(sanitizeEntityFileName(damaged(original)), original)
  assert.equal(sanitizeEntityFileName('../Акт/№30\u0000.docx'), '_Акт_№30_.docx')
})

test('настоящий компонент показывает восстановленную подпись «Другое · имя»', async () => {
  const loader = await createLoader()
  const html = renderCaption(loader, [{ ...fixture(damaged(original)), file: { name: damaged(original), url: 'https://files.example/doc' } }])
  if (process.env.PERIOD_QA_DIR) fs.writeFileSync(path.join(process.env.PERIOD_QA_DIR, 'caption.html'), html)
  assert.ok(html.includes(`Другое · ${original}`), html)
  assert.ok(html.includes('Не менять заголовок'))
  assert.ok(!html.includes(damaged(original)))
})

test('реальный multipart-обработчик: запись, повторное чтение и скачивание с локальным хранилищем', { timeout: 90000 }, async (t) => {
  assert.ok(process.env.MONGOD_BINARY, 'Укажите путь к тестовому mongod в MONGOD_BINARY')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vedelo-document-names-'))
  const probe = net.createServer()
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  const mongo = spawn(process.env.MONGOD_BINARY, ['--dbpath', dir, '--bind_ip', '127.0.0.1', '--port', String(port), '--quiet'], { stdio: 'ignore' })
  const exited = once(mongo, 'exit')
  const tenantId = String(new mongoose.Types.ObjectId())
  const foreignTenant = String(new mongoose.Types.ObjectId())
  const userId = String(new mongoose.Types.ObjectId())
  const stored = new Map()
  const accesses = []
  const downloads = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const content = stored.get(url.searchParams.get('key'))
    if (!content) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, {
      'content-type': mime,
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(url.searchParams.get('name'))}`,
    })
    res.end(content)
  })
  await new Promise((resolve) => downloads.listen(0, '127.0.0.1', resolve))
  const downloadOrigin = `http://127.0.0.1:${downloads.address().port}`
  let uploads = 0
  let cloudName = damaged(original)
  let allowDocuments = true
  try {
    await mongoose.connect(`mongodb://127.0.0.1:${port}/document_names`, { serverSelectionTimeoutMS: 30000 })
    const loader = await createLoader({
      '@server/getRequestContext': async (req) => ({ user: { _id: userId }, tenantId: req.headers.get('x-foreign') ? foreignTenant : tenantId }),
      '@server/getUserTariffAccess': async () => ({ allowDocuments }),
      '@server/dbConnect': async () => undefined,
      '@server/escalionCloud': {
        uploadPrivateFileToEscalionCloud: async ({ file, storageKey }) => {
          uploads++
          // Реальная повторная сериализация multipart, как в облачном адаптере.
          const form = new FormData()
          form.set('file', file, file.name)
          const parsed = await new Request('https://storage.example/upload', { method: 'POST', body: form }).formData()
          const uploaded = parsed.get('file')
          stored.set(storageKey, Buffer.from(await uploaded.arrayBuffer()))
          return { name: cloudName, storageKey, size: uploaded.size, contentType: uploaded.type }
        },
        createPrivateFileAccessUrl: async (scope) => {
          accesses.push(scope)
          const query = new URLSearchParams({ key: scope.storageKey, name: scope.downloadName })
          return { url: `${downloadOrigin}/download?${query}`, expiresAt: now }
        },
        deletePrivateFileFromEscalionCloud: () => assert.fail('Удаление вне сценария'),
      },
    })
    const Events = loader.load('models/Events.js').default
    const Clients = loader.load('models/Clients.js').default
    const handlers = loader.load('server/entityDocumentRouteHandlers.js')
    const { normalizeEntityDocuments } = loader.load('helpers/entityDocuments.js')
    const request = (data, foreign = false) => new Request('https://cabinet.example/files', {
      method: 'POST', headers: foreign ? { 'x-foreign': '1' } : {},
      body: data instanceof FormData ? data : JSON.stringify(data),
    })
    const form = (uploadId, name = original) => {
      const data = new FormData()
      data.set('uploadId', uploadId)
      data.set('title', 'Название владельца')
      data.set('file', new File([bytes], name, { type: mime }))
      return data
    }
    for (const [entityType, Model] of [['events', Events], ['clients', Clients]]) {
      await t.test(entityType, async () => {
        const owner = await Model.create({ tenantId, status: 'draft', firstName: 'Синтетический клиент', eventType: 'Синтетический заказ' })
        const params = Promise.resolve({ id: String(owner._id) })
        for (const [index, inputName, returnedName] of [[0, original, damaged(original)], [1, damaged(original), 'cloud-renamed.docx']]) {
          cloudName = returnedName
          const uploadId = `document-${index}`
          const response = await handlers.handleEntityDocumentUpload(request(form(uploadId, inputName)), params, entityType)
          assert.equal(response.status, 200)
          const payload = await response.json()
          const readback = await Model.findOne({ _id: owner._id, tenantId }).lean()
          const saved = readback.documents.find((document) => document.id === uploadId)
          assert.equal(saved.file.name, original)
          assert.equal(saved.title, 'Название владельца')
          assert.equal(payload.data.document.file.name, original)
          assert.equal(normalizeEntityDocuments([saved], { trustStorageKey: true })[0].file.name, original)
          const beforeReplay = uploads
          const replay = await handlers.handleEntityDocumentUpload(request(form(uploadId, inputName)), params, entityType)
          assert.equal(replay.status, 200)
          assert.equal(uploads, beforeReplay)
          assert.equal((await replay.json()).data.document.file.name, original)
          const access = await handlers.handleEntityDocumentAccess(request({ documentId: uploadId }), params, entityType)
          assert.equal(access.status, 200)
          const download = accesses.at(-1)
          assert.equal(download.downloadName, original)
          assert.equal(download.disposition, 'attachment')
          assert.equal(download.storageKey, saved.file.storageKey)
          const downloadResponse = await fetch((await access.json()).data.url)
          assert.equal(downloadResponse.status, 200)
          assert.equal(downloadResponse.headers.get('content-disposition'), `attachment; filename*=UTF-8''${encodeURIComponent(original)}`)
          assert.deepEqual(Buffer.from(await downloadResponse.arrayBuffer()), bytes, 'Байты скачиваемого файла не меняются')
        }
        const old = fixture(damaged(original))
        await Model.updateOne({ _id: owner._id, tenantId }, { $push: { documents: old } })
        const oldAccess = await handlers.handleEntityDocumentAccess(request({ documentId: old.id }), params, entityType)
        assert.equal(oldAccess.status, 200)
        assert.equal(accesses.at(-1).downloadName, original)
        assert.equal(accesses.at(-1).storageKey, old.file.storageKey)
        const reread = await Model.findOne({ _id: owner._id, tenantId }).lean()
        assert.equal(reread.documents.find((document) => document.id === old.id).file.name, damaged(original), 'Миграции и перезаписи старых данных нет')
        const beforeDenied = uploads
        assert.equal((await handlers.handleEntityDocumentUpload(request(form('foreign'), true), params, entityType)).status, 404)
        allowDocuments = false
        assert.equal((await handlers.handleEntityDocumentUpload(request(form('tariff')), params, entityType)).status, 403)
        allowDocuments = true
        assert.equal(uploads, beforeDenied)
      })
    }
    if (process.env.PERIOD_QA_DIR) fs.writeFileSync(path.join(process.env.PERIOD_QA_DIR, 'handler-results.json'), JSON.stringify({ uploads, accesses, original }, null, 2))
  } finally {
    await new Promise((resolve) => downloads.close(resolve))
    await mongoose.disconnect()
    mongo.kill()
    await exited.catch(() => undefined)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})