import mongoose from 'mongoose'
import personalItemsSchema from '@schemas/personalItemsSchema'

const PersonalItemsSchema = new mongoose.Schema(personalItemsSchema, { timestamps: true })
PersonalItemsSchema.add({ aiEditReceipts: { type: [String], select: false, default: undefined } })
PersonalItemsSchema.index({ tenantId: 1, ownerUserId: 1, updatedAt: 1, _id: 1 })
PersonalItemsSchema.index({ 'calendarJob.nextAttemptAt': 1 }, { sparse: true })
PersonalItemsSchema.index({
  tenantId: 1,
  deletedAt: 1,
  status: 1,
  reminderSentAt: 1,
  remindAt: 1,
})

export default mongoose.models.PersonalItems ||
  mongoose.model('PersonalItems', PersonalItemsSchema)
