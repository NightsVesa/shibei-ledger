/** 前后端共用的纯日期计算，不依赖运行环境或数据库。 */
const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const

function isLeapYear(year: number): boolean {
  return (year & 3) === 0 && (year % 100 !== 0 || year % 400 === 0)
}

export function daysInMonthNumber(year: number, month: number): number {
  return month === 2 && isLeapYear(year) ? 29 : (DAYS_IN_MONTH[month] ?? 30)
}

function parseInt2(str: string, offset: number): number {
  return (str.charCodeAt(offset) - 48) * 10 + (str.charCodeAt(offset + 1) - 48)
}

function parseInt4(str: string, offset: number): number {
  return (
    (str.charCodeAt(offset) - 48) * 1000 +
    (str.charCodeAt(offset + 1) - 48) * 100 +
    (str.charCodeAt(offset + 2) - 48) * 10 +
    (str.charCodeAt(offset + 3) - 48)
  )
}

export function monthRange(month: string): { from: string; to: string } {
  const year = parseInt4(month, 0)
  const part = parseInt2(month, 5)
  const lastDay = daysInMonthNumber(year, part)
  return { from: `${month}-01`, to: `${month}-${lastDay}` }
}

export function addMonths(month: string, delta: number): string {
  const year = parseInt4(month, 0)
  const part = parseInt2(month, 5)
  const total = year * 12 + (part - 1) + delta
  const nextYear = Math.floor(total / 12)
  const nextMonth = total - nextYear * 12 + 1
  return nextMonth < 10 ? `${nextYear}-0${nextMonth}` : `${nextYear}-${nextMonth}`
}

export function elapsedDaysInMonth(month: string, today: string): number {
  if (today.startsWith(month)) {
    return parseInt2(today, 8)
  }
  return daysInMonthNumber(parseInt4(month, 0), parseInt2(month, 5))
}
