import React from 'react'
import { Alert } from 'react-native'
import { act, fireEvent, render } from '@testing-library/react-native'
import BillingScreen from '../../../app/billing'
import { api } from '../../shared/api/client'
import { ApiError } from '../../shared/api/errors'
import * as WebBrowser from 'expo-web-browser'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
let mockUser={_id:'u1',tenantId:'t1',role:'dev'}
jest.mock('../../shared/auth/AuthProvider',()=>({useAuth:()=>({user:mockUser})}))
jest.mock('../../shared/hooks/useWorkItemTerminology',()=>({useWorkItemTerminology:()=>({pluralGenitive:'заказов',pluralDative:'заказам'})}))
jest.mock('@expo/vector-icons',()=>({MaterialCommunityIcons:()=>null}))
jest.mock('../../shared/api/client',()=>({api:{get:jest.fn(),post:jest.fn()}}))
jest.mock('expo-web-browser',()=>({openBrowserAsync:jest.fn()}))
jest.mock('expo-crypto', () => ({ randomUUID: () => require('node:crypto').randomUUID() }))
jest.mock('./PaymentHistory',()=>({PaymentHistory:()=>null}))
jest.mock('expo-router',()=>({useFocusEffect:(callback:()=>void)=>require('react').useEffect(callback,[callback])}))
const tariff={_id:'dev-tariff',title:'DEV',price:0,eventsPerMonth:0,allowDocuments:true}
const next={...tariff,_id:'next',title:'Платный',price:500,eventsPerMonth:20,change:{current:false,creditAmount:100,chargeAmount:500,missingAmount:0,balanceAfter:400,blockedReason:''}}
const billing={account:{balance:800,unlimited:true,fundedUntil:null,tariffActiveUntil:null},currentTariff:tariff,tariffs:[next]}
beforeEach(()=>{jest.resetAllMocks();mockUser={_id:'u1',tenantId:'t1',role:'dev'};(api.get as jest.Mock).mockResolvedValue({success:true,data:billing})})
it.each(['light','dark'] as const)('%s: DEV — пользовательский тариф, resolver в лимитах и компенсация без новой формулы',async(mode)=>{
 const screen=render(<ThemeProvider forcedMode={mode} storage={null}><BillingScreen /></ThemeProvider>)
 await screen.findByText('DEV');expect(screen.getByText('До 20 заказов в месяц')).toBeTruthy();expect(screen.getByText(/тариф бесплатный/)).toBeTruthy();expect(screen.getByText('Компенсация за текущий тариф: 100 ₽')).toBeTruthy()
 expect(api.post).not.toHaveBeenCalled();expect(screen.queryByText('Списать с баланса')).toBeNull()
})
it('потеря ответа topup блокирует повтор, без автоматического refresh replay или нового платежа',async()=>{
 ;(api.post as jest.Mock).mockRejectedValue(new Error('lost'))
 const screen=render(<BillingScreen />);await screen.findByText('DEV')
 fireEvent.press(screen.getByText('Перейти к оплате'));fireEvent.press(screen.getByText('Перейти к оплате'))
 await screen.findByText(/Результат не подтверждён/);fireEvent.press(screen.getByText('Перейти к оплате'))
 expect(api.post).toHaveBeenCalledTimes(1);expect(api.post).toHaveBeenCalledWith('/mobile/v1/billing/topup',{amount:1000},{skipRefresh:true});expect(WebBrowser.openBrowserAsync).not.toHaveBeenCalled()
})
it('возврат из браузера не объявляет оплату завершённой и проверяется адресно',async()=>{
 ;(api.post as jest.Mock).mockResolvedValueOnce({success:true,data:{paymentId:'p1',confirmationUrl:'https://pay.test/confirm'}}).mockResolvedValueOnce({success:true,data:{paymentStatus:'pending'}})
 const screen=render(<BillingScreen />);await screen.findByText('DEV');fireEvent.press(screen.getByText('Перейти к оплате'))
 await screen.findByText('Проверьте статус платежа после оплаты');expect(api.post).toHaveBeenCalledTimes(1)
 fireEvent.press(screen.getByText('Проверить последний платёж'));await screen.findByText('Платёж не подтверждён. Проверьте его немного позже.')
 expect(api.post).toHaveBeenLastCalledWith('/mobile/v1/billing/topup/p1/sync',undefined,{skipRefresh:true});expect(screen.queryByText('Баланс пополнен')).toBeNull()
})
it('показывает выбранный Ozon Pay и разрешает новую оплату после подтверждённой отмены', async () => {
  ;(api.get as jest.Mock).mockResolvedValue({ success: true, data: {
    ...billing, paymentProvider: 'ozon-pay', paymentProviderConfigured: true,
  } })
  ;(api.post as jest.Mock).mockResolvedValueOnce({ success: true, data: {
    paymentId: 'p-ozon', confirmationUrl: 'https://pay.ozon.ru/fixture',
  } }).mockResolvedValueOnce({ success: true, data: { paymentStatus: 'canceled' } })
  const screen = render(<BillingScreen />)
  await screen.findByText(/откроется страница Ozon Pay/)
  fireEvent.press(screen.getByText('Перейти к оплате'))
  await screen.findByText('Проверьте статус платежа после оплаты')
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://pay.ozon.ru/fixture')
  fireEvent.press(screen.getByText('Проверить последний платёж'))
  await screen.findByText('Платёж отменён')
  expect(screen.queryByText('Проверить последний платёж')).toBeNull()
})
it('после потери ответа Android повторяет ту же попытку Ozon Pay', async () => {
  ;(api.get as jest.Mock).mockResolvedValue({ success: true, data: {
    ...billing, paymentProvider: 'ozon-pay', paymentProviderConfigured: true,
  } })
  ;(api.post as jest.Mock).mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce({ success: true, data: {
    paymentId: 'p-ozon', confirmationUrl: 'https://pay.ozon.ru/fixture',
  } })
  const screen = render(<BillingScreen />)
  await screen.findByText(/откроется страница Ozon Pay/)
  fireEvent.press(screen.getByText('Перейти к оплате'))
  await screen.findByText(/Результат не подтверждён/)
  const retry = await screen.findByText('Повторить запрос')
  fireEvent.press(retry)
  await screen.findByText('Проверьте статус платежа после оплаты')
  const calls = (api.post as jest.Mock).mock.calls
  expect(calls).toHaveLength(2)
  expect(calls[0][1].idempotenceKey).toMatch(/^[a-f\d-]{36}$/)
  expect(calls[1][1]).toEqual(calls[0][1])
})
it('смена тарифа подтверждается GET после потерянного POST без повторного списания',async()=>{
 const alert=jest.spyOn(Alert,'alert');(api.post as jest.Mock).mockRejectedValue(new Error('lost'))
 const screen=render(<BillingScreen />);await screen.findByText('DEV');fireEvent.press(screen.getByText('Выбрать тариф'))
 expect(alert.mock.calls[0][1]).toContain('Компенсация за текущий тариф: 100 ₽')
 ;(api.get as jest.Mock).mockResolvedValue({success:true,data:{...billing,currentTariff:next}})
 await act(async()=>{await alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.()});await screen.findByText(/подтверждено повторным чтением/)
 expect(api.post).toHaveBeenCalledTimes(1);expect(api.post).toHaveBeenCalledWith('/mobile/v1/billing',{tariffId:'next'},{skipRefresh:true});alert.mockRestore()
})
it('смена пользователя игнорирует поздний billing GET',async()=>{
 let finish:(value:unknown)=>void=()=>undefined;(api.get as jest.Mock).mockImplementationOnce(()=>new Promise(resolve=>finish=resolve))
 const screen=render(<BillingScreen />);mockUser={_id:'u2',tenantId:'t2',role:'dev'};screen.rerender(<BillingScreen />);await screen.findByText('DEV')
 await act(async()=>finish({success:true,data:{...billing,currentTariff:{...tariff,title:'OLD'}}}));expect(screen.queryByText('OLD')).toBeNull()
})

it('персональный BRO: планирование без немедленной оплаты и отмена перехода',async()=>{
 const proposal={...next,_id:'bro',title:'BRO',personalOffer:true}
 const active={...billing,account:{...billing.account,tariffActiveUntil:'2099-10-20T12:00:00Z'},tariffs:[proposal]}
 ;(api.get as jest.Mock).mockResolvedValue({success:true,data:active})
 const alert=jest.spyOn(Alert,'alert')
 const screen=render(<BillingScreen />)
 await screen.findByText('Персональное предложение')
 fireEvent.press(screen.getByText('Перейти после окончания текущего тарифа'))
 expect(api.post).not.toHaveBeenCalled()
 const pending={...active,pendingTariffChange:{tariffId:'bro',title:'BRO',startsAt:active.account.tariffActiveUntil}}
 ;(api.post as jest.Mock).mockResolvedValue({success:true})
 ;(api.get as jest.Mock).mockResolvedValue({success:true,data:pending})
 await act(async()=>{await alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.()})
 expect(api.post).toHaveBeenCalledWith('/billing/preferences',{action:'schedule',tariffId:'bro'},{skipRefresh:true})
 await screen.findByText('Отменить переход')
 fireEvent.press(screen.getByText('Отменить переход'))
 ;(api.get as jest.Mock).mockResolvedValue({success:true,data:active})
 await act(async()=>{await alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.()})
 expect(api.post).toHaveBeenLastCalledWith('/billing/preferences',{action:'cancel'},{skipRefresh:true})
 alert.mockRestore()
})

const quotes = {
  1: { ...next.change, months: 1, discountPercent: 0, quoteKey: 'month' },
  3: { ...next.change, months: 3, discountPercent: 0, chargeAmount: 1500, creditAmount: 0, balanceAfter: 3500, quoteKey: 'three' },
  6: { ...next.change, months: 6, discountPercent: 10, chargeAmount: 2700, balanceAfter: 2400, quoteKey: 'six' },
  12: { ...next.change, months: 12, discountPercent: 20, chargeAmount: 4800, balanceAfter: 300, quoteKey: 'year' },
}
const activeUntil = '2099-01-15T12:00:00Z'
const paid = {
  ...billing,
  account: { ...billing.account, tariffActiveUntil: activeUntil, balance: 5000, unlimited: false },
  currentTariff: { ...tariff, price: 250 },
  tariffDiscounts: { 3: 0, 6: 10, 12: 20 },
  tariffs: [{ ...next, quotes }],
}

const refund = { refundAmount: 330, bonusAmount: 50, manualAmount: 20 }
const subscription = {
  ownBalance: 4900, bonusBalance: 90, untrackedBalance: 10, prepaidAmount: 400, activeUntil,
  autoRenew: true, cancellation: { ...refund, quoteKey: 'refund' },
}
const upgrade = {
  upgrade: true, chargeAmount: 534, creditAmount: 400, balanceAfter: 4866,
  missingAmount: 0, quoteKey: 'upgrade', activeUntil,
}
const subscribed = { ...paid, subscription, tariffs: [{ ...next, quotes, upgrade }] }
const showBilling = (data: unknown) => (api.get as jest.Mock).mockResolvedValue({ success: true, data })

describe('Управление оплаченной подпиской', () => {
  afterEach(() => jest.restoreAllMocks())

  it.each(['light', 'dark'] as const)('%s: повышение сохраняет срок, скидки и отложенный переход', async (mode) => {
    const alert = jest.spyOn(Alert, 'alert')
    showBilling({ ...subscribed, pendingTariffChange: { tariffId: 'old', title: 'Другой', startsAt: activeUntil } })
    const screen = render(<ThemeProvider forcedMode={mode} storage={null}><BillingScreen /></ThemeProvider>)
    fireEvent.press(await screen.findByText('Повысить тариф'))
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.queryByText('Отключить автопродление')).toBeNull()
    expect(screen.getByText('Зачтём по цене покупки 400 ₽')).toBeTruthy()
    const summary = alert.mock.calls.at(-1)?.[1]
    expect(summary).toContain('Доплата до 15.01.2099 — 134 ₽')
    expect(summary).toContain('скидки каждого периода')
    expect(summary).toContain('Запланированный переход на «Другой» сохранится')
    expect(summary).not.toContain('Новый срок')
    expect(api.post).not.toHaveBeenCalled()
    showBilling({ ...subscribed, currentTariff: next })
    await act(async () => { alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.() })
    await screen.findByText('Тариф «Платный» подключён до 15.01.2099')
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(api.post).toHaveBeenCalledWith('/mobile/v1/billing', { tariffId: 'next', upgrade: true, quoteKey: 'upgrade' }, { skipRefresh: true })
  })

  it('продление своего тарифа доступно на 3, 6 или 12 месяцев, другой тариф без расчёта повышения можно только отложить', async () => {
    showBilling({ ...subscribed, currentTariff: next, tariffs: [{ ...next, quotes }, { ...paid.currentTariff, quotes }] })
    const screen = render(<BillingScreen />)
    await screen.findByText('Продлить на 3 месяца')
    expect(screen.getAllByRole('radio')).toHaveLength(3)
    fireEvent.press(screen.getByRole('radio', { name: '6 месяцев, скидка 10%' }))
    expect(screen.getByText('Продлить на 6 месяцев')).toBeTruthy()
    expect(screen.queryByText('Выбрать тариф')).toBeNull()
    expect(screen.getByText('Перейти после окончания текущего тарифа')).toBeTruthy()
    fireEvent.press(screen.getByRole('radio', { name: '12 месяцев, скидка 20%' }))
    expect(screen.getByText('Продлить на 12 месяцев')).toBeTruthy()
  })

  it('с прежним сервером предлагает только доступное досрочное продление на 6 или 12 месяцев', async () => {
    const previous = {
      ...next, allowedMonths: [1, 6, 12],
      quotes: { 1: { ...quotes[1], blockedReason: 'Этот тариф уже подключён' }, 6: quotes[6], 12: quotes[12] },
    }
    showBilling({ ...subscribed, tariffDiscounts: { 6: 10, 12: 20 }, currentTariff: previous, tariffs: [previous] })
    const screen = render(<BillingScreen />)
    await screen.findByText('Продлить на 6 месяцев')
    expect(screen.getAllByRole('radio')).toHaveLength(2)
    expect(screen.queryByRole('radio', { name: '3 месяца' })).toBeNull()
  })

  it('когда тариф исключает только 3 месяца, предлагает разрешённое продление на месяц', async () => {
    const limited = { ...next, allowedMonths: [1, 6, 12], quotes }
    showBilling({ ...subscribed, currentTariff: limited, tariffs: [limited] })
    const screen = render(<BillingScreen />)
    await screen.findByText('Продлить на 1 месяц')
    expect(screen.getAllByRole('radio')).toHaveLength(3)
    expect(screen.queryByRole('radio', { name: '3 месяца' })).toBeNull()
  })

  it('можно отключить и снова включить автопродление без завершения подписки', async () => {
    const alert = jest.spyOn(Alert, 'alert')
    showBilling(subscribed)
    const screen = render(<BillingScreen />)
    fireEvent.press(await screen.findByText('Отключить автопродление'))
    expect(alert.mock.calls.at(-1)?.[1]).toContain('подключится бесплатный тариф')
    expect(api.post).not.toHaveBeenCalled()
    showBilling({ ...subscribed, subscription: { ...subscription, autoRenew: false } })
    await act(async () => { alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.() })
    fireEvent.press(await screen.findByText('Включить автопродление'))
    expect(api.post).toHaveBeenCalledWith('/billing/preferences', { action: 'autoRenew', enabled: false }, { skipRefresh: true })
    showBilling(subscribed)
    await act(async () => { alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.() })
    await screen.findByText('Автопродление включено.')
    expect(api.post).toHaveBeenLastCalledWith('/billing/preferences', { action: 'autoRenew', enabled: true }, { skipRefresh: true })
  })

  it('предупреждает об отключении доступа и показывает три суммы до подтверждения возврата', async () => {
    const alert = jest.spyOn(Alert, 'alert')
    showBilling(subscribed)
    const screen = render(<BillingScreen />)
    fireEvent.press(await screen.findByText('Завершить подписку досрочно'))
    for (const label of ['Собственные средства', 'Бонусы', 'Без подтверждённого источника', 'Остаток предоплаты']) {
      expect(screen.getByText(label)).toBeTruthy()
    }
    const summary = alert.mock.calls.at(-1)?.[1]
    expect(summary).toContain('Платные функции отключатся сразу')
    expect(summary).toContain('На исходные способы оплаты — 330 ₽')
    expect(summary).toContain('Бонусами на баланс — 50 ₽')
    expect(summary).toContain('Сумма для ручной проверки — 20 ₽')
    expect(api.post).not.toHaveBeenCalled()
    showBilling({ ...billing, subscription: { ...subscription, activeUntil: null, lastCancellation: { ...refund, status: 'requested' } } })
    ;(api.post as jest.Mock).mockRejectedValue(new Error('lost'))
    await act(async () => { alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.() })
    await screen.findByText(/Заявка на возврат принята/)
    expect(screen.queryByText('Завершить подписку досрочно')).toBeNull()
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(api.post).toHaveBeenCalledWith('/billing/preferences', { action: 'terminate', quoteKey: 'refund' }, { skipRefresh: true })
    expect(api.get).toHaveBeenCalledWith('/mobile/v1/auth/me')
  })

  it('при устаревшем расчёте перечитывает данные и не отправляет повторный запрос во время проверки возврата', async () => {
    const alert = jest.spyOn(Alert, 'alert')
    showBilling(subscribed)
    const screen = render(<BillingScreen />)
    fireEvent.press(await screen.findByText('Завершить подписку досрочно'))
    showBilling({ ...subscribed, subscription: { ...subscription, lastCancellation: { ...refund, status: 'review' } } })
    ;(api.post as jest.Mock).mockRejectedValue(new ApiError('Цена изменилась', 409))
    await act(async () => { alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.() })
    await screen.findByText(/Возврат на ручной проверке/)
    expect(screen.getByText(/Проверьте обновлённый расчёт/)).toBeTruthy()
    expect(screen.queryByText('Завершить подписку досрочно')).toBeNull()
    expect(api.post).toHaveBeenCalledTimes(1)
  })
})

describe('Разрешённые сроки тарифа', () => {
  afterEach(() => jest.restoreAllMocks())
  const half = { ...quotes[6], creditAmount: 0 }
  const special = { ...next, personalOffer: true, allowedMonths: [6], quotes: { 6: half } }

  it('тариф только на 3 месяца продлевается со скидкой без автоматического списания', async () => {
    const alert = jest.spyOn(Alert, 'alert')
    const quarter = { ...next, allowedMonths: [3], quotes: {
      3: { ...quotes[3], current: true, discountPercent: 5, chargeAmount: 1425, balanceAfter: 3575 },
    } }
    const initial = { ...subscribed, currentTariff: quarter, tariffs: [quarter],
      subscription: { ...subscription, autoRenewAvailable: false, autoRenew: false } }
    showBilling(initial)
    const screen = render(<BillingScreen />)
    await screen.findByText('За 3 месяца со скидкой 5% — 1 425 ₽')
    expect(screen.getByText('Оплата за 3 месяца')).toBeTruthy()
    expect(screen.queryByRole('radio')).toBeNull()
    fireEvent.press(screen.getByText('Продлить на 3 месяца'))
    expect(alert.mock.calls.at(-1)?.[1]).toContain('Автоматического списания не будет.')
    expect(api.post).not.toHaveBeenCalled()
    showBilling({ ...initial, account: { ...initial.account, tariffActiveUntil: '2099-04-15T12:00:00Z' } })
    await act(async () => { alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.() })
    expect(api.post).toHaveBeenCalledWith('/mobile/v1/billing',
      { tariffId: 'next', months: 3, quoteKey: 'three' }, { skipRefresh: true })
    await screen.findByText('Тариф «Платный» продлён до 15.04.2099')
  })

  it.each(['light', 'dark'] as const)('%s: единственный срок с полной ценой без помесячного списания', async (mode) => {
    const alert = jest.spyOn(Alert, 'alert')
    showBilling({ ...billing, tariffs: [special] })
    const screen = render(<ThemeProvider forcedMode={mode} storage={null}><BillingScreen /></ThemeProvider>)
    await screen.findByText('За 6 месяцев со скидкой 10% — 2 700 ₽')
    expect(screen.getByText('Оплата за 6 месяцев')).toBeTruthy()
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.queryByText('500 ₽/мес')).toBeNull()
    expect(screen.queryByText(/ежемесячно/)).toBeNull()
    fireEvent.press(screen.getByText('Выбрать тариф'))
    expect(alert.mock.calls.at(-1)?.[1]).toContain('Продлить тариф можно только вручную')
    expect(api.post).not.toHaveBeenCalled()
    showBilling({ ...subscribed, currentTariff: special, tariffs: [special] })
    await act(async () => { alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.() })
    expect(api.post).toHaveBeenCalledWith('/mobile/v1/billing',
      { tariffId: 'next', months: 6, quoteKey: 'six' }, { skipRefresh: true })
  })

  it('показывает только разрешённые варианты и меняет выбор после обновления условий', async () => {
    const alert = jest.spyOn(Alert, 'alert')
    showBilling({ ...billing, tariffs: [{ ...next, allowedMonths: [6, 12], quotes }] })
    const screen = render(<BillingScreen />)
    await screen.findByText('За 6 месяцев со скидкой 10% — 2 700 ₽')
    expect(screen.getAllByRole('radio')).toHaveLength(2)
    expect(screen.queryByRole('radio', { name: '1 месяц' })).toBeNull()
    fireEvent.press(screen.getByRole('radio', { name: '12 месяцев, скидка 20%' }))
    fireEvent.press(screen.getByText('Выбрать тариф'))
    const changed = new ApiError('Срок изменился', 409)
    changed.code = 'TARIFF_QUOTE_CHANGED'
    ;(api.post as jest.Mock).mockRejectedValue(changed)
    showBilling({ ...billing, tariffs: [special] })
    await act(async () => { alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.() })
    await screen.findByText(/Проверьте обновлённый расчёт/)
    expect(screen.getByText('За 6 месяцев со скидкой 10% — 2 700 ₽')).toBeTruthy()
    expect(screen.queryByRole('radio')).toBeNull()
    expect(api.post).toHaveBeenCalledTimes(1)
  })

  it('тариф без месяца нельзя подключить на остаток или запланировать на месяц', async () => {
    showBilling({ ...subscribed, tariffs: [{ ...special, upgrade }] })
    const screen = render(<BillingScreen />)
    await screen.findByText('Купить этот тариф можно после окончания текущей подписки.')
    expect(screen.getByText('За 6 месяцев со скидкой 10% — 2 700 ₽')).toBeTruthy()
    expect(screen.queryByText('Повысить тариф')).toBeNull()
    expect(screen.queryByText('Перейти после окончания текущего тарифа')).toBeNull()
    expect(screen.queryByText('Выбрать тариф')).toBeNull()
  })

  it('при несовместимом сроке повышения можно запланировать разрешённый месяц', async () => {
    showBilling({ ...subscribed, tariffs: [{ ...next, allowedMonths: [1, 6], quotes }] })
    const screen = render(<BillingScreen />)
    await screen.findByText('Сменить тариф можно по окончании оплаченного срока.')
    expect(screen.queryByText('Повысить тариф')).toBeNull()
    expect(screen.getByText('Перейти после окончания текущего тарифа')).toBeTruthy()
  })

  it('текущую подписку можно продлить только вручную на единственный срок', async () => {
    showBilling({ ...subscribed, currentTariff: special, tariffs: [special],
      subscription: { ...subscription, autoRenewAvailable: false, autoRenew: false } })
    const screen = render(<BillingScreen />)
    await screen.findByText('Продлить на 6 месяцев')
    expect(screen.queryByText('Включить автопродление')).toBeNull()
    expect(screen.queryByText('Продлить на 12 месяцев')).toBeNull()
    expect(screen.getByText('Завершить подписку досрочно')).toBeTruthy()
  })

  it('тариф с единственным месячным сроком можно продлить по ключу сервера', async () => {
    const alert = jest.spyOn(Alert, 'alert')
    const onlyMonth = { ...next, allowedMonths: [1], quotes: { 1: { ...quotes[1], current: true, creditAmount: 0 } } }
    const initial = { ...subscribed, currentTariff: onlyMonth, tariffs: [onlyMonth] }
    showBilling(initial)
    const screen = render(<BillingScreen />)
    fireEvent.press(await screen.findByText('Продлить на 1 месяц'))
    showBilling({ ...initial, account: { ...initial.account, tariffActiveUntil: '2099-02-15T12:00:00Z' } })
    await act(async () => { alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.() })
    expect(api.post).toHaveBeenCalledWith('/mobile/v1/billing',
      { tariffId: 'next', months: 1, quoteKey: 'month' }, { skipRefresh: true })
  })

  it('не использует старую месячную заявку при отсутствии расчёта спецтарифа', async () => {
    showBilling({ ...billing, tariffs: [{ ...special, quotes: undefined }] })
    const screen = render(<BillingScreen />)
    await screen.findByText(/Расчёт недоступен/)
    expect(screen.queryByText('Выбрать тариф')).toBeNull()
    expect(api.post).not.toHaveBeenCalled()
  })
})

describe('Оплата периода с баланса', () => {
  afterEach(() => jest.restoreAllMocks())

  it.each(['light', 'dark'] as const)('%s: покупка на 3 месяца по расчёту сервера без скидки', async (mode) => {
    const alert = jest.spyOn(Alert, 'alert')
    showBilling({ ...paid, tariffs: [{ ...next, allowedMonths: [1, 3, 6, 12], quotes }] })
    const screen = render(<ThemeProvider forcedMode={mode} storage={null}><BillingScreen /></ThemeProvider>)
    fireEvent.press(await screen.findByRole('radio', { name: '3 месяца' }))
    expect(screen.getAllByRole('radio')).toHaveLength(4)
    expect(screen.getByText('За 3 месяца — 1 500 ₽')).toBeTruthy()
    expect(screen.getByText('После оплаты на балансе останется 3 500 ₽')).toBeTruthy()
    fireEvent.press(screen.getByText('Выбрать тариф'))
    expect(alert.mock.calls.at(-1)?.[1]?.replace(/\s/g, ' ')).toContain('За 3 месяца — 1 500 ₽')
    expect(api.post).not.toHaveBeenCalled()
    showBilling({ ...paid, currentTariff: next })
    await act(async () => { alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.() })
    await screen.findByText('Тариф «Платный» подключён')
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(api.post).toHaveBeenCalledWith('/mobile/v1/billing',
      { tariffId: 'next', months: 3, quoteKey: 'three' }, { skipRefresh: true })
  })

  it.each(['light', 'dark'] as const)('%s: показывает расчёт сервера и отправляет выбранный срок после подтверждения', async (mode) => {
    const alert = jest.spyOn(Alert, 'alert')
    ;(api.get as jest.Mock).mockResolvedValue({ success: true, data: paid })
    const screen = render(<ThemeProvider forcedMode={mode} storage={null}><BillingScreen /></ThemeProvider>)
    fireEvent.press(await screen.findByRole('radio', { name: '6 месяцев, скидка 10%' }))
    expect(screen.getByText('За 6 месяцев со скидкой 10% — 2 700 ₽')).toBeTruthy()
    fireEvent.press(screen.getByRole('radio', { name: '12 месяцев, скидка 20%' }))
    expect(screen.getByText('За 12 месяцев со скидкой 20% — 4 800 ₽')).toBeTruthy()
    expect(screen.getByText('После оплаты на балансе останется 300 ₽')).toBeTruthy()
    fireEvent.press(screen.getByText('Выбрать тариф'))
    const details = alert.mock.calls.at(-1)?.[1]?.replace(/\s/g, ' ')
    expect(details).toContain('4 800 ₽')
    expect(details).toContain('Компенсация за текущий тариф: 100 ₽')
    expect(details).toContain('ежемесячно')
    expect(api.post).not.toHaveBeenCalled()
    ;(api.get as jest.Mock).mockResolvedValue({ success: true, data: { ...paid, currentTariff: next } })
    await act(async () => { alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.() })
    await screen.findByText('Тариф «Платный» подключён')
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(api.post).toHaveBeenCalledWith('/mobile/v1/billing', { tariffId: 'next', months: 12, quoteKey: 'year' }, { skipRefresh: true })
  })

  it.each([true, false])('продление после потери ответа проверяет новую дату — срок вырос %s', async (extended) => {
    const alert = jest.spyOn(Alert, 'alert')
    const renewal = {
      ...paid,
      currentTariff: next,
      tariffs: [{ ...next, quotes: { ...quotes, 6: { ...quotes[6], current: true, creditAmount: 0 } } }],
      pendingTariffChange: { tariffId: 'old', title: 'Другой', startsAt: activeUntil },
    }
    ;(api.get as jest.Mock).mockResolvedValue({ success: true, data: renewal })
    ;(api.post as jest.Mock).mockRejectedValue(new Error('lost'))
    const screen = render(<BillingScreen />)
    fireEvent.press(await screen.findByRole('radio', { name: '6 месяцев, скидка 10%' }))
    fireEvent.press(screen.getByText('Продлить на 6 месяцев'))
    expect(alert.mock.calls.at(-1)?.[1]).toContain('Запланированный переход на «Другой» отменится')
    if (extended) {
      ;(api.get as jest.Mock).mockResolvedValue({ success: true, data: {
        ...renewal, account: { ...renewal.account, tariffActiveUntil: '2099-07-15T12:00:00Z' },
      } })
    }
    await act(async () => { alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.() })
    await screen.findByText(extended ? /продлён.*подтверждено/ : /Результат не подтверждён/)
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(api.post).toHaveBeenCalledWith('/mobile/v1/billing', { tariffId: 'next', months: 6, quoteKey: 'six' }, { skipRefresh: true })
  })

  it('при устаревшей цене обновляет расчёт без повторного списания', async () => {
    const alert = jest.spyOn(Alert, 'alert')
    ;(api.get as jest.Mock).mockResolvedValue({ success: true, data: paid })
    const screen = render(<BillingScreen />)
    fireEvent.press(await screen.findByRole('radio', { name: '6 месяцев, скидка 10%' }))
    fireEvent.press(screen.getByText('Выбрать тариф'))
    const changed = new ApiError('Цена изменилась', 409)
    changed.code = 'TARIFF_QUOTE_CHANGED'
    ;(api.post as jest.Mock).mockRejectedValue(changed)
    ;(api.get as jest.Mock).mockResolvedValue({ success: true, data: {
      ...paid, tariffs: [{ ...next, quotes: { ...quotes, 6: { ...quotes[6], quoteKey: 'new', chargeAmount: 2880 } } }],
    } })
    await act(async () => { alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.() })
    await screen.findByText(/Проверьте обновлённый расчёт/)
    expect(screen.getByText('За 6 месяцев со скидкой 10% — 2 880 ₽')).toBeTruthy()
    expect(api.post).toHaveBeenCalledTimes(1)
  })

  it('нельзя перейти сразу на тариф дешевле, можно запланировать на конец срока', async () => {
    const alert = jest.spyOn(Alert, 'alert')
    const blockedReason = 'Сейчас можно перейти только на более дорогой тариф'
    ;(api.get as jest.Mock).mockResolvedValue({ success: true, data: {
      ...paid, tariffs: [{ ...next, quotes: { ...quotes, 12: { ...quotes[12], blockedReason, missingAmount: 900 } } }],
    } })
    const screen = render(<BillingScreen />)
    fireEvent.press(await screen.findByRole('radio', { name: '12 месяцев, скидка 20%' }))
    expect(screen.getByText(blockedReason)).toBeTruthy()
    fireEvent.press(screen.getByText('Выбрать тариф'))
    expect(alert).not.toHaveBeenCalled()
    fireEvent.press(screen.getByText('Перейти после окончания текущего тарифа'))
    expect(alert.mock.calls.at(-1)?.[1]).toContain('на один месяц')
    expect(api.post).not.toHaveBeenCalled()
  })

  it('для бесплатного тарифа доступна только месячная заявка без выбора срока', async () => {
    const alert = jest.spyOn(Alert, 'alert')
    const free = { ...tariff, _id: 'free', title: 'Бесплатный' }
    const quote = { ...quotes[1], quoteKey: 'free-month', creditAmount: 0, chargeAmount: 0 }
    ;(api.get as jest.Mock).mockResolvedValue({ success: true, data: {
      ...billing, tariffs: [{ ...free, quotes: { 1: quote } }],
    } })
    const screen = render(<BillingScreen />)
    fireEvent.press(await screen.findByText('Выбрать тариф'))
    expect(screen.queryByRole('radio')).toBeNull()
    expect(alert.mock.calls.at(-1)?.[1]).toContain('Переход бесплатный')
    ;(api.get as jest.Mock).mockResolvedValue({ success: true, data: { ...billing, currentTariff: free } })
    await act(async () => { alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.() })
    expect(api.post).toHaveBeenCalledWith('/mobile/v1/billing', { tariffId: 'free', months: 1, quoteKey: 'free-month' }, { skipRefresh: true })
  })

  it.each([[40, 100], [150.4, 151]])('при нехватке %s ₽ отдельно подтверждает пополнение на %s ₽', async (missingAmount, amount) => {
    const alert = jest.spyOn(Alert, 'alert')
    ;(api.get as jest.Mock).mockResolvedValue({ success: true, data: {
      ...paid, tariffs: [{ ...next, quotes: { ...quotes, 6: { ...quotes[6], missingAmount } } }],
    } })
    ;(api.post as jest.Mock).mockResolvedValue({ success: true, data: { paymentId: 'p1', confirmationUrl: 'https://pay.test/confirm' } })
    const screen = render(<BillingScreen />)
    fireEvent.press(await screen.findByRole('radio', { name: '6 месяцев, скидка 10%' }))
    fireEvent.press(screen.getByText(`Пополнить на ${amount} ₽`))
    expect(api.post).not.toHaveBeenCalled()
    expect(alert.mock.calls.at(-1)?.[1]).toContain('отдельно подтвердите покупку')
    await act(async () => { alert.mock.calls.at(-1)?.[2]?.[1]?.onPress?.() })
    await screen.findByText('Проверьте статус платежа после оплаты')
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(api.post).toHaveBeenCalledWith('/mobile/v1/billing/topup', { amount }, { skipRefresh: true })
    ;(api.post as jest.Mock).mockResolvedValue({ success: true, data: { paymentStatus: 'succeeded' } })
    ;(api.get as jest.Mock).mockResolvedValue({ success: true, data: paid })
    fireEvent.press(screen.getByText('Проверить пополнение'))
    await screen.findByText('Платёж подтверждён')
    expect(screen.getByText('За 6 месяцев со скидкой 10% — 2 700 ₽')).toBeTruthy()
    expect(screen.getByText('Выбрать тариф')).toBeTruthy()
    expect(api.post).toHaveBeenCalledTimes(2)
    expect(api.post).toHaveBeenLastCalledWith('/mobile/v1/billing/topup/p1/sync', undefined, { skipRefresh: true })
  })
})
