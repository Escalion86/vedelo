import mongoose from 'mongoose'

const objectId = mongoose.Schema.Types.ObjectId

const schema = new mongoose.Schema({
  tenantId: { type: objectId, required: true, immutable: true },
  eventId: { type: objectId, required: true, immutable: true },
  clientId: { type: objectId, default: null, immutable: true },
  accessKey: { type: String, required: true, immutable: true, select: false },
  credentials: { type: String, required: true, immutable: true, select: false },
  vat: { type: String, required: true, immutable: true },
  serviceName: { type: String, required: true, immutable: true },
  receiptEmail: { type: String, required: true, immutable: true },
  amountKopecks: { type: Number, required: true, immutable: true },
  expiresAt: { type: Date, required: true, immutable: true },
  bankOrderId: String,
  payUrl: String,
  isTest: Boolean,
  status: { type: String, required: true, default: 'pending' },
  transactionId: objectId,
  refundStatus: { type: String, enum: ['pending', 'succeeded', 'failed'] },
  refundAttempt: Number,
  refundTransactionId: objectId,
  refundAdjustmentRequired: Boolean,
  syncLeaseUntil: Date,
}, { timestamps: true })

schema.index({ tenantId: 1, eventId: 1, createdAt: -1 })

export default mongoose.models.OzonPayOrders ||
  mongoose.model('OzonPayOrders', schema)
