import mongoose from 'mongoose'

const ownerField = {
  type: mongoose.Schema.Types.ObjectId,
  ref: 'Users',
  required: true,
}
const phone = { type: String, default: '', match: /^\d{7,15}$/ }
const keyPattern = /^[a-f0-9]{32}$/

const schema = new mongoose.Schema(
  {
    tenantId: { ...ownerField, immutable: true },
    userId: { ...ownerField, immutable: true },
    enabled: { type: Boolean, default: false },
    did: { ...phone },
    mobile: { ...phone },
    callerId: { ...phone },
    displayMode: {
      type: String,
      enum: ['company', 'caller'],
      default: 'company',
    },
    lineKey: { type: String, required: true, match: keyPattern, select: false },
    approvedKey: {
      type: String,
      default: '',
      match: keyPattern,
      select: false,
    },
  },
  {
    collection: 'callcoachlines',
    strict: 'throw',
    timestamps: true,
    autoIndex: true,
    toJSON: {
      transform: (_, { enabled, did, mobile, callerId, displayMode }) => ({
        enabled,
        did,
        mobile,
        callerId,
        displayMode,
      }),
    },
  }
)

schema.index({ tenantId: 1, userId: 1 }, { unique: true })
schema.index({ lineKey: 1 }, { unique: true, sparse: true })
// Резервируем DID атомарно между пространствами без запроса к чужим данным.
schema.index(
  { did: 1 },
  { unique: true, partialFilterExpression: { enabled: true } }
)

export default mongoose.models.CallCoachLines ||
  mongoose.model('CallCoachLines', schema)
