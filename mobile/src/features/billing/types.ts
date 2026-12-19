export type TariffChangeQuote = {
  current: boolean
  creditAmount: number
  chargeAmount: number
  missingAmount: number
  balanceAfter: number
  blockedReason: string
}

export type TariffMonths = 1 | 3 | 6 | 12

export type TariffPeriodQuote = TariffChangeQuote & {
  months: TariffMonths
  discountPercent: number
  quoteKey: string
}

export type TariffUpgradeQuote = Omit<TariffChangeQuote, 'current'> & {
  upgrade: true
  activeUntil: string
  quoteKey: string
}

export type PurchaseQuote = TariffPeriodQuote | TariffUpgradeQuote

type RefundAmounts = {
  refundAmount: number
  bonusAmount: number
  manualAmount: number
}

export type Subscription = {
  ownBalance: number
  bonusBalance: number
  untrackedBalance: number
  prepaidAmount: number
  autoRenew: boolean
  autoRenewAvailable?: boolean
  activeUntil: string | null
  cancellation?: (RefundAmounts & { quoteKey: string }) | null
  lastCancellation?: (RefundAmounts & {
    status: 'requested' | 'pending' | 'succeeded' | 'review'
  }) | null
}

export type SubscriptionChange =
  | { action: 'autoRenew'; enabled: boolean }
  | { action: 'terminate'; quoteKey: string }

export type MobileTariff = {
  personalOffer?: boolean
  allowedMonths?: TariffMonths[]
  _id: string
  title: string
  price: number
  eventsPerMonth: number
  allowCalendarSync: boolean
  allowStatistics: boolean
  allowDocuments: boolean
  allowClientReviews?: boolean
  allowTelegramIntegration?: boolean
  allowOzonPayIntegration?: boolean
  allowProposals?: boolean
  allowTelephony: boolean
  allowCallCoach?: boolean
  allowAi: boolean
  aiIncludedRubPerMonth?: number
  allowAvitoIntegration: boolean
  allowVkIntegration: boolean
  allowPublicLeadApi: boolean
  change?: TariffChangeQuote
  quotes?: Partial<Record<TariffMonths, TariffPeriodQuote>>
  upgrade?: TariffUpgradeQuote | null
}

export type MobileBilling = {
  subscription?: Subscription
  tariffDiscounts?: { 3?: number; 6: number; 12: number }
  paymentProvider?: 'tochka' | 'yookassa' | 'ozon-pay'
  paymentProviderConfigured?: boolean
  pendingTariffChange?: { tariffId: string; startsAt: string; title: string } | null
  aiIncludedRates?: AiIncludedRates
  account: {
    balance: number
    billingStatus: string
    tariffActiveUntil: string | null
    nextChargeAt: string | null
    fundedMonths: number | null
    fundedUntil: string | null
    unlimited: boolean
  }
  currentTariff: MobileTariff | null
  tariffs: MobileTariff[]
}

export type AiIncludedRates = Partial<{
  transcriptionRubPerSecond: number
  voiceNoteRub: number
  eventDraftRub: number
  fileRecordRub: number
}>
