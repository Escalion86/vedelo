import { Schema } from 'mongoose'

const paymentsSchema = {
  // Actual entry time for backdated manual charges; createdAt is the ledger date.
  recordedAt: { type: Date, default: null },
  // Server-calculated terms for a bank payment or a settled subscription charge.
  tariffOrder: { type: Schema.Types.Mixed },
  tenantId: {
    type: Schema.Types.ObjectId,
    ref: 'Users',
    default: null,
  },
  userId: {
    type: Schema.Types.ObjectId,
    ref: 'Users',
    required: true,
  },
  tariffId: {
    type: Schema.Types.ObjectId,
    ref: 'Tariffs',
    default: null,
  },
  amount: {
    type: Number,
    required: true,
    min: 0,
  },
  type: {
    type: String,
    required: true,
    enum: ['topup', 'charge', 'refund'],
  },
  source: {
    type: String,
    required: true,
    enum: ['manual', 'system', 'yookassa', 'tochka', 'ozon-pay'],
  },
  status: {
    type: String,
    default: 'succeeded',
    enum: ['pending', 'succeeded', 'canceled', 'failed'],
  },
  purpose: {
    type: String,
    default: 'balance',
    enum: ['balance', 'tariff', 'system', 'ai'],
  },
  provider: {
    type: String,
    default: '',
  },
  providerPaymentId: {
    type: String,
    default: '',
    trim: true,
    index: true,
  },
  confirmationUrl: {
    type: String,
    default: '',
    trim: true,
    select: false,
  },
  receiptUrl: {
    type: String,
    default: '',
    trim: true,
  },
  receiptNotRequired: {
    type: Boolean,
    default: false,
  },
  idempotenceKey: {
    type: String,
    default: '',
    trim: true,
  },
  paidAt: {
    type: Date,
    default: null,
  },
  rawProviderStatus: {
    type: String,
    default: '',
  },
  ozonTestMode: { type: Boolean },
  billingWarning: { type: String },
  walletTracked: Boolean,
  subscriptionFunding: Boolean,
  // Completed subscription refunds for this one original charge. Retain all
  // cancellation IDs even after the active bank operation has been replaced.
  subscriptionRefunds: {
    type: [new Schema({
      cancellationId: { type: String, required: true },
      amountKopecks: { type: Number, required: true },
      providerRefundId: String,
      bankConfirmedAt: Date,
    }, { _id: false })],
    default: undefined,
    select: false,
  },
  bankRefundOf: { type: Schema.Types.ObjectId, ref: 'Payments' },
  bankRefund: {
    type: new Schema({
      key: { type: String, required: true },
      cancellationId: String,
      status: { type: String, enum: ['pending', 'succeeded', 'failed', 'reconciliation_required'], required: true },
      amountKopecks: { type: Number, required: true },
      requestedBy: { type: Schema.Types.ObjectId, ref: 'Users', required: true },
      attemptedAt: Date,
      acknowledged: Boolean,
      providerRefundId: String,
      bankConfirmedAt: Date,
      external: Boolean,
      adjustmentRequired: Boolean,
      leaseUntil: Date,
    }, { _id: false }),
    select: false,
  },
  paymentMethodType: {
    type: String,
    default: '',
    trim: true,
  },
  paymentMethodTitle: {
    type: String,
    default: '',
    trim: true,
  },
  paymentMethodDetails: {
    type: Schema.Types.Mixed,
    default: undefined,
  },
  referralReward: {
    type: {
      referralUserId: {
        type: Schema.Types.ObjectId,
        ref: 'Users',
        default: null,
      },
      referrerId: {
        type: Schema.Types.ObjectId,
        ref: 'Users',
        default: null,
      },
      sourcePaymentId: {
        type: Schema.Types.ObjectId,
        ref: 'Payments',
        default: null,
      },
      percent: {
        type: Number,
        default: null,
      },
      rewardFor: {
        type: String,
        enum: ['balance_topup'],
        default: null,
      },
    },
    default: null,
  },
  referralRewardPending: { type: Boolean, default: false },
  comment: {
    type: String,
    default: '',
  },
}

export default paymentsSchema
