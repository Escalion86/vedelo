import { Schema } from 'mongoose'
import { TARIFF_MONTHS, isValidTariffMonths } from '../helpers/tariffMonths.mjs'

const tariffsSchema = {
  title: {
    type: String,
    required: [true, 'Укажите название тарифа'],
    trim: true,
  },
  eventsPerMonth: {
    type: Number,
    default: 0,
    min: 0,
  },
  price: {
    type: Number,
    default: 0,
    min: 0,
  },
  allowedMonths: {
    type: [Number],
    required: true,
    default: () => [...TARIFF_MONTHS],
    castNonArrays: false,
    set: (value) => {
      // Check the raw input before Mongoose can coerce strings to numbers.
      if (!isValidTariffMonths(value)) throw new TypeError('Недопустимый срок оплаты')
      return TARIFF_MONTHS.filter((months) => value.includes(months))
    },
    validate: isValidTariffMonths,
  },
  allowCalendarSync: {
    type: Boolean,
    default: false,
  },
  allowStatistics: {
    type: Boolean,
    default: false,
  },
  allowDocuments: {
    type: Boolean,
    default: false,
  },
  allowClientReviews: { type: Boolean, default: false },
  allowProposals: {
    type: Boolean,
    default: undefined,
  },
  allowTelephony: {
    type: Boolean,
    default: false,
  },
  allowCallCoach: { type: Boolean, default: false },
  allowAi: {
    type: Boolean,
    default: false,
  },
  aiIncludedRubPerMonth: {
    type: Number,
    default: 0,
    min: 0,
  },
  allowAvitoIntegration: {
    type: Boolean,
    default: false,
  },
  allowVkIntegration: {
    type: Boolean,
    default: false,
  },
  allowTelegramIntegration: {
    type: Boolean,
    default: false,
  },
  allowOzonPayIntegration: { type: Boolean, default: false },
  allowPublicLeadApi: {
    type: Boolean,
    default: false,
  },
  hidden: {
    type: Boolean,
    default: false,
  },
}

export default tariffsSchema
