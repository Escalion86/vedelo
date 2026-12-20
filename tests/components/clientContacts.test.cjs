const test = require('node:test')
const assert = require('node:assert/strict')
const { mountClient } = require('./clientContactsHarness.cjs')

test('редактор ждёт нужный ID, сохраняет загруженные поля и оставляет правки при обновлении', async () => {
  const client = {
    _id: 'selected',
    firstName: 'Ирина',
    telegram: 'existing_handle',
    email: 'client@example.com',
    phone: 79991234567,
  }
  const { state, container, input, render, type, submit, close } =
    await mountClient({
      clientId: client._id,
      query: { isPending: true },
    })
  try {
    assert.equal(state.disabled, true)
    assert.equal(state.confirm, undefined)
    assert.equal(input('ФИО'), null)
    assert.match(container.textContent, /Загружаем/)
    await render({ data: { _id: 'other', firstName: 'Чужой' } })
    assert.equal(input('ФИО'), null)
    assert.equal(state.disabled, true)
    let retries = 0
    await render({
      isError: true,
      refetch: () => {
        retries += 1
      },
    })
    assert.ok(container.querySelector('[role="alert"]'))
    container.querySelector('button').click()
    assert.equal(retries, 1)
    await render({ data: client })
    assert.equal(input('ФИО').value, client.firstName)
    assert.equal(input('Telegram').value, client.telegram)
    assert.equal(state.disabled, true)
    await type('ФИО', 'Ирина Петрова')
    await type('Telegram', '+7(913) 833-56-01')
    await render({ data: { ...client, firstName: 'Сервер' }, isFetching: true })
    assert.equal(input('ФИО').value, 'Ирина Петрова')
    const { saved } = await submit()
    assert.equal(saved._id, client._id)
    assert.equal(saved.firstName, 'Ирина Петрова')
    assert.equal(saved.telegram, client.telegram)
    assert.equal(saved.telegramPhone, 79138335601)
    assert.equal(saved.phone, client.phone)
  } finally {
    await close()
  }
})

test('при создании используются данные черновика независимо от кэша', async () => {
  const { input, type, submit, close } = await mountClient({
    create: true,
    query: { data: { _id: 'other', telegram: 'wrong_handle' } },
    options: { initialClientDraft: { telegram: 'draft_handle' } },
  })
  try {
    assert.equal(input('Telegram').value, 'draft_handle')
    await type('ФИО', 'Ирина')
    const { saved } = await submit()
    assert.equal(saved._id, undefined)
    assert.equal(saved.telegram, 'draft_handle')
  } finally {
    await close()
  }
})

for (const mode of ['linked', 'other-client', 'unlinked', 'error', 'clone']) {
  test(`Карточка без телефона и ссылки: сохранение по чату Авито · ${mode}`, async (t) => {
    const client = {
      _id: 'buyer',
      firstName: 'Клиент Авито',
      preferredContactChannel: 'avito',
    }
    const calls = []
    t.mock.method(global, 'fetch', async (url) => {
      calls.push(String(url))
      if (mode === 'error') throw new Error('недоступно')
      const conversations =
        mode === 'unlinked'
          ? []
          : [
              {
                _id: 'avito-chat',
                provider: 'avito',
                clientId: mode === 'other-client' ? 'other' : client._id,
              },
            ]
      return Response.json({ success: true, data: { conversations } })
    })
    const { type, submit, close } = await mountClient({
      clientId: client._id,
      query: { data: client },
      create: mode === 'clone',
    })
    try {
      await type('ФИО', 'Светлана')
      const { saved, errors } = await submit()
      if (mode === 'linked') {
        assert.equal(saved?.firstName, 'Светлана')
        assert.equal(saved.preferredContactChannel, 'avito')
        assert.ok(!saved.phone && !saved.avitoUrl)
      } else {
        assert.equal(saved, null)
        assert.ok(errors.length > 0)
      }
      if (mode === 'clone') assert.equal(calls.length, 0)
      else {
        assert.equal(calls.length, 1)
        const url = new URL(calls[0], 'https://test.invalid')
        assert.equal(url.pathname, '/api/clients/buyer/messenger')
        assert.equal(url.searchParams.get('summary'), '1')
        assert.equal(url.searchParams.get('provider'), 'avito')
      }
    } finally {
      await close()
    }
  })
}

test('Разработчик сохраняет карточку без телефона только при подтверждённой привязке рабочего чата Радиста', async (t) => {
  const client={_id:'linked',firstName:'Покупатель',preferredContactChannel:'other',preferredContactChannelOther:'МАКС · личный чат'}
  t.mock.method(global,'fetch',async url=>{
    const filter=new URL(url,'https://test.invalid').searchParams.get('provider')
    const conversations=filter && filter!=='radist'?[]:[{provider:'radist',clientId:client._id,_id:'thread'}]
    return Response.json({success:true,data:{conversations}})
  })
  const {type,submit,close}=await mountClient({clientId:client._id,query:{data:client},actor:{role:'dev',_id:'owner'}})
  try {
    await type('ФИО','Светлана')
    const {saved}=await submit()
    assert.equal(saved?.firstName,'Светлана')
    assert.equal(saved?.preferredContactChannelOther,'МАКС · личный чат')
  }finally{await close()}
})
