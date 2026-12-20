import mongoose from 'mongoose'

const ref = mongoose.Schema.Types.ObjectId
const schema = new mongoose.Schema(
  {
    tenantId: { type: ref, required: true },
    clientId: { type: ref, required: true },
    eventId: { type: ref, default: null },
    threadKey: { type: String, required: true },
    companyId: { type: Number, required: true },
    connectionId: { type: Number, required: true },
    kind: { type: String, required: true, enum: ['vk_direct', 'max_personal'] },
    chatId: { type: Number, required: true },
    sourceChatId: { type: String, required: true },
    clientName: String,
    status: { type: String, enum: ['open', 'paused'], default: 'paused' },
    allowReply: { type: Boolean, default: false },
    autoLead: { type: Boolean, default: false },
    selectedAt: Date,
    leadSince: Date,
    lastMessageText: String,
    lastMessageAt: Date,
    lastIncomingAt: Date,
    readStateReady: { type: Boolean, default: true },
    unreadCount: { type: Number, default: 0 },
  },
  { timestamps: true }
)
schema.index({ tenantId: 1, threadKey: 1 }, { unique: true })
schema.index({ tenantId: 1, clientId: 1, lastMessageAt: -1 })
export default mongoose.models.RadistConversations ||
  mongoose.model('RadistConversations', schema)
