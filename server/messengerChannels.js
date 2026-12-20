import RadistConversations from '@models/RadistConversations'
import RadistMessages from '@models/RadistMessages'
import AvitoConversations from '@models/AvitoConversations'
import AvitoMessages from '@models/AvitoMessages'
import VkConversations from '@models/VkConversations'
import VkMessages from '@models/VkMessages'
import TelegramConversations from '@models/TelegramConversations'
import TelegramMessages from '@models/TelegramMessages'
import {
  messengerChannels,
  messengerProviders,
} from '@helpers/messengerChannels'

const stores = {
  radist: [RadistConversations, RadistMessages],
  avito: [AvitoConversations, AvitoMessages],
  vk: [VkConversations, VkMessages],
  telegram: [TelegramConversations, TelegramMessages],
}
export const channelStore = (provider) => {
  const [Conversations, Messages] = stores[provider]
  return { provider, Conversations, Messages, ...messengerChannels[provider] }
}
// Тариф сам по себе никогда не даёт доступ к личным чатам разработчика.
export const channelsFor = (allowed, radistAllowed = false) =>
  messengerProviders
    .map(channelStore)
    .filter(({ integration }) =>
      integration === 'radist' ? radistAllowed === true : allowed(integration)
    )
