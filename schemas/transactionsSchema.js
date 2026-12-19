import { Schema } from 'mongoose'

const transactionsSchema = {
  creationRequest: { type: Schema.Types.Mixed, select: false, default: undefined },
  creationDeletedAt: { type: Date, select: false, default: undefined },
  syncVersion: {
    type: Number,
    default: 1,
  },
  tenantId: {
    type: Schema.Types.ObjectId,
    ref: 'Users',
    default: null,
  },
  eventId: {
    type: Schema.Types.ObjectId,
    ref: 'Events',
    default: null,
  },
  allocations: {
    type: [
      {
        _id: false,
        eventId: { type: Schema.Types.ObjectId, ref: 'Events', required: true },
        amount: { type: Number, required: true, min: 0.01 },
        category: { type: String, enum: ['deposit', 'final_payment'], required: true },
      },
    ],
    default: undefined,
  },
  clientId: {
    type: Schema.Types.ObjectId,
    ref: 'Clients',
    default: null,
  },
  partyClientId: { type: Schema.Types.ObjectId, ref: 'Clients' },
  customPurpose: { type: String, maxlength: 80 },
  amount: {
    type: Number,
    required: [true, 'Укажите сумму транзакции'],
  },
  type: {
    type: String,
    enum: ['income', 'expense'],
    default: 'expense',
  },
  category: {
    type: String,
    default: 'other',
  },
  date: {
    type: Date,
    default: () => Date.now(),
  },
  comment: {
    type: String,
    default: '',
  },
  paymentMethod: {
    type: String,
    enum: ['transfer', 'account', 'cash', 'barter', 'obligation'],
    default: 'transfer',
  },
}

export default transactionsSchema
