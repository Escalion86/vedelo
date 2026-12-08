import mongoose from 'mongoose'

const schema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  enabled: { type: Boolean, required: true },
  accessKey: { type: String, required: true },
  credentials: { type: String, required: true, select: false },
  vat: { type: String, required: true },
  revision: { type: Number, required: true },
}, { timestamps: true })

export default mongoose.models.OzonPaySettings ||
  mongoose.model('OzonPaySettings', schema)
