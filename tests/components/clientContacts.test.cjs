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
  const { state, container, input, render, type, submit, close } = await mountClient({
    clientId: client._id, query: { isPending: true },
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
    await render({ isError: true, refetch: () => { retries += 1 } })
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
