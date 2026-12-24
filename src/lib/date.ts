/** 日期格式化与计算。纯日期使用 CalendarDate，避免 UTC 转换导致日期偏移。 */
import { getLocalTimeZone, parseDate, today, type CalendarDate } from '@internationalized/date'

const CHINESE_MONTHS = [
  '一月',
  '二月',
  '三月',
  '四月',
  '五月',
  '六月',
  '七月',
  '八月',
  '九月',
  '十月',
  '十一月',
  '十二月',
] as const

const CHINESE_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const

/** 1 → "一月" */
export function monthName(month: number): string {
  return CHINESE_MONTHS[month - 1] ?? `${month}月`
}

/** 统一将月份键格式化为中文年月。 */
export function monthPeriodLabel(month: string): string {
  const [year, part] = month.split('-')
  return `${year} 年 ${monthName(Number(part))}`
}

/** 票脚上的编号：2026-10 → 202610（去横杠、不补前导零）。 */
export function receiptCode(month: string): string {
  return month.replace('-', '')
}

/** 'YYYY-MM' → '十月'。用于趋势这种连续月份，年份在标题里已经说过了。 */
export function monthShortName(month: string): string {
  return monthName(Number(month.slice(5, 7)))}

/** 2026-08-14 → "八月" */
export function monthNameOf(date: Date): string {
  return monthName(date.getMonth() + 1)
}

/** 0（周日）→ "日" */
export function weekdayName(date: Date): string {
  return CHINESE_WEEKDAYS[date.getDay()] ?? ''
}

/** 账簿日期栏：14 号显示 "14"，1 号显示 "1"（不补零，账簿里不留无意义的零） */
export function dayOfMonth(date: Date): string {
  return String(date.getDate())
}

const MONTH_DAYS = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const
const SAKAMOTO_OFFSETS = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4] as const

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

function toCivilDays(y: number, m: number, d: number): number {
  const yr = m <= 2 ? y - 1 : y
  const era = Math.floor(yr / 400)
  const yoe = yr - era * 400
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy
  return era * 146097 + doe - 719468
}

function fromCivilDays(ordinal: number): string {
  const z = ordinal + 719468
  const era = Math.floor(z / 146097)
  const doe = z - era * 146097
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365)
  let y = yoe + era * 400
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100))
  const mp = Math.floor((5 * doy + 2) / 153)
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1
  const m = mp + (mp < 10 ? 3 : -9)
  if (m <= 2) y += 1
  return `${y}-${m < 10 ? '0' : ''}${m}-${d < 10 ? '0' : ''}${d}`
}

/** 本地时区的 YYYY-MM-DD。绝不用 toISOString()：它按 UTC 切日，会差一天。 */
export function toDateKey(date: Date): string {
  const year = date.getFullYear()
  const month = date.getMonth() + 1
  const day = date.getDate()
  return `${year}-${month < 10 ? '0' : ''}${month}-${day < 10 ? '0' : ''}${day}`
}

/** 纯整数闰年判定，避免 Date 对象分配。 */
export function daysInMonth(year: number, month: number): number {
  if (month === 2 && (year & 3) === 0 && (year % 100 !== 0 || year % 400 === 0)) return 29
  return MONTH_DAYS[month] ?? new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** "YYYY-MM" 形式的本月键 */
export function toMonthKey(date: Date): string {
  const year = date.getFullYear()
  const month = date.getMonth() + 1
  return `${year}-${month < 10 ? '0' : ''}${month}`
}

/** "2026-08" → "八月" */
export function monthKeyLabel(monthKey: string): string {
  const month = Number.parseInt(monthKey.slice(5, 7), 10)
  return Number.isFinite(month) ? monthName(month) : monthKey
}

/** 纯日期使用日历对象解析，不转换为 UTC 时刻。 */
export function parseDateKey(key: string): CalendarDate {
  return parseDate(key)
}

/** 日历对象 → 'YYYY-MM-DD' */
export function calendarToDateKey(date: CalendarDate): string {
  return date.toString()
}

/** 本地时区的今天，日历控件的默认值 */
export function todayCalendarDate(): CalendarDate {
  return today(getLocalTimeZone())
}

/** 近期日期显示今天或昨天，其余显示月日与星期。 */
export function friendlyDateKey(key: string, reference: Date = new Date()): string {
  const short = shortDateKey(key, reference)
  // 「今天 周三」不必说 —— 今天就是今天。相对词本身已经比星期更精确了。
  if (short === '今天' || short === '昨天') return short

  return `${short} 周${weekdayOfDateKey(key)}`
}

/** 周期规则日期不重复显示星期，跨年时补充年份。 */
export function shortDateKey(key: string, reference: Date = new Date()): string {
  const refYear = reference.getFullYear()
  const refMonth = reference.getMonth() + 1
  const refDay = reference.getDate()
  const todayKey = `${refYear}-${refMonth < 10 ? '0' : ''}${refMonth}-${refDay < 10 ? '0' : ''}${refDay}`
  if (key === todayKey) return '今天'

  const yesterdayKey = fromCivilDays(toCivilDays(refYear, refMonth, refDay) - 1)
  if (key === yesterdayKey) return '昨天'

  const year = parseInt4(key, 0)
  const month = parseInt2(key, 5)
  const day = parseInt2(key, 8)
  return year === refYear ? `${month}月${day}日` : `${year}年${month}月${day}日`
}

/** 日期键格式化为不补零的日号。 */
export function dayOfDateKey(key: string): string {
  return String(parseInt2(key, 8))
}

/** 'YYYY-MM-DD' → 该日的星期名（日/一/…/六），纯整数 Sakamoto 算法零分配。 */
export function weekdayOfDateKey(key: string): string {
  let y = parseInt4(key, 0)
  const m = parseInt2(key, 5)
  const d = parseInt2(key, 8)
  if (m < 3) y -= 1
  const dow = (y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) + SAKAMOTO_OFFSETS[m - 1]! + d) % 7
  return CHINESE_WEEKDAYS[(dow + 7) % 7] ?? ''
}

/** 在 'YYYY-MM-DD' 上加减天数，返回新的键 */
export function shiftDateKey(key: string, days: number): string {
  const y = parseInt4(key, 0)
  const m = parseInt2(key, 5)
  const d = parseInt2(key, 8)
  return fromCivilDays(toCivilDays(y, m, d) + days)
}

/** 'YYYY-MM' → 上一个 / 下一个月 */
export function shiftMonthKey(monthKey: string, delta: number): string {
  const year = parseInt4(monthKey, 0)
  const month = parseInt2(monthKey, 5)
  const total = year * 12 + (month - 1) + delta
  const nextYear = Math.floor(total / 12)
  const nextMonth = total - nextYear * 12 + 1
  return nextMonth < 10 ? `${nextYear}-0${nextMonth}` : `${nextYear}-${nextMonth}`
}
