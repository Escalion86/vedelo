import mongoose from 'mongoose'
import transactionsSchema from '@schemas/transactionsSchema'
import { installCreationTombstoneFilter } from '@helpers/creationTombstone.mjs'

const hidePaymentSlots = (_document, value) => { delete value.aiEditRemainder }
const TransactionsSchema = new mongoose.Schema(transactionsSchema, {
  timestamps: true,
  toJSON: { transform: hidePaymentSlots },
  toObject: { transform: hidePaymentSlots },
})
installCreationTombstoneFilter(TransactionsSchema)
TransactionsSchema.add({ aiEditReceipts: { type: [String], select: false, default: undefined } })
TransactionsSchema.add({ aiEditPaymentFingerprint: { type: String, select: false, immutable: true } })
TransactionsSchema.index(
  { tenantId: 1, aiEditPaymentFingerprint: 1 },
  { unique: true, partialFilterExpression: { aiEditPaymentFingerprint: { $type: 'string' } } }
)
const aiEditRemainderSchema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, required: true },
  sequence: { type: Number, required: true, min: 1 },
}, { _id: false })
TransactionsSchema.add({ aiEditRemainder: { type: [aiEditRemainderSchema], select: false, immutable: true, default: undefined } })
TransactionsSchema.index(
  { tenantId: 1, 'aiEditRemainder.eventId': 1, 'aiEditRemainder.sequence': -1 },
  { unique: true, partialFilterExpression: { 'aiEditRemainder.sequence': { $exists: true } } }
)
TransactionsSchema.index({ tenantId: 1, date: -1 })
TransactionsSchema.index({ tenantId: 1, eventId: 1 })
TransactionsSchema.index(
  { tenantId: 1, 'allocations.eventId': 1 },
  { partialFilterExpression: { 'allocations.eventId': { $exists: true } } }
)
TransactionsSchema.index({ tenantId: 1, clientId: 1 })
TransactionsSchema.index({ tenantId: 1, type: 1 })

export default mongoose.models.Transactions ||
  mongoose.model('Transactions', TransactionsSchema)
