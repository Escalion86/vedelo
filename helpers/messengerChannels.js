// Идентификаторы канала не зависят от подписи и способа доставки.
export const messengerChannels = Object.freeze({
  avito: {
    label: 'Avito',
    chatKey: 'avitoChatId',
    accountKey: 'avitoAccountId',
    integration: 'avito',
  },
  vk: {
    label: 'VK',
    chatKey: 'vkPeerId',
    accountKey: 'vkGroupId',
    integration: 'vk',
  },
  radist: {
    label: 'Радист',
    chatKey: 'threadKey',
    accountKey: 'connectionId',
    integration: 'radist',
  },
  telegram: {
    label: 'Telegram',
    chatKey: 'telegramChatId',
    accountKey: 'businessConnectionId',
    integration: 'telegram',
  },
})
export const messengerProviders = Object.freeze(Object.keys(messengerChannels))
export const isMessenger = (provider) =>
  Object.hasOwn(messengerChannels, provider)
export const orderMessages = (a, b) =>
  new Date(a.sentAt || 0).getTime() - new Date(b.sentAt || 0).getTime() ||
  String(a._id).localeCompare(String(b._id)) ||
  String(a.provider).localeCompare(String(b.provider))
