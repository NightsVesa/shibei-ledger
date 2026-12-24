/** 期间与日期使用 YYYY-MM-DD 字符串传输，避免时区转换。 */
import { ApiError } from './http.ts'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MONTH_RE = /^\d{4}-\d{2}$/
const MONTH_DAYS = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const

const dateFormatters = new Map<string, Intl.DateTimeFormat>()
const timeFormatters = new Map<string, Intl.DateTimeFormat>()

function parseInt2(s: string, offset: number): number {
  return (s.charCodeAt(offset) - 48) * 10 + (s.charCodeAt(offset + 1) - 48)
}

function parseInt4(s: string, offset: number): number {
  return (
    (s.charCodeAt(offset) - 48) * 1000 +
    (s.charCodeAt(offset + 1) - 48) * 100 +
    (s.charCodeAt(offset + 2) - 48) * 10 +
    (s.charCodeAt(offset + 3) - 48)
  )
}

function daysInMonth(year: number, month: number): number {
  if (month === 2 && (year & 3) === 0 && (year % 100 !== 0 || year % 400 === 0)) return 29
  return MONTH_DAYS[month] ?? 0
}

function isRealDate(value: string): boolean {
  const y = parseInt4(value, 0)
  const m = parseInt2(value, 5)
  const d = parseInt2(value, 8)
  if (m < 1 || m > 12 || d < 1) return false
  return d <= daysInMonth(y, m)
}

export function assertDateKey(value: string, field = '日期'): string {
  if (!DATE_RE.test(value) || !isRealDate(value)) {
    throw new ApiError(400, `${field} 必须是 YYYY-MM-DD 格式的有效日期`, 'invalid_date')
  }
  return value
}

export function assertMonthKey(value: string, field = '月份'): string {
  if (!MONTH_RE.test(value)) {
    throw new ApiError(400, `${field} 必须是 YYYY-MM 格式`, 'invalid_month')
  }
  const month = parseInt2(value, 5)
  if (month < 1 || month > 12) {
    throw new ApiError(400, `${field} 的月份必须在 01–12 之间`, 'invalid_month')
  }
  return value
}

/** 'YYYY-MM' → 该月首尾两天（含） */
export function monthRange(month: string): { from: string; to: string } {
  const year = parseInt4(month, 0)
  const m = parseInt2(month, 5)
  const lastDay = daysInMonth(year, m)
  return { from: `${month}-01`, to: `${month}-${lastDay}` }
}

/** 取该月 1 号，用于预算表的 period_month */
export function monthStart(month: string): string {
  return `${month}-01`
}

/** 按应用时区计算读接口的默认日期（缓存 Intl.DateTimeFormat 避免高频重建）。 */
export function todayInAppTimeZone(timeZone: string, now: Date = new Date()): string {
  let formatter = dateFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone })
    dateFormatters.set(timeZone, formatter)
  }
  return formatter.format(now)
}

/** 使用统一的应用时区，默认 Asia/Shanghai。 */
export function todayInAppZone(now: Date = new Date()): string {
  return todayInAppTimeZone(process.env.APP_TIME_ZONE ?? 'Asia/Shanghai', now)
}

/** 按应用时区计算 24 小时制当前时刻（HH:mm），供 OCR 餐点时段参考。 */
export function nowTimeInAppTimeZone(timeZone: string, now: Date = new Date()): string {
  let formatter = timeFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    timeFormatters.set(timeZone, formatter)
  }
  return formatter.format(now)
}

/** 使用统一的应用时区获取当前 24 小时制时刻（HH:mm）。 */
export function nowTimeInAppZone(now: Date = new Date()): string {
  return nowTimeInAppTimeZone(process.env.APP_TIME_ZONE ?? 'Asia/Shanghai', now)
}

/** 开始日期提前时，生成进度重置为新开始日期的前一天。 */
export function previousDay(dateKey: string): string {
  let year = parseInt4(dateKey, 0)
  let month = parseInt2(dateKey, 5)
  let day = parseInt2(dateKey, 8) - 1
  if (day < 1) {
    month -= 1
    if (month < 1) {
      month = 12
      year -= 1
    }
    day = daysInMonth(year, month)
  }
  return `${year}-${month < 10 ? '0' : ''}${month}-${day < 10 ? '0' : ''}${day}`
}

/** 日均统一按本月已过天数计算，历史月份按整月天数计算。 */
export function elapsedDaysInMonth(month: string, today: string): number {
  if (!today.startsWith(month)) {
    return daysInMonth(parseInt4(month, 0), parseInt2(month, 5))
  }
  return parseInt2(today, 8)
}

/** 'YYYY-MM' → '八月' 之类的月份显示名（服务端只用于导出与日志） */
export function addMonths(month: string, delta: number): string {
  const year = parseInt4(month, 0)
  const m = parseInt2(month, 5)
  const total = year * 12 + (m - 1) + delta
  const nextYear = Math.floor(total / 12)
  const nextMonth = total - nextYear * 12 + 1
  return nextMonth < 10 ? `${nextYear}-0${nextMonth}` : `${nextYear}-${nextMonth}`
}
