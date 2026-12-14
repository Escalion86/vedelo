import { Schema } from 'mongoose'

const personalItemsSchema = {
  tenantId: { type: Schema.Types.ObjectId, ref: 'Users', required: true, immutable: true },
  ownerUserId: { type: Schema.Types.ObjectId, ref: 'Users', required: true, immutable: true },
  requestId: { type: String, required: true, immutable: true },
  creationFingerprint: { type: String, required: true, immutable: true, select: false },
  updateFingerprint: { type: String, select: false },
  kind: { type: String, enum: ['task', 'event'], required: true },
  title: { type: String, required: true, maxlength: 200 },
  description: { type: String, default: '', maxlength: 5000 },
  clientId: { type: Schema.Types.ObjectId, ref: 'Clients', default: null },
  startAt: { type: Date, default: null },
  endAt: { type: Date, default: null },
  timeZone: { type: String, default: 'UTC' },
  remindAt: { type: Date, default: null },
  reminderVersion: { type: Number, default: 1 },
  reminderSentAt: { type: Date, default: null },
  reminderLeaseUntil: { type: Date, default: null },
  status: { type: String, enum: ['open', 'completed'], default: 'open' },
  completedAt: { type: Date, default: null },
  syncVersion: { type: Number, default: 1 },
  // The job is replaced on each edit. A running lease and remote IDs must
  // survive concurrent edits, offline replays and deletion tombstones.
  calendarJob: {
    type: new Schema({
      generation: String,
      connectionKey: String,
      nextAttemptAt: Date,
      attempts: Number,
      failed: Boolean,
    }, { _id: false }),
    select: false,
  },
  calendarLinks: { type: Map, of: String, select: false },
  calendarLease: { type: String, select: false },
  calendarLeaseUntil: { type: Date, select: false },
  deletedAt: { type: Date, default: null },
}

export default personalItemsSchema
