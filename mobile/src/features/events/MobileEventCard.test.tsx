import React from 'react'
import { AppState, Linking } from 'react-native'
import { act, fireEvent, render, within } from '@testing-library/react-native'
import { buildEventCalendarOccurrences } from './calendar'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { router } from 'expo-router'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import { darkPalette, lightPalette } from '../../shared/ui/theme'
import { getQuickContactActions } from '../../shared/ui/QuickContacts'
import type { Client } from '../../shared/domain/types'
import { MobileEventCard } from './MobileEventCard'
import { visibleServiceCount } from './EventServiceLine'
import type { ListEvent } from './filters'

jest.mock('../reviews/hooks', () => ({ useReviewStatuses: () => ({ data: {}, isPending: false }) }))
jest.mock('../../shared/api/client', () => ({ api: { get: jest.fn() } }))
jest.mock('../../shared/storage/cache', () => ({ listCachedEntities: jest.fn(), upsertEntities: jest.fn() }))
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon', FontAwesome5: 'BrandIcon' }))
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }))
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }) }))
const client: Client = { _id: 'local-client', firstName: 'Анна', phone: '79990000000', whatsapp: '79990000000', telegram: '@anna', vk: 'anna', email: 'a@example.test' }
const event: ListEvent = { _id: 'local-event', status: 'active', eventType: 'Очень длинное название '.repeat(10), isByContract: true, calendarImportChecked: true, address: { town: 'Красноярск' } }
const stopPropagation = jest.fn()
const press = (node: Parameters<typeof fireEvent.press>[0]) => fireEvent.press(node, { stopPropagation })
const withQueries = (children: React.ReactElement) =>
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })}>{children}</QueryClientProvider>
const setup = (values: Partial<ListEvent> = {}, props = {}, dark = false) => {
  const onPress = jest.fn()
  const screen = render(withQueries(<ThemeProvider storage={null} forcedMode={dark ? 'dark' : 'light'}>
    <MobileEventCard event={{ ...event, ...values }} services={[]} transactions={[]} client={client} testID="card" onPress={onPress} {...props} />
  </ThemeProvider>))
  return { ...screen, onPress }
}
beforeEach(() => { jest.clearAllMocks(); jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined) })
afterEach(() => jest.restoreAllMocks())
it.each([false, true])('вложенное событие меняется без перезагрузки, календарь хранит историю, тёмная тема: %s', dark => {
  const start = new Date(2026, 9, 1, 12, 0, 17).getTime()
  jest.useFakeTimers().setSystemTime(start - 900001)
  const state = jest.spyOn(AppState, 'addEventListener')
  const palette = dark ? darkPalette : lightPalette
  const work: ListEvent = { ...event, additionalEvents: [
    { kind: 'event', title: 'Монтаж', date: new Date(start).toISOString(), dateEnd: new Date(start + 45000).toISOString() },
    { title: 'Звонок', date: new Date(start + 120000).toISOString() },
  ] }
  const card = setup(work, {}, dark)
  const calendar = setup(work, { occurrence: buildEventCalendarOccurrences([work])[0] }, dark)
  const tick = (ms: number) => act(() => { jest.advanceTimersByTime(ms) })
  try {
    expect(card.getByText('Монтаж')).toHaveStyle({ color: palette.notice.info.text })
    expect(card.getByText(/12:00/)).toBeTruthy()
    expect(card.getByText('+1')).toBeTruthy()
    tick(1)
    expect(card.getByText('Через 15 мин')).toHaveStyle({ color: palette.notice.warning.text })
    tick(59999)
    expect(card.getByText('Через 15 мин')).toBeTruthy()
    tick(1)
    expect(card.getByText('Через 14 мин')).toBeTruthy()
    tick(840000)
    expect(card.getByText('Сейчас')).toHaveStyle({ color: palette.notice.success.text })
    tick(44999)
    expect(card.getByText('Сейчас')).toBeTruthy()
    tick(1)
    expect(card.queryByText('Монтаж')).toBeNull()
    expect(card.queryByText('+1')).toBeNull()
    expect(card.getByText('Звонок')).toBeTruthy()
    expect(calendar.getByText('Монтаж')).toHaveStyle({ color: palette.notice.neutral.text })
    const listeners = state.mock.calls.filter(([type]) => type === 'change')
    expect(listeners).toHaveLength(1)
    act(() => { listeners[0][1]('background'); jest.setSystemTime(start); listeners[0][1]('active') })
    expect(card.getByText('Сейчас')).toBeTruthy()
  } finally {
    card.unmount(); calendar.unmount(); jest.useRealTimers()
  }
})
it('резервирует место для счётчика целых услуг, скрывает ровно остаток', () => {
  const widths = [50, 42, 75]
  expect(visibleServiceCount(13, widths, 10, 20)).toBe(0)
  expect(visibleServiceCount(121, widths, 10, 20)).toBe(1)
  expect(visibleServiceCount(122, widths, 10, 20)).toBe(2)
  expect(visibleServiceCount(187, widths, 10, 20)).toBe(3)
})

it.each([false, true])('важное и комментарий открываются независимо, без перехода в заказ, dark=%s', dark => {
  const importantNote = 'Обязательно согласовать звук. '.repeat(11).trim()
  const screen = setup({ importantNote, description: '<p>Комментарий к заказу</p>' }, {}, dark)
  const preview = screen.getByTestId('event-important-preview')
  expect(within(preview).getByText(importantNote).props.numberOfLines).toBe(2)
  expect(preview).toHaveStyle({ backgroundColor: (dark ? darkPalette : lightPalette).rowSelected })
  press(preview)
  expect(screen.getByText('Важно')).toBeTruthy()
  expect(screen.getAllByText(importantNote).some(node => node.props.selectable && !node.props.numberOfLines)).toBe(true)
  fireEvent.press(screen.getByLabelText('Закрыть'))
  press(screen.getByLabelText('Открыть комментарий'))
  expect(screen.getByText('Комментарий к заказу')).toBeTruthy()
  expect(screen.queryByText('Важно')).toBeNull()
  expect(screen.onPress).not.toHaveBeenCalled()
})
it('не создаёт место для пустого важного и пустого HTML-комментария', () => {
  const screen = setup({ importantNote: '   ', description: '<p><br></p>' })
  expect(screen.queryByTestId('event-important-preview')).toBeNull()
  expect(screen.queryByLabelText('Открыть комментарий')).toBeNull()
  expect(screen.getByTestId('card-shell')).toHaveStyle({ minHeight: 184 })
})
it('счётчик открывает все услуги внутри карточки и закрывается без перехода к заказу', () => {
  const screen = setup({}, { services: [{ _id: 's1', title: 'Ведущий' }, { _id: 's2', title: 'Музыка' }] })
  const row = screen.getByTestId('event-service-row')
  fireEvent(row, 'layout', { nativeEvent: { layout: { width: 110 } } })
  const probes = screen.getAllByTestId('event-service-width', { includeHiddenElements: true })
  expect(probes).toHaveLength(4)
  probes.forEach((probe, i) => {
    fireEvent(probe, 'layout', { nativeEvent: { layout: { width: [58, 60, 12, 16][i] } } })
  })
  press(screen.getByLabelText('Все услуги, скрыто 1 из 2'))
  expect(screen.getByText('Услуги')).toBeTruthy()
  expect(screen.getByText('Музыка')).toBeTruthy()
  fireEvent.press(screen.getByLabelText('Закрыть'))
  expect(screen.queryByText('Услуги')).toBeNull()
  expect(screen.onPress).not.toHaveBeenCalled()
})
it('влево открывает редактор, вправо только выбор статуса, без нажатия самой карточки', () => {
  const screen = setup()
  const target = screen.getByTestId('swipe-card')
  const swipe = (pageX: number) => {
    const point = { identifier: 'finger', pageY: 100, touches: [{}] }
    fireEvent(target, 'touchStart', { nativeEvent: { ...point, pageX: 150 } })
    fireEvent(target, 'responderGrant', { nativeEvent: { ...point, pageX } })
    fireEvent(target, 'responderRelease', { nativeEvent: { ...point, pageX, touches: [] } })
  }
  swipe(70)
  expect(router.push).toHaveBeenCalledWith('/events/edit/local-event')
  swipe(230)
  expect(screen.getByText('Изменить статус')).toBeTruthy()
  expect(router.push).toHaveBeenCalledTimes(1)
  expect(screen.onPress).not.toHaveBeenCalled()
})
it.each([false, true])('three rows, 58dp date and continuous dividers in dark=%s', (dark) => {
  const screen = setup({}, {}, dark)
  const palette = dark ? darkPalette : lightPalette
  expect(screen.getByTestId('card-shell')).toHaveStyle({ minHeight: 184, borderRadius: 14, backgroundColor: palette.surface })
  expect(screen.getByTestId('card-date')).toHaveStyle({ width: 58, borderRightWidth: 1, borderColor: palette.border })
  expect(screen.getByTestId('card-footer')).toHaveStyle({ borderTopWidth: 1, minHeight: 44 })
  expect(screen.getByText(/Очень длинное название/).props.numberOfLines).toBe(1)
  expect(screen.getByText('Услуга не указана')).toBeTruthy()
  expect(screen.getAllByLabelText('По договору')).toHaveLength(1)
  expect(screen.queryByText('По договору')).toBeNull()
})

it.each([false, true])('имя клиента занимает свободное место слева и открывает только клиента, dark=%s', (dark) => {
  const screen = setup({}, {}, dark)
  const footer = within(screen.getByTestId('card-footer'))
  const identity = footer.getByRole('button', { name: 'Клиент: Анна' })
  expect(identity).toHaveStyle({ flex: 1, minWidth: 0, minHeight: 44 })
  expect(footer.queryByLabelText('Открыть клиента')).toBeNull()
  expect(footer.queryByText('›')).toBeNull()
  press(footer.getByText('Анна'))
  expect(stopPropagation).toHaveBeenCalledTimes(1)
  expect(router.push).toHaveBeenCalledWith('/clients/local-client')
  expect(screen.onPress).not.toHaveBeenCalled()
})

it('overflow and contacts do not open the card; local ID routes to existing editor', () => {
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
  const screen = setup()
  press(screen.getByLabelText('Позвонить'))
  expect(Linking.openURL).toHaveBeenCalledWith('tel:79990000000')
  expect(screen.onPress).not.toHaveBeenCalled()
  press(screen.getByTestId('card-overflow'))
  expect(screen.getByTestId('card-overflow')).toHaveStyle({ width: 48, height: 48 })
  fireEvent.press(screen.getByText('Редактировать'))
  expect(router.push).toHaveBeenCalledWith('/events/edit/local-event')
  expect(screen.onPress).not.toHaveBeenCalled()
  fireEvent.press(screen.getByTestId('card'))
  expect(screen.onPress).toHaveBeenCalledTimes(1)
})
it('zero, one and many contact actions; additional contacts expand names, comments and actions', () => {
  expect(getQuickContactActions()).toEqual([])
  expect(getQuickContactActions({ _id: 'x' })).toEqual([])
  expect(getQuickContactActions({ _id: 'x', phone: '123', whatsappPhoneUnavailable: true, telegramPhoneUnavailable: true })).toHaveLength(1)
  expect(getQuickContactActions(client)).toHaveLength(6)
  const screen = setup({ otherContacts: [{ clientId: client._id, comment: 'Организатор на площадке' }, { clientId: 'deleted', comment: 'Старый контакт' }] }, { clientsById: new Map([[client._id, client]]) })
  press(screen.getByLabelText('Дополнительные контакты: 2'))
  expect(screen.getByText('Организатор на площадке')).toBeTruthy()
  expect(screen.getByText('Контакт недоступен')).toBeTruthy()
  expect(screen.getAllByLabelText('Telegram')).toHaveLength(2)
  expect(screen.onPress).not.toHaveBeenCalled()
  fireEvent.press(screen.getByText('Открыть клиента'))
  expect(router.push).toHaveBeenCalledWith('/clients/local-client')
})
it('shows all channels in overflow, closes by outside and opens chosen channel', () => {
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({ width: 320, height: 800, scale: 1, fontScale: 1 })
  const screen = setup()
  press(screen.getByLabelText('Все способы связи'))
  expect(screen.getByText('Электронная почта')).toBeTruthy()
  fireEvent.press(screen.getByText('Telegram'))
  expect(Linking.openURL).toHaveBeenCalledWith('https://t.me/anna')
  expect(screen.queryByText('Связаться с клиентом')).toBeNull()
  press(screen.getByTestId('card-overflow'))
  fireEvent.press(screen.getByTestId('quick-actions-outside', { includeHiddenElements: true }))
  expect(screen.queryByText('Редактировать')).toBeNull()
})
it.each(['draft', 'active', 'canceled', 'closed'] as const)('renders %s money semantics and missing client', (status) => {
  const screen = setup({ status }, { client: undefined })
  expect(screen.queryByText('Оплачено / договор')).toBeNull()
  if (status === 'closed') expect(screen.getByLabelText('Итог: 0 ₽')).toBeTruthy()
  else expect(screen.getByText('—')).toBeTruthy()
  expect(screen.getByText('Без даты')).toBeTruthy()
  expect(screen.getByText('-')).toBeTruthy()
  expect(screen.queryByLabelText('Позвонить')).toBeNull()
})
it('renders import/API/obligation indicators and map action', () => {
  const screen = setup({ importedFromFile: true, clientData: { createdViaApi: true, sourceLabel: 'Tilda' } }, {
    transactions: [{ _id: 'tx', eventId: event._id, type: 'income', amount: 1000, paymentMethod: 'obligation' }],
  })
  expect(screen.getByLabelText('Импорт не проверен')).toBeTruthy()
  expect(screen.getByText('Tilda')).toBeTruthy()
  expect(screen.getByText('Обязательство')).toBeTruthy()
  press(screen.getByRole('link'))
  expect(Linking.openURL).toHaveBeenCalledWith(`https://2gis.ru/search/${encodeURIComponent('Красноярск')}`)
  expect(screen.onPress).not.toHaveBeenCalled()
})
it('не относит обещание без привязки к показанной работе', () => {
  const screen = setup({}, { transactions: [{ _id: 'tx', type: 'income', amount: 1000, paymentMethod: 'obligation' }] })
  expect(screen.queryByText('Обязательство')).toBeNull()
})
it('syncing blocks tap, failed/conflict show explicit overlay and sync route', () => {
  const busy = setup({ syncStatus: 'syncing' })
  expect(busy.getByTestId('card-loading')).toBeTruthy()
  fireEvent.press(busy.getByTestId('card'))
  expect(busy.onPress).not.toHaveBeenCalled()
  busy.unmount()
  for (const syncStatus of ['failed', 'conflict'] as const) {
    const screen = setup({ syncStatus })
    press(screen.getByTestId('card-error'))
    expect(router.push).toHaveBeenCalledWith('/sync')
    expect(screen.onPress).not.toHaveBeenCalled()
    screen.unmount()
  }
})

describe('MobileEventCard', () => {
  it('показывает ключевые данные в иерархии PWA-карточки', () => {
    const onPress = jest.fn()
    const screen = render(withQueries(
      <MobileEventCard
        event={{
          _id: 'event-1',
          status: 'active',
          eventType: 'Свадьба',
          eventDate: '2099-07-25T18:00:00+07:00',
          clientId: 'client-1',
          servicesIds: ['service-1', 'service-2'],
          contractSum: 30_000,
          waitDeposit: true,
          depositExpectedAmount: 15_000,
          depositDueAt: '2020-07-20T10:00:00+07:00',
          address: { town: 'Красноярск', street: 'Мира', house: '10' },
        }}
        client={{ _id: 'client-1', firstName: 'Анна', secondName: 'Иванова' }}
        services={[
          { _id: 'service-1', title: 'Ведение' },
          { _id: 'service-2', title: 'Аппаратура' },
        ]}
        transactions={[
          {
            _id: 'transaction-1',
            eventId: 'event-1',
            type: 'income',
            category: 'client_payment',
            amount: 10_000,
          },
        ]}
        testID="event-card"
        onPress={onPress}
      />
    ))

    expect(screen.getByText('Свадьба')).toBeTruthy()
  expect(screen.getByText('Ведение • Аппаратура')).toBeTruthy()
    expect(screen.getByText('Анна Иванова')).toBeTruthy()
    expect(screen.getByText('Красноярск, Мира, д.10')).toBeTruthy()
    expect(screen.getByText(/Просрочен задаток:.*15.*000 ₽/)).toBeTruthy()
    expect(screen.getByText(/10.*000 \/\s*30.*000 ₽/)).toBeTruthy()

    fireEvent.press(screen.getByTestId('event-card'))
    expect(onPress).toHaveBeenCalledTimes(1)
  })
})

it.each([false, true])('без даты заявки оставляет только «Без даты», пустые суммы сохраняют прочерк: dark=%s', (dark) => {
  const screen = setup({ status: 'draft', address: undefined, isByContract: false }, { client: undefined }, dark)
  expect(screen.getByText('—')).toBeTruthy()
  expect(screen.getAllByText('-')).toHaveLength(2)
  expect(screen.getByText('Без даты')).toBeTruthy()
  expect(within(screen.getByTestId('card-date')).queryByText('Заявка')).toBeNull()
  expect(screen.queryByText('Адрес не указан')).toBeNull()
  expect(screen.queryByText('0 ₽')).toBeNull()
  expect(screen.queryByText('Оплачено / договор')).toBeNull()
  expect(screen.getByLabelText('Клиент не указан')).toBeTruthy()
  expect(screen.queryByTestId('card-reminder')).toBeNull()
})
it.each([false, true])('номер дня заявки отделён от даты проведения у отменённой работы, dark=%s', dark => {
  const screen = setup({ status: 'canceled', eventDate: null, requestCreatedAt: '2026-09-07', createdAt: '2026-04-03' }, {}, dark)
  const palette = dark ? darkPalette : lightPalette
  const column = within(screen.getByTestId('card-date'))
  expect(column.getByText('Без даты')).toHaveStyle({ color: palette.cardTitle })
  expect(column.getByText('Заявка')).toHaveStyle({ color: palette.cardMeta })
  expect(column.getByText('07.09.26')).toHaveStyle({ color: palette.cardMeta })
  expect(screen.getByTestId('card').props.accessibilityLabel).toContain('Отменено, Без даты, заявка от 07.09.26')
  expect(screen.queryByTestId('card-date-heading')).toBeNull()
})
it('если нет даты заявки, при отсутствии даты проведения показана дата создания', () => {
  const screen = setup({ createdAt: '2026-01-03T17:00:00' })
  expect(within(screen.getByTestId('card-date')).getByText('03.01.26')).toBeTruthy()
})
it('если указано только окончание, показывает срок с пометкой «До»', () => {
  const screen = setup({ status: 'canceled', dateEnd: '2026-03-12T20:00:00' })
  const column = within(screen.getByTestId('card-date'))
  expect(column.getByText('До')).toBeTruthy()
  expect(column.getByText('12')).toBeTruthy()
  expect(column.getByText('20:00')).toBeTruthy()
  expect(column.queryByText('Без даты')).toBeNull()
})
it.each([
  [0, 0, '—'], [0, 30000, '30 000 ₽'], [10000, 0, '10 000 ₽'],
  [30000, 30000, '30 000 ₽'], [10000, 30000, '10 000 / 30 000 ₽'],
])('финансы paid=%s contract=%s в одну строку', (paid, contractSum, expected) => {
  const screen = setup({ contractSum: Number(contractSum) }, { transactions: [{ _id: 'tx', eventId: event._id, amount: Number(paid), type: 'income' }] })
  expect(screen.getAllByText(String(expected)).length).toBeGreaterThan(0)
  expect(screen.queryByText('Оплачено / договор')).toBeNull()
})
it.each([false, true])('полосы draft/active/passed/closed/canceled независимы от view-chip: dark=%s', (dark) => {
  for (const [status, eventDate, marker] of [
    ['draft', undefined, '#f59e0b'], ['draft', '2099-10-09', '#f59e0b'], ['draft', '2020-10-09', '#f59e0b'],
    ['active', '2099-10-09', '#3b82f6'], ['active', '2020-10-09', '#9ca3af'],
    ['closed', '2020-10-09', '#10b981'], ['canceled', '2020-10-09', '#ef4444'],
  ] as const) {
    const screen = setup({ status, eventDate }, {}, dark)
    expect(screen.getByTestId('card-marker')).toHaveStyle({ backgroundColor: marker })
    expect(screen.queryByText('Дата прошла — уточните результат') !== null).toBe(status === 'draft' && eventDate === '2020-10-09')
    screen.unmount()
  }
})
it('адрес без ссылки, полное ФИО и компактный reminder с годом, действием и счётчиком', () => {
  const screen = setup({ address: { comment: 'У главного входа' }, additionalEvents: [
    { title: 'Связаться с клиентом', date: '2020-10-04T16:36:00' },
    { title: 'Отправить предложение', date: '2099-10-04T16:36:00' },
    { title: 'Выполнено', date: '2020-10-05T16:36:00', done: true },
    { title: 'Нет даты', date: null },
  ] }, { client: { ...client, thirdName: 'Ивановна' } })
  expect(screen.getByText('У главного входа')).toBeTruthy()
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.getByText('Анна Ивановна')).toBeTruthy()
  expect(screen.getByText('04.10.2020 16:36')).toBeTruthy()
  expect(screen.getByText('Связаться с клиентом')).toBeTruthy()
  expect(screen.getByText('+1')).toBeTruthy()
  expect(screen.getByTestId('card-reminder')).toHaveStyle({ borderWidth: 1, borderRadius: 8, alignSelf: 'flex-start', flexShrink: 1 })
})
it.each([false, true])('reminder использует временной статус темы: dark=%s', (dark) => {
  const screen = setup({ additionalEvents: [{ title: 'Позвонить', date: '2020-10-04T16:36:00' }] }, {}, dark)
  const palette = dark ? darkPalette : lightPalette
  expect(screen.getByTestId('card-reminder')).toHaveStyle({ backgroundColor: palette.status.overdue.background, borderColor: palette.status.overdue.border })
  expect(screen.getByText('Позвонить')).toHaveStyle({ color: palette.status.overdue.text })
})
it('дата — день недели и число в одной строке, месяц и время без точек', () => {
  const screen = setup({ eventDate: '2026-10-09T21:00:00', requestCreatedAt: '2026-09-07' })
  expect(screen.queryByText('Без даты')).toBeNull()
  expect(screen.queryByText('07.09.26')).toBeNull()
  expect(screen.getByText('ПТ')).toBeTruthy()
  expect(screen.getByText('09')).toBeTruthy()
  expect(screen.getByText('окт')).toBeTruthy()
  expect(screen.getByText('21:00')).toBeTruthy()
  const heading = screen.getByTestId('card-date-heading')
  expect(heading).toHaveStyle({ flexDirection: 'row' })
  expect(within(heading).getByText('ПТ')).toBeTruthy()
  expect(within(heading).getByText('09')).toBeTruthy()
})
it('как PWA скрывает город по умолчанию только в подписи и сохраняет адрес карты', () => {
  const screen = setup({ address: { town: 'Красноярск', street: 'Мира', house: '10' } }, { defaultTown: ' красноярск ' })
  expect(screen.getByText('Мира, д.10')).toBeTruthy()
  press(screen.getByRole('link'))
  expect(Linking.openURL).toHaveBeenCalledWith(`https://2gis.ru/search/${encodeURIComponent('Красноярск, Мира, 10')}`)
  expect(screen.onPress).not.toHaveBeenCalled()
})

it.each([false, true])('источники нейтральные, как StatusChip PWA, dark=%s', (dark) => {
  const palette = dark ? darkPalette : lightPalette
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({ width: 390, height: 800, scale: 1, fontScale: 1 })
  for (const sourceLabel of ['Cigam', 'Tilda', 'Сайт']) {
    const screen = setup({ clientData: { createdViaApi: true, sourceLabel } }, {}, dark)
    expect(screen.getByText(sourceLabel)).toHaveStyle({ color: palette.status.neutral.text, backgroundColor: palette.status.neutral.background, borderColor: palette.status.neutral.border, borderWidth: 1, borderRadius: 999 })
    expect(screen.getByTestId('card-shell')).toHaveStyle({ paddingVertical: 10, paddingLeft: 16, paddingRight: 12 })
    expect(screen.getByTestId('card-footer')).toHaveStyle({ minHeight: 44, paddingTop: 8 })
    screen.unmount()
  }
  const telegram = setup({ status: 'draft', clientData: { lead: { source: 'telegram', conversationId: 'chat' } } }, {}, dark)
  expect(telegram.getByText('Telegram')).toHaveStyle({ color: palette.status.neutral.text, backgroundColor: palette.status.neutral.background })
  telegram.unmount()
})
it.each([320, 390, 414, 430])('длинное имя и шесть каналов при %s; имя доступно полностью', (width) => {
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({ width, height: 800, scale: 1, fontScale: 1 })
  const longName = 'Очень длинное имя клиента '.repeat(8).trim()
  const screen = setup({}, { client: { ...client, firstName: longName } })
  expect(screen.getByLabelText(`Клиент: ${longName}`)).toBeTruthy()
  if (width >= 420) {
    expect(screen.getByLabelText('ВКонтакте')).toBeTruthy()
    expect(screen.getByLabelText('Электронная почта')).toBeTruthy()
    expect(screen.queryByLabelText('Все способы связи')).toBeNull()
  } else {
    press(screen.getByLabelText('Все способы связи'))
    expect(screen.getByText('ВКонтакте')).toBeTruthy()
    expect(screen.getByText('Электронная почта')).toBeTruthy()
  }
  expect(screen.onPress).not.toHaveBeenCalled()
  jest.restoreAllMocks()
})

it('кнопки быстрых и прочих контактов оставляют место для имени на телефоне', () => {
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({ width: 390, height: 800, scale: 1, fontScale: 1 })
  const screen = setup({ otherContacts: [{ clientId: 'other' }] })
  const clientRow = within(screen.getByTestId('event-client-found'))
  expect(clientRow.getAllByRole('button')).toHaveLength(5)
  expect(clientRow.getByRole('button', { name: 'Клиент: Анна' })).toBeTruthy()
  press(clientRow.getByRole('button', { name: 'Все способы связи' }))
  expect(screen.getByText('Электронная почта')).toBeTruthy()
  expect(screen.onPress).not.toHaveBeenCalled()
})

it.each([false, true])('типографика PWA, прошедшая заявка и капсула итога: dark=%s', (dark) => {
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({ width: 390, height: 800, scale: 1, fontScale: 1 })
  const screen = setup({ status: 'draft', eventDate: '2020-10-09T21:00:00' }, {}, dark)
  expect(screen.getByTestId('card-shell')).toHaveStyle({ minHeight: 248 })
  expect(screen.getByText('09')).toHaveStyle({ fontSize: 20 })
  expect(screen.getByText('ПТ')).toHaveStyle({ fontSize: 14 })
  expect(screen.getByText('окт')).toHaveStyle({ fontSize: 16, color: dark ? darkPalette.generalText : lightPalette.generalText })
  expect(screen.getByText('Заявка')).toHaveStyle({ borderWidth: 1, borderRadius: 999 })
  screen.unmount()
  for (const [amount, colors] of [
    [0, Object.values((dark ? darkPalette : lightPalette).eventCardProfit.zero)],
    [100, Object.values((dark ? darkPalette : lightPalette).eventCardProfit.positive)],
    [-100, Object.values((dark ? darkPalette : lightPalette).eventCardProfit.negative)],
  ] as const) {
    const closed = setup({ status: 'closed' }, { transactions: [{ _id: 'tx', eventId: event._id, amount: Math.abs(amount), type: amount < 0 ? 'expense' : 'income' }] }, dark)
    expect(closed.getByLabelText(new RegExp('^Итог:'))).toHaveStyle({ color: colors[0], backgroundColor: colors[1], borderColor: colors[2], borderWidth: 1, borderRadius: 999, minWidth: 92 })
    closed.unmount()
  }
  jest.restoreAllMocks()
})
