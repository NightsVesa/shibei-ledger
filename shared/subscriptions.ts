/** 订阅消费管理的纯计算工具：月均/年化成本、下次扣费日、到期提醒与视角聚合。 */
import type {
  LedgerScope,
  RecurrenceFrequency,
  SubscriptionCycle,
  SubscriptionStatus,
} from './domain.ts'
import type {
  SubscriptionCycleBreakdownDto,
  SubscriptionDto,
  SubscriptionOwnerBreakdownDto,
  SubscriptionSummaryDto,
} from './contracts.ts'

const MONTHLY_STEP: Partial<Record<SubscriptionCycle, number>> = {
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
}

const MONTH_DAYS = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const

function parse2(s: string, offset: number): number {
  return (s.charCodeAt(offset) - 48) * 10 + (s.charCodeAt(offset + 1) - 48)
}

function parse4(s: string, offset: number): number {
  return (
    (s.charCodeAt(offset) - 48) * 1000 +
    (s.charCodeAt(offset + 1) - 48) * 100 +
    (s.charCodeAt(offset + 2) - 48) * 10 +
    (s.charCodeAt(offset + 3) - 48)
  )
}

/** 格里高利历纯整数天数算法（零 Date 分配，与 Unix epoch 对齐）。 */
function toOrdinal(dateKey: string): number {
  let y = parse4(dateKey, 0)
  const m = parse2(dateKey, 5)
  const d = parse2(dateKey, 8)
  if (m <= 2) y -= 1
  const era = Math.floor(y / 400)
  const yoe = y - era * 400
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy
  return era * 146097 + doe - 719468
}

function fromOrdinal(ordinal: number): string {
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

function weekdayOf(ordinal: number): number {
  return (((ordinal + 4) % 7) + 7) % 7
}

function daysInMonth(year: number, month: number): number {
  if (month === 2 && (year & 3) === 0 && (year % 100 !== 0 || year % 400 === 0)) return 29
  return MONTH_DAYS[month] ?? 30
}

function clampDate(year: number, month: number, day: number): string {
  const clamped = Math.min(day, daysInMonth(year, month))
  return `${year}-${month < 10 ? '0' : ''}${month}-${clamped < 10 ? '0' : ''}${clamped}`
}

/** 两个 YYYY-MM-DD 日期之差（target - base，单位天）。 */
export function diffDays(base: string, target: string): number {
  return toOrdinal(target) - toOrdinal(base)
}

/** 折合每月成本（整数分）。周付按 52 周/年折算，与周期记账估算保持一致。 */
export function subscriptionMonthlyCents(amountCents: number, cycle: SubscriptionCycle): number {
  if (!Number.isFinite(amountCents) || amountCents <= 0) return 0
  switch (cycle) {
    case 'weekly':
      return Math.round((amountCents * 52) / 12)
    case 'monthly':
      return Math.round(amountCents)
    case 'quarterly':
      return Math.round(amountCents / 3)
    case 'semiannual':
      return Math.round(amountCents / 6)
    case 'yearly':
      return Math.round(amountCents / 12)
  }
}

/** 折合每年成本（整数分）。 */
export function subscriptionAnnualCents(amountCents: number, cycle: SubscriptionCycle): number {
  if (!Number.isFinite(amountCents) || amountCents <= 0) return 0
  switch (cycle) {
    case 'weekly':
      return Math.round(amountCents * 52)
    case 'monthly':
      return Math.round(amountCents * 12)
    case 'quarterly':
      return Math.round(amountCents * 4)
    case 'semiannual':
      return Math.round(amountCents * 2)
    case 'yearly':
      return Math.round(amountCents)
  }
}

export interface SubscriptionRecurrenceMapping {
  frequency: RecurrenceFrequency
  intervalCount: number
  dayOfMonth: number | null
  dayOfWeek: number | null
}

/** 将订阅计费周期与基准扣费日映射为周期记账规则参数。 */
export function subscriptionToRecurrence(
  cycle: SubscriptionCycle,
  anchorDate: string,
): SubscriptionRecurrenceMapping {
  const day = Number(anchorDate.slice(8, 10))
  switch (cycle) {
    case 'weekly':
      return {
        frequency: 'weekly',
        intervalCount: 1,
        dayOfMonth: null,
        dayOfWeek: weekdayOf(toOrdinal(anchorDate)),
      }
    case 'monthly':
      return { frequency: 'monthly', intervalCount: 1, dayOfMonth: day, dayOfWeek: null }
    case 'quarterly':
      return { frequency: 'monthly', intervalCount: 3, dayOfMonth: day, dayOfWeek: null }
    case 'semiannual':
      return { frequency: 'monthly', intervalCount: 6, dayOfMonth: day, dayOfWeek: null }
    case 'yearly':
      return { frequency: 'yearly', intervalCount: 1, dayOfMonth: null, dayOfWeek: null }
  }
}

export interface SubscriptionScheduleInput {
  amountCents: number
  billingCycle: SubscriptionCycle
  status: SubscriptionStatus
  startedOn: string
  trialEndsOn: string | null
  remindDaysBefore: number | null
}

/**
 * 计算下次扣费日或试用到期日（包含当天，保证「今日扣费」触发提醒）。
 * 暂停与已取消订阅返回 null。
 */
export function nextSubscriptionBillingOn(
  sub: Pick<SubscriptionScheduleInput, 'billingCycle' | 'status' | 'startedOn' | 'trialEndsOn'>,
  today: string,
): string | null {
  if (sub.status === 'paused' || sub.status === 'cancelled') return null
  if (sub.status === 'trial') return sub.trialEndsOn ?? null

  if (sub.startedOn >= today) return sub.startedOn

  const todayOrd = toOrdinal(today)
  const startOrd = toOrdinal(sub.startedOn)

  if (sub.billingCycle === 'weekly') {
    const steps = Math.ceil((todayOrd - startOrd) / 7)
    return fromOrdinal(startOrd + steps * 7)
  }

  const startYear = Number(sub.startedOn.slice(0, 4))
  const startMonth = Number(sub.startedOn.slice(5, 7))
  const startDay = Number(sub.startedOn.slice(8, 10))
  const todayYear = Number(today.slice(0, 4))
  const todayMonth = Number(today.slice(5, 7))

  const monthStep = MONTHLY_STEP[sub.billingCycle]
  if (monthStep !== undefined) {
    const totalMonthDiff = (todayYear - startYear) * 12 + (todayMonth - startMonth)
    let k = Math.max(0, Math.floor(totalMonthDiff / monthStep))
    for (;;) {
      const zeroBased = startYear * 12 + (startMonth - 1) + k * monthStep
      const year = Math.floor(zeroBased / 12)
      const month = (zeroBased % 12) + 1
      const candidate = clampDate(year, month, startDay)
      if (candidate >= today) return candidate
      k += 1
    }
  }

  // yearly：2 月 29 日在平年落到 2 月 28 日，闰年恢复 2 月 29 日。
  let year = Math.max(startYear, todayYear)
  for (;;) {
    const candidate = clampDate(year, startMonth, startDay)
    if (candidate >= today) return candidate
    year += 1
  }
}

export interface SubscriptionScheduleEvaluation {
  monthlyCents: number
  annualCents: number
  nextBillingOn: string | null
  daysUntilBilling: number | null
  isUpcoming: boolean
  isOverdueTrial: boolean
}

export function evaluateSubscriptionSchedule(
  sub: SubscriptionScheduleInput,
  today: string,
): SubscriptionScheduleEvaluation {
  const monthlyCents = subscriptionMonthlyCents(sub.amountCents, sub.billingCycle)
  const annualCents = subscriptionAnnualCents(sub.amountCents, sub.billingCycle)
  const nextBillingOn = nextSubscriptionBillingOn(sub, today)
  const daysUntilBilling = nextBillingOn !== null ? diffDays(today, nextBillingOn) : null
  const isOverdueTrial = sub.status === 'trial' && daysUntilBilling !== null && daysUntilBilling < 0
  const inRemindWindow =
    daysUntilBilling !== null &&
    sub.remindDaysBefore !== null &&
    daysUntilBilling <= sub.remindDaysBefore
  const isUpcoming = isOverdueTrial || inRemindWindow

  return {
    monthlyCents,
    annualCents,
    nextBillingOn,
    daysUntilBilling,
    isUpcoming,
    isOverdueTrial,
  }
}

export function matchesSubscriptionScope(
  sub: Pick<SubscriptionDto, 'memberId'>,
  scope: LedgerScope,
): boolean {
  if (scope === 'all') return true
  if (scope === 'shared') return sub.memberId === null
  return sub.memberId === scope
}

const CYCLE_ORDER: readonly SubscriptionCycle[] = [
  'weekly',
  'monthly',
  'quarterly',
  'semiannual',
  'yearly',
]

/** 按视角汇总订阅开销、近期扣费、周期分布与成员分摊。 */
export function summarizeSubscriptions(
  items: readonly SubscriptionDto[],
  scope: LedgerScope = 'all',
): SubscriptionSummaryDto {
  const scoped = items.filter((item) => matchesSubscriptionScope(item, scope))

  let activeCount = 0
  let trialCount = 0
  let pausedCount = 0
  let cancelledCount = 0
  let monthlyTotalCents = 0
  let annualTotalCents = 0
  let trialMonthlyCents = 0
  let upcomingCount = 0
  let upcoming7dCents = 0
  let upcoming30dCents = 0

  const byCycle = new Map<SubscriptionCycle, { count: number; monthlyCents: number; annualCents: number }>()
  const byOwner = new Map<string, { label: string; count: number; monthlyCents: number; annualCents: number }>()

  for (const item of scoped) {
    if (item.isUpcoming) upcomingCount += 1

    if (item.status === 'active') {
      activeCount += 1
      monthlyTotalCents += item.monthlyCents
      annualTotalCents += item.annualCents

      const cycleBucket = byCycle.get(item.billingCycle) ?? { count: 0, monthlyCents: 0, annualCents: 0 }
      cycleBucket.count += 1
      cycleBucket.monthlyCents += item.monthlyCents
      cycleBucket.annualCents += item.annualCents
      byCycle.set(item.billingCycle, cycleBucket)

      const ownerKey = item.memberId ?? 'shared'
      const label = item.memberId === null ? '共同' : (item.memberName ?? '成员')
      const ownerBucket = byOwner.get(ownerKey) ?? { label, count: 0, monthlyCents: 0, annualCents: 0 }
      ownerBucket.count += 1
      ownerBucket.monthlyCents += item.monthlyCents
      ownerBucket.annualCents += item.annualCents
      byOwner.set(ownerKey, ownerBucket)
    } else if (item.status === 'trial') {
      trialCount += 1
      trialMonthlyCents += item.monthlyCents
    } else if (item.status === 'paused') {
      pausedCount += 1
    } else if (item.status === 'cancelled') {
      cancelledCount += 1
    }

    if (
      (item.status === 'active' || item.status === 'trial') &&
      item.daysUntilBilling !== null &&
      item.daysUntilBilling >= 0
    ) {
      if (item.daysUntilBilling <= 7) upcoming7dCents += item.amountCents
      if (item.daysUntilBilling <= 30) upcoming30dCents += item.amountCents
    }
  }

  const cycleBreakdown: SubscriptionCycleBreakdownDto[] = CYCLE_ORDER
    .filter((cycle) => byCycle.has(cycle))
    .map((cycle) => ({
      cycle,
      ...byCycle.get(cycle)!,
    }))

  const ownerBreakdown: SubscriptionOwnerBreakdownDto[] = [...byOwner.entries()]
    .map(([ownerKey, bucket]) => ({
      ownerKey,
      label: bucket.label,
      count: bucket.count,
      monthlyCents: bucket.monthlyCents,
      annualCents: bucket.annualCents,
      share: monthlyTotalCents > 0 ? bucket.monthlyCents / monthlyTotalCents : 0,
    }))
    .sort((a, b) => b.monthlyCents - a.monthlyCents)

  return {
    activeCount,
    trialCount,
    pausedCount,
    cancelledCount,
    monthlyTotalCents,
    annualTotalCents,
    trialMonthlyCents,
    upcomingCount,
    upcoming7dCents,
    upcoming30dCents,
    cycleBreakdown,
    ownerBreakdown,
  }
}

/** 列表排序：先按状态优先级（试用过期 -> 提醒中 -> 生效 -> 试用 -> 暂停 -> 取消），再按扣费日升序。 */
export function sortSubscriptions<
  T extends Pick<SubscriptionDto, 'status' | 'isOverdueTrial' | 'isUpcoming' | 'daysUntilBilling' | 'monthlyCents' | 'name'>,
>(items: readonly T[]): T[] {
  const rank = (item: T): number => {
    if (item.isOverdueTrial) return 0
    if (item.isUpcoming) return 1
    if (item.status === 'active') return 2
    if (item.status === 'trial') return 3
    if (item.status === 'paused') return 4
    return 5
  }

  return [...items].sort((a, b) => {
    const r = rank(a) - rank(b)
    if (r !== 0) return r
    const da = a.daysUntilBilling ?? Number.MAX_SAFE_INTEGER
    const db = b.daysUntilBilling ?? Number.MAX_SAFE_INTEGER
    if (da !== db) return da - db
    if (b.monthlyCents !== a.monthlyCents) return b.monthlyCents - a.monthlyCents
    return a.name.localeCompare(b.name, 'zh-CN')
  })
}
