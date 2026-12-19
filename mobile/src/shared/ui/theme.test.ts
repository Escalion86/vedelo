import { colors, darkPalette, lightPalette, pageTitleSize } from './theme'

describe('PWA palettes', () => {
  it('разделяет роли кнопок, навигации, транзакций и карточек', () => {
    expect([lightPalette.canvas, darkPalette.canvas]).toEqual(['#f4f1eb', '#2b2926'])
    expect([lightPalette.primary, darkPalette.primary]).toEqual(['#9a6b27', '#c9a86a'])
    expect([lightPalette.onPrimary, darkPalette.onPrimary]).toEqual(['#ffffff', '#211d16'])
    expect(darkPalette.secondaryPressedText).toBe('#e8c68a')
    expect(lightPalette.secondaryPressedBorder).toBe('rgba(138,111,59,0.7)')
    expect(darkPalette.surfaceGradientStops).toEqual(['#1d1c1a', '#1d1c1a'])
    expect([darkPalette.navigationBackground, darkPalette.navigationText, darkPalette.navigationActive])
      .toEqual(['#1d1c1a', '#bdb8ae', '#e8c68a'])
    expect([darkPalette.fabBackground, darkPalette.fabForeground]).toEqual(['#c9a86a', '#211d16'])
    expect([lightPalette.cardTitle, lightPalette.cardMeta, lightPalette.cardMuted]).toEqual(['#1c1d1f', '#1c1d1f', '#625f58'])
    expect([lightPalette.transactionIncome, darkPalette.transactionIncomePressed, darkPalette.transactionExpenseOutline])
      .toEqual(['#22c55e', '#166534', '#b91c1c'])
    expect(darkPalette.transactionExpensePressedFill).toBe('rgba(185,28,28,0.12)')
    expect(colors.primary).toBe('#725B2F') // legacy bridge has not been mutated
  })

  it('сохраняет все точные пары временных chip и независимое синее ребро Завтра', () => {
    for (const palette of [lightPalette, darkPalette]) {
      expect(palette.status.overdue).toEqual(palette.notice.danger)
      expect(palette.status.today).toEqual(palette.notice.warning)
      expect(palette.status.tomorrow).toEqual(palette.notice.success)
      expect(palette.status.upcoming).toEqual(palette.notice.info)
    }
    expect(lightPalette.sectionAccent.tomorrow).toBe('#2563eb')
  })

  it('не смешивает закрытую работу, завершённую работу и успешный Notice', () => {
    expect(lightPalette.eventViewStatus.closed).toEqual({ text: '#334155', background: '#f1f5f9', border: '#cbd5e1' })
    expect(darkPalette.eventViewStatus.closed).toEqual({ text: '#cbd5e1', background: '#0f172a', border: '#334155' })
    expect(darkPalette.eventViewStatus.finished.background).toBe('#052e16')
    expect(darkPalette.eventViewStatus.canceled.background).toBe('#450a0a')
    expect(lightPalette.notice.success).toEqual({ text: '#28634c', background: '#e8f3ec', border: '#e8f3ec' })
    expect(darkPalette.notice.info).toEqual({ text: '#a0c8ed', background: '#2b3642', border: '#2b3642' })
  })

  it.each([[320, 24], [360, 24], [390, 24], [700, 28], [1200, 32]])('clamp заголовка при ширине %s', (width, expected) => {
    expect(pageTitleSize(width)).toBe(expected)
  })
})

it('контактные токены повторяют обе темы PWA, включая белую надпись пробного MAX', () => {
  for (const palette of [lightPalette, darkPalette]) {
    expect(palette.contacts).toMatchObject({ whatsapp: '#16a34a', telegram: '#2563eb', max: '#615cff', trial: '#f87171', trialBadge: '#ef4444', onTrialBadge: '#ffffff', vk: '#2563eb', viber: '#9333ea', instagram: '#a16207', email: '#f87171' })
  }
})
