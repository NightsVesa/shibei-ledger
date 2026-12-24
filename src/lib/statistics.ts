import type { DailyPointDto } from '@shared/contracts'

export type StatsSide = 'expense' | 'income'

export function sideAmount(point: { expenseCents: number; incomeCents: number }, side: StatsSide): number {
  return side === 'expense' ? point.expenseCents : point.incomeCents
}

/** 未来日期不计入已过天数与日均；最高日只认有金额的日期（同额取最早日）。 */
export function analyzeDays(daily: DailyPointDto[], side: StatsSide, today: string) {
  let observedDays = 0
  let activeDays = 0
  let amountCents = 0
  let peakDay: { date: string; value: number } | null = null
  for (let i = 0; i < daily.length; i += 1) {
    const day = daily[i]!
    if (day.date > today) continue
    observedDays += 1
    const value = side === 'expense' ? day.expenseCents : day.incomeCents
    amountCents += value
    if (value > 0) {
      activeDays += 1
      if (peakDay === null || value > peakDay.value || (value === peakDay.value && day.date < peakDay.date)) {
        peakDay = { date: day.date, value }
      }
    }
  }
  return {
    observedDays,
    activeDays,
    averageDailyCents: observedDays === 0 ? null : Math.round(amountCents / observedDays),
    peakDay,
  }
}

export function formatPercent(value: number, signed = false): string {
  const sign = value < 0 ? '\u2212' : signed && value > 0 ? '+' : ''
  return `${sign}${(Math.abs(value) * 100).toFixed(1)}%`
}
