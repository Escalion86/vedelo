const assert = require('node:assert/strict')

module.exports = async (t, {
  api, av, ac, am, oid, owner, other, clientId, custom, receipts, request, params,
  direct, cfg, setTenant, setDenied, panel, pushPayload,
  rc, rm, setRadistAccess, externalCalls,
}) => {
  async function fixture(chatId, count = 1, { text = 'Тестовое сообщение покупателя', ...props } = {}) {
    const thread = await ac.create({
      tenantId: owner, clientId, eventId: oid(), avitoAccountId: '123',
      avitoItemId: `item-${chatId}`, avitoChatId: chatId, unreadCount: count,
      readStateReady: true, ...props,
    })
    const incoming = (n) => am.create({
      tenantId: owner, conversationId: thread._id, direction: 'incoming',
      avitoChatId: chatId, avitoMessageId: String(n), unread: true,
      text, sentAt: thread.lastMessageAt || new Date(),
    })
    const messages = await Promise.all(Array.from({ length: count }, (_, n) => incoming(n)))
    const ids = messages.map((m) => String(m._id))
    const scope = { tenantId: owner, _id: thread._id }
    return {
      thread, ids, incoming, text,
      clientRead: (messageIds = ids, eventId = thread.eventId, client = clientId) =>
        api.PATCH(request({ provider: 'avito', conversationId: String(thread._id), messageIds },
          `?eventId=${eventId}`), params(client)),
      directRead: (body = { markRead: true, messageIds: ids }, eventId = thread.eventId) =>
        direct.PATCH(request(body, `?eventId=${eventId}`), params(String(thread._id))),
      current: () => ac.findOne(scope).lean(),
      unread: () => am.countDocuments({ tenantId: owner, conversationId: thread._id, unread: true }),
      change: (fields) => ac.updateOne(scope, { $set: fields }),
      releaseCooldown: () => ac.collection.updateOne({ ...scope, tenantId: thread.tenantId },
        { $set: { 'avitoReadReceipt.retryAt': new Date(0) } }),
    }
  }
  const data = async (response) => {
    const res = await response
    assert.equal(res.status, 200)
    const result = await res.json()
    assert.equal(result.success, true)
    return result.data
  }

  await t.test('Квитанции Авито: оба PATCH, только видимые входящие и без дублей', async () => {
    const chat = await fixture('view / exact', 2)
    const sibling = await fixture('another-listing')
    const start = receipts.calls.length
    await api.GET(request(null, '?summary=1'), params(clientId))
    await av.GET(request(), params(String(chat.thread._id)))
    await api.PATCH(request({}), params(clientId))
    assert.equal(receipts.calls.length, start)
    assert.equal((await chat.current()).unreadCount, 2)
    assert.equal((await data(chat.clientRead([sibling.ids[0]]))).unreadCount, 2)
    assert.equal((await data(chat.clientRead([chat.ids[0]]))).unreadCount, 1)
    assert.equal(receipts.calls.length, start)
    const results = await Promise.all([
      data(chat.directRead({ markRead: true, messageIds: [chat.ids[1]] })),
      data(chat.clientRead([chat.ids[1]])),
    ])
    assert.ok(results.some((value) => value.externalRead === 'confirmed'))
    assert.equal(receipts.calls.length, start + 1)
    const { path, options } = receipts.calls.at(-1)
    assert.equal(path, '/messenger/v1/accounts/123/chats/view%20%2F%20exact/read')
    assert.equal(options.method, 'POST')
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer test')
    assert.equal(options.body, undefined)
    assert.equal((await chat.current()).unreadCount, 0)
    await chat.clientRead()
    assert.equal(receipts.calls.length, start + 1)
    assert.equal((await sibling.current()).unreadCount, 1)
    await sibling.directRead({ markRead: true })
    assert.equal((await sibling.current()).unreadCount, 0)
    assert.equal(receipts.calls.length, start + 1)
    const another = await fixture('via-client')
    assert.equal((await data(another.clientRead())).externalRead, 'confirmed')
    assert.equal(receipts.calls.length, start + 2)
  })

  await t.test('Квитанции Авито: сбой, ограничение повторов и восстановление', async () => {
    const chat = await fixture('try-again')
    const start = receipts.calls.length
    try {
      receipts.onToken = () => { throw new Error('test token failure') }
      assert.equal((await data(chat.clientRead())).externalRead, 'pending')
      assert.equal(receipts.calls.length, start)
      await chat.releaseCooldown()
      receipts.onToken = null
      for (const fail of [
        () => Response.json({ ok: false }),
        () => Response.json({ ok: true }, { status: 503 }),
        () => new Response('bad response'),
        () => { throw new Error('test network') },
      ]) {
        receipts.onRead = fail
        const result = await data(chat.clientRead())
        assert.equal(result.externalRead, 'pending')
        assert.ok(result.retryAfterMs > 0)
        assert.equal(result.unreadCount, 0)
        const n = receipts.calls.length
        const tokens = receipts.tokens
        assert.equal((await data(chat.directRead())).externalRead, 'pending')
        assert.equal(receipts.calls.length, n)
        assert.equal(receipts.tokens, tokens)
        await chat.releaseCooldown()
      }
      receipts.onRead = null
      const unknown = await data(chat.directRead({ markRead: true, messageIds: [String(oid())] }))
      assert.notEqual(unknown.externalRead, 'confirmed')
      assert.equal(receipts.calls.length, start + 4)
      assert.equal((await data(chat.directRead())).externalRead, 'confirmed')
      assert.equal(receipts.calls.length, start + 5)
      assert.equal((await ac.findOne({ tenantId: owner, _id: chat.thread._id })
        .select('+avitoReadReceipt').lean()).avitoReadReceipt, undefined)
    } finally {
      receipts.onRead = receipts.onToken = null
    }
  })

  await t.test('Квитанции Авито: права, другое объявление, архив и изменения во время получения токена', async () => {
    const start = receipts.calls.length
    const startTokens = receipts.tokens
    const chat = await fixture('scope')
    assert.equal((await chat.clientRead(chat.ids, oid())).status, 404)
    assert.equal((await chat.clientRead(chat.ids, chat.thread.eventId, String(oid()))).status, 404)
    assert.equal((await chat.directRead(undefined, oid())).status, 404)
    try {
      setDenied(true)
      assert.equal((await chat.clientRead()).status, 403)
      assert.equal((await chat.directRead()).status, 403)
      setDenied(false)
      setTenant(other)
      assert.equal((await chat.clientRead()).status, 404)
      assert.equal((await chat.directRead()).status, 404)
    } finally {
      setDenied(false)
      setTenant(owner)
    }
    const putArchive = () => cfg.updateOne({ _id: owner }, { $set: {
      sources: [{ active: true, switchedAt: new Date(), kind: 'avito', accountId: '123' }],
    } }, { upsert: true })
    const clearArchive = () => cfg.deleteOne({ _id: owner })
    setRadistAccess(true)
    await putArchive()
    try {
      assert.equal((await chat.clientRead()).status, 409)
      assert.equal((await chat.directRead()).status, 409)
    } finally {
      setRadistAccess(false)
      await clearArchive()
    }
    for (const props of [{ status: 'closed' }, { status: 'ignored' }, { avitoAccountId: '999' }, { avitoAccountId: '' }]) {
      const row = await fixture('excluded-' + Object.values(props)[0], 1, props)
      assert.equal((await data(row.clientRead())).unreadCount, 0)
    }
    assert.equal(receipts.tokens, startTokens)
    assert.equal(receipts.calls.length, start)
    for (const [label, action] of [
      ['profile', () => { custom.avitoUserId = '777' }],
      ['credentials', () => { custom.avitoClientId = 'different-app' }],
      ['disabled', () => { custom.avitoEnabled = false }],
      ['tariff', () => setDenied(true)],
      ['archive', putArchive],
      ['event', (row) => row.change({ eventId: oid() })],
      ['client', (row) => row.change({ clientId: oid() })],
      ['item', (row) => row.change({ avitoItemId: 'changed-item' })],
      ['status', (row) => row.change({ status: 'closed' })],
      ['removed-message', (row) => am.deleteOne({ tenantId: owner, _id: row.ids[0] })],
    ]) {
      const row = await fixture('race-' + label)
      try {
        setRadistAccess(label === 'archive')
        receipts.onToken = () => action(row)
        const result = await data(row.clientRead())
        assert.equal(result.unreadCount, 0, label)
        assert.notEqual(result.externalRead, 'confirmed', label)
        assert.equal(receipts.calls.length, start, label)
      } finally {
        receipts.onToken = null
        custom.avitoUserId = '123'
        custom.avitoClientId = 'app'
        custom.avitoEnabled = true
        setDenied(false)
        setRadistAccess(false)
        await clearArchive()
      }
    }
    const arriving = await fixture('new-during-token')
    let next
    try {
      receipts.onToken = async () => { next = await arriving.incoming('new') }
      await arriving.clientRead()
    } finally {
      receipts.onToken = null
    }
    assert.ok((await am.findOne({ tenantId: owner, _id: next._id })).unread)
    assert.equal(receipts.calls.length, start)
    assert.equal((await data(arriving.clientRead([String(next._id)]))).externalRead, 'confirmed')
    assert.equal(receipts.calls.length, start + 1)
    await putArchive()
    try {
      for (const method of ['clientRead', 'directRead']) {
        const row = await fixture('without-access-' + method)
        assert.equal((await data(row[method]())).externalRead, 'confirmed')
        assert.equal(await row.unread(), 0)
      }
    } finally {
      await clearArchive()
    }
  })

  await t.test('Квитанции Авито: у чата через Радист прочтение только локальное', async () => {
    const thread = await rc.create({
      tenantId: owner, clientId, eventId: oid(), kind: 'avito', status: 'open',
      threadKey: 'fixture', companyId: 1, connectionId: 2, chatId: 3,
      sourceChatId: 'via-radist', accountId: '123', unreadCount: 1,
    })
    const message = await rm.create({
      tenantId: owner, conversationId: thread._id, messageId: 'radist-incoming',
      direction: 'incoming', sentAt: new Date(), unread: true,
    })
    const body = { provider: 'radist', conversationId: String(thread._id), messageIds: [String(message._id)] }
    const start = [receipts.calls.length, receipts.tokens, externalCalls.length]
    setRadistAccess(true)
    try {
      const result = await data(api.PATCH(request(body, `?eventId=${thread.eventId}`), params(clientId)))
      assert.equal(result.unreadCount, 0)
      assert.equal(result.externalRead, undefined)
      assert.equal((await rm.findOne({ tenantId: owner, _id: message._id })).unread, false)
      assert.deepEqual([receipts.calls.length, receipts.tokens, externalCalls.length], start)
    } finally {
      setRadistAccess(false)
    }
  })

  if (process.env.MESSENGER_BROWSER_FLOW === '1') {
    await t.test('Квитанции Авито в браузере: переход по пушу, панель, видимость и повтор', async () => {
      const fixtures = await Promise.all([[390, false], [390, true], [1365, false], [1365, true]]
        .flatMap(([width, dark]) => ['push', 'panel'].map(async (entry) => {
          const clientId = String(oid())
          const label = `${entry}-${width}-${dark}`
          const chat = await fixture(label, 1, { clientId, lastMessageAt: new Date('2026-01-01T00:00:00Z') })
          // Без точного адреса из пуша общая история откроет более свежий чат этого же клиента.
          const sibling = entry === 'push' ? await fixture(`newer-${label}`, 1, {
            clientId, lastMessageAt: new Date('2026-01-02T00:00:00Z'), text: 'Сообщение по другому объявлению',
          }) : null
          const pushUrl = entry === 'push' ? pushPayload({
            provider: 'avito', clientId, conversationId: String(chat.thread._id),
          }).data.url : null
          const retry = !dark ? null : entry === 'push' && width === 390 ? 'reopen'
            : entry === 'panel' && width === 1365 ? 'automatic' : null
          return { width, dark, chat, sibling, retry, clientId, pushUrl }
        })))
      await require('./avitoReadBrowser.cjs')({
        api, panel, av, direct, fixtures, receipts,
      })
    })
  }
}
