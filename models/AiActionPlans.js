import mongoose from 'mongoose'

const schema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  requestText: { type: String, required: true },
  inputSource: String,
  title: { type: String, required: true },
  existingClientId: mongoose.Schema.Types.ObjectId,
  steps: { type: [mongoose.Schema.Types.Mixed], required: true },
  completed: { type: [Number], default: [] },
  executionStartedAt: Date,
  doneAt: Date,
  expiresAt: Date,
}, { timestamps: true, minimize: false })

schema.index({ tenantId: 1, userId: 1, doneAt: 1, executionStartedAt: -1 })
// Unconfirmed previews expire. A partially completed plan stays recoverable.
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export default mongoose.models.AiActionPlans || mongoose.model('AiActionPlans', schema)
