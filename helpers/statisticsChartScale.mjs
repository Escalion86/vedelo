export const getStatisticsChartScale = (magnitude) => {
  const value = Math.abs(Number(magnitude) || 0)
  return value >= 1000
    ? { divisor: 1000, unit: 'тыс. ₽' }
    : { divisor: 1, unit: '₽' }
}
