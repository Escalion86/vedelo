const test = require('node:test')
const assert = require('node:assert/strict')
const { mountClient } = require('./clientContactsHarness.cjs')

for (const contact of ['Telegram', 'VK', 'email', 'none', 'existing email', 'confirmed Telegram phone', 'Telegram phone only', 'invalid Telegram phone', 'clear Telegram phone', 'paste Telegram phone', 'paste Telegram phone with username']) {
  test(`client save with ${contact} and without phone/WhatsApp`, async () => {
    let client =
      contact === 'existing email' ? { email: 'client@example.com' } : null
    if (contact === 'confirmed Telegram phone' || contact === 'clear Telegram phone')
      client = { telegramPhone: 79991234567, telegram: 'existing_handle' }
    if (contact === 'paste Telegram phone with username') client = { telegram: 'existing_handle' }
    if (client) client._id = 'existing-client'
    const { type, input, submit, close } = await mountClient({
      clientId: client?._id, query: { data: client }, create: !client,
    })
    try {
      if (client?.telegram) assert.equal(input('Telegram').value, client.telegram)
      await type('ФИО', 'Иван Петров')
      if (contact === 'confirmed Telegram phone')
        assert.equal(input('Telegram — телефон').value, '79991234567')
      if (contact === 'Telegram phone only') await type('Telegram — телефон', '79997654321')
      if (contact === 'invalid Telegram phone') await type('Telegram — телефон', '7999')
      if (contact === 'clear Telegram phone') await type('Telegram — телефон', '')
      if (contact.startsWith('paste Telegram phone')) await type('Telegram', '+7(913) 833-56-01')
      if (contact === 'email') await type('Email', 'example@example.com')
      if (contact === 'Telegram' || contact === 'VK')
        await type(contact, 'client_contact')
      const { saved, errors } = await submit()
      if (contact === 'invalid Telegram phone') {
        assert.equal(saved, null)
        assert.match(errors[0].telegramPhone, /Некорректно/)
      } else if (contact === 'none') {
        assert.equal(saved, null)
        assert.match(errors[0].phone, /Укажите хотя бы один контакт/)
      } else {
        assert.equal(saved._id, client?._id)
        assert.equal(saved.firstName, 'Иван Петров')
        if (contact === 'email') assert.equal(saved.email, 'example@example.com')
      assert.equal(saved.phone, null)
        assert.deepEqual(errors, [])
        if (contact === 'confirmed Telegram phone') {
          assert.equal(saved.telegramPhone, 79991234567)
          assert.equal(saved.telegram, 'existing_handle')
        }
        if (contact === 'Telegram phone only') assert.equal(String(saved.telegramPhone), '79997654321')
        if (contact === 'clear Telegram phone') assert.equal(saved.telegramPhone, null)
        if (contact.startsWith('paste Telegram phone')) {
          assert.equal(saved.telegramPhone, 79138335601)
          assert.equal(saved.telegram, contact.endsWith('with username') ? 'existing_handle' : '')
        }
      }
    } finally {
      await close()
    }
  })
}
