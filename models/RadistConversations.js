import mongoose from 'mongoose'
import { radistKinds } from '@helpers/radistAccess'

const ref = mongoose.Schema.Types.ObjectId
const schema = new mongoose.Schema(
  {
    tenantId: { type: ref, required: true },
    clientId: { type: ref, default: null },
    // Учитывается только до явной привязки клиента.
    needsManualClient: Boolean,
    eventId: { type: ref, default: null },
    // Версия черновика для незавершённой ручной привязки; null — сверка завершена.
    bindDraftVersion: Number,
    threadKey: { type: String, required: true },
    companyId: { type: Number, required: true },
    connectionId: { type: Number, required: true },
    kind: { type: String, required: true, enum: radistKinds },
    chatId: { type: Number, required: true },
    sourceChatId: { type: String, required: true },
    clientName: String,
    status: { type: String, enum: ['open', 'paused', 'private'], default: 'paused' },
    accountId: String,
    sourceName: String,
    historyExhausted: Boolean,
    historySince: Date,
    allowReply: { type: Boolean, default: false },
    autoLead: { type: Boolean, default: false },
    selectedAt: Date,
    leadSince: Date,
    lastMessageText: String,
    lastMessageAt: Date,
    lastIncomingAt: Date,
    maxAnsweredAt: Date,
    maxAnsweredScope: String,
    readStateReady: { type: Boolean, default: true },
    unreadCount: { type: Number, default: 0 },
  },
  { timestamps: true }
)
schema.index({ tenantId: 1, threadKey: 1 }, { unique: true })
schema.index({ tenantId: 1, clientId: 1, lastMessageAt: -1 })
export default mongoose.models.RadistConversations ||
  mongoose.model('RadistConversations', schema)
