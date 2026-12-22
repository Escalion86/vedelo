import { Schema } from 'mongoose'

const avitoConversationsSchema = {
  tenantId: {
    type: Schema.Types.ObjectId,
    ref: 'Users',
    required: true,
  },
  clientId: {
    type: Schema.Types.ObjectId,
    ref: 'Clients',
    default: null,
  },
  eventId: {
    type: Schema.Types.ObjectId,
    ref: 'Events',
    default: null,
  },
  avitoChatId: {
    type: String,
    required: true,
  },
  avitoUserId: {
    type: String,
    default: '',
  },
  avitoItemId: {
    type: String,
    default: '',
  },
  avitoItemTitle: {
    type: String,
    default: '',
  },
  clientName: {
    type: String,
    default: '',
  },
  status: {
    type: String,
    enum: ['open', 'closed', 'ignored'],
    default: 'open',
  },
  lastMessageText: {
    type: String,
    default: '',
  },
  lastMessageAt: {
    type: Date,
    default: null,
  },
  avitoAccountId: String,
  avitoReadReceipt: { type: Schema.Types.Mixed, select: false },
  readStateReady: Boolean,
  unreadCount: {
    type: Number,
    default: 0,
  },
  lastPushAt: {
    type: Date,
    default: null,
  },
  raw: {
    type: Schema.Types.Mixed,
    default: null,
  },
}

export default avitoConversationsSchema
