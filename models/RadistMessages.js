import mongoose from 'mongoose'

const ref = mongoose.Schema.Types.ObjectId
const schema = new mongoose.Schema(
  {
    tenantId: { type: ref, required: true },
    conversationId: { type: ref, required: true },
    messageId: { type: String, required: true },
    kind: String,
    direction: { type: String, required: true, enum: ['incoming', 'outgoing'] },
    unread: { type: Boolean, default: false },
    // Только явное false допускает первое живое входящее после тихого импорта.
    // Без default: старые записи не должны становиться новыми при повторной доставке.
    liveReceived: Boolean,
    text: String,
    isPhoto: Boolean,
    photoCaption: String,
    // Внешний адрес может содержать подписанные параметры. Только для защищённого серверного загрузчика.
    photoSource: { type: String, select: false },
    photoLookupAt: { type: Date, select: false },
    sentAt: { type: Date, required: true },
    status: String,
  },
  { timestamps: true }
)
schema.index({ tenantId: 1, conversationId: 1, messageId: 1 }, { unique: true })
schema.index({ tenantId: 1, conversationId: 1, sentAt: -1, _id: -1 })
export default mongoose.models.RadistMessages ||
  mongoose.model('RadistMessages', schema)
