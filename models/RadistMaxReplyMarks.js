import mongoose from 'mongoose'

const schema = new mongoose.Schema({
  _id: String,
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  sentAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  // Только для ответа, подтверждённого API: без текста, контактов и тела ответа.
  scope: String,
  operationId: String,
  messageId: String,
  status: String,
}, { versionKey: false })

schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })
schema.index({ tenantId: 1, scope: 1, operationId: 1 }, { partialFilterExpression: { operationId: { $exists: true } } })

export default mongoose.models.RadistMaxReplyMarks || mongoose.model('RadistMaxReplyMarks', schema)
