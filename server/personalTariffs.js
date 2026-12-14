import Users from '@models/Users'
import Tariffs from '@models/Tariffs'
import Payments from '@models/Payments'
import { createPersonalTariffService } from './personalTariffService.js'
import { getBillingConfig } from '@server/billingConfig'

export default createPersonalTariffService({ Users, Tariffs, Payments, getBillingConfig })
