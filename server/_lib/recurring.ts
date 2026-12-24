/** 定时任务补记到期账目；唯一索引防重，生成进度仅用于跳过已处理日期。 */
import { and, eq, lte, or, isNull, sql as raw } from 'drizzle-orm'
import { recurringRules, transactions } from '../../db/schema.ts'
import type { RecurrenceFrequency, TransactionKind } from '../../shared/domain.ts'
import { db } from './db.ts'
import { previousDay } from './period.ts'

const MONTH_DAYS = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const

/** 每次请求共享写入额度，未处理部分留待后续请求。 */
const MAX_ROWS_PER_RUN = 800

// 
// 日期运算（纯整数格里高利历算法，零 Date 对象分配）
// 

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

/** 日期转换为与 Unix epoch 对齐的整数天数。 */
function toOrdinal(dateKey: string): number {
  let y = parseInt4(dateKey, 0)
  const m = parseInt2(dateKey, 5)
  const d = parseInt2(dateKey, 8)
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

/** 星期几，0 = 周日。1970-01-01 是周四，所以偏移 4。 */
function weekdayOf(ordinal: number): number {
  return (((ordinal + 4) % 7) + 7) % 7
}

function daysInMonth(year: number, month: number): number {
  if (month === 2 && (year & 3) === 0 && (year % 100 !== 0 || year % 400 === 0)) return 29
  return MONTH_DAYS[month] ?? 30
}

function clampDate(year: number, month: number, day: number): string {
  const d = Math.min(day, daysInMonth(year, month))
  return `${year}-${month < 10 ? '0' : ''}${month}-${d < 10 ? '0' : ''}${d}`
}

export interface RecurringRuleShape {
  memberId: string | null
  id: string
  kind: TransactionKind
  amountCents: number
  categoryId: string | null
  accountId: string | null
  toAccountId: string | null
  note: string
  frequency: RecurrenceFrequency
  intervalCount: number
  dayOfMonth: number | null
  dayOfWeek: number | null
  startsOn: string
  endsOn: string | null
  lastGeneratedOn: string | null
  isActive: boolean
}

/** 从规则开始日期推算发生日（支持下界 afterExclusive 实现 O(1) 跳跃），缺失日期取月末。 */
export function occurrences(rule: RecurringRuleShape, through: string, afterExclusive?: string): string[] {
  // 发生日不得晚于结束日期，不依赖调用方限制。
  const limit = rule.endsOn != null && rule.endsOn < through ? rule.endsOn : through

  const end = toOrdinal(limit)
  const start = toOrdinal(rule.startsOn)
  const minOrd = afterExclusive != null ? Math.max(start, toOrdinal(afterExclusive) + 1) : start
  const n = Math.max(1, rule.intervalCount)
  const out: string[] = []

  if (end < minOrd) return out

  switch (rule.frequency) {
    case 'daily': {
      const k = Math.max(0, Math.ceil((minOrd - start) / n))
      for (let ordinal = start + k * n; ordinal <= end; ordinal += n) out.push(fromOrdinal(ordinal))
      break
    }

    case 'weekly': {
      // 周期从开始日期当天或之后的首个指定星期起算。
      const target = rule.dayOfWeek ?? weekdayOf(start)
      const anchor = start + ((target - weekdayOf(start) + 7) % 7)
      const step = n * 7
      const k = Math.max(0, Math.ceil((minOrd - anchor) / step))
      for (let ordinal = anchor + k * step; ordinal <= end; ordinal += step) out.push(fromOrdinal(ordinal))
      break
    }

    case 'monthly': {
      const day = rule.dayOfMonth ?? parseInt2(rule.startsOn, 8)
      const startYear = parseInt4(rule.startsOn, 0)
      const startMonth = parseInt2(rule.startsOn, 5)
      let k = 0
      if (afterExclusive != null && afterExclusive >= rule.startsOn) {
        const afterYear = parseInt4(afterExclusive, 0)
        const afterMonth = parseInt2(afterExclusive, 5)
        const diffMonths = (afterYear - startYear) * 12 + (afterMonth - startMonth)
        k = Math.max(0, Math.floor(diffMonths / n))
      }

      for (; ; k += 1) {
        const total = startYear * 12 + (startMonth - 1) + k * n
        const year = Math.floor(total / 12)
        const month = total - year * 12 + 1
        // 当月无指定日期时取月末，不改变后续月份的原定日期。
        const clamped = clampDate(year, month, day)
        const ordinal = toOrdinal(clamped)
        if (ordinal > end) break
        if (ordinal >= minOrd) out.push(clamped)
      }
      break
    }

    case 'yearly': {
      const month = parseInt2(rule.startsOn, 5)
      // 年度规则按 startsOn 的月日计算，忽略 dayOfMonth。
      const day = parseInt2(rule.startsOn, 8)
      const startYear = parseInt4(rule.startsOn, 0)
      let k = 0
      if (afterExclusive != null && afterExclusive >= rule.startsOn) {
        const afterYear = parseInt4(afterExclusive, 0)
        k = Math.max(0, Math.floor((afterYear - startYear) / n))
      }

      for (; ; k += 1) {
        const year = startYear + k * n
        // 2 月 29 日的年度规则在平年落到 2 月 28 日
        const clamped = clampDate(year, month, day)
        const ordinal = toOrdinal(clamped)
        if (ordinal > end) break
        if (ordinal >= minOrd) out.push(clamped)
      }
      break
    }
  }

  return out
}

// 
// 计划
// 

export interface CatchUpPlan {
  rule: RecurringRuleShape
  /** 本次要写入的日期（已按本次请求的剩余额度切过） */
  dates: string[]
  /** 尚待生成的总笔数，不受本次额度限制。 */
  total: number
  /** 处理完之后水位线应该推到哪里 */
  watermark: string
  /** 这条规则的 endsOn 已经过完，应当停用 */
  finished: boolean
}

/** 计算发生日、生成进度与停用状态；已处理到目标日期时返回 null。 */
export function planFor(rule: RecurringRuleShape, today: string, capacity = MAX_ROWS_PER_RUN): CatchUpPlan | null {
  // 上限：endsOn 之后不该再生成任何东西，所以水位线的天花板是 min(today, endsOn)。
  const ceiling = rule.endsOn != null && rule.endsOn < today ? rule.endsOn : today

  if (rule.startsOn > ceiling) return null
  if (rule.lastGeneratedOn != null && rule.lastGeneratedOn >= ceiling) return null

  const fresh = occurrences(rule, ceiling, rule.lastGeneratedOn ?? undefined)
  const dates = capacity > 0 ? fresh.slice(0, capacity) : []

  // 无写入日期时保持原进度，避免将 undefined 写入数据库。
  const complete = dates.length === fresh.length
  const watermark = complete
    ? ceiling
    : (dates[dates.length - 1] ?? rule.lastGeneratedOn ?? previousDay(rule.startsOn))

  return {
    rule,
    dates,
    total: fresh.length,
    watermark,
    finished: rule.endsOn != null && rule.endsOn <= today && complete,
  }
}
// 
// 执行
// 

/** 判断截至今天是否仍有规则待处理。 */
export async function hasPendingRules(today: string): Promise<boolean> {
  const rows = await db()
    .select({ id: recurringRules.id })
    .from(recurringRules)
    .where(
      and(
        eq(recurringRules.isActive, true),
        lte(recurringRules.startsOn, today),
        or(isNull(recurringRules.lastGeneratedOn), raw`${recurringRules.lastGeneratedOn} < ${today}`),
      ),
    )
    .limit(1)

  return rows.length > 0
}

async function loadActiveRules(): Promise<RecurringRuleShape[]> {
  return await db()
    .select({
      id: recurringRules.id,
      memberId: recurringRules.memberId,
      kind: recurringRules.kind,
      amountCents: recurringRules.amountCents,
      categoryId: recurringRules.categoryId,
      accountId: recurringRules.accountId,
      toAccountId: recurringRules.toAccountId,
      note: recurringRules.note,
      frequency: recurringRules.frequency,
      intervalCount: recurringRules.intervalCount,
      dayOfMonth: recurringRules.dayOfMonth,
      dayOfWeek: recurringRules.dayOfWeek,
      startsOn: recurringRules.startsOn,
      endsOn: recurringRules.endsOn,
      lastGeneratedOn: recurringRules.lastGeneratedOn,
      isActive: recurringRules.isActive,
    })
    .from(recurringRules)
    .where(eq(recurringRules.isActive, true))
}

export interface CatchUpResult {
  /** 本轮处理了几条规则 */
  rules: number
  /** 本轮新建了几笔流水 */
  created: number
  /** 仍有待补记账目时为 true，调用方可继续请求。 */
  pending: boolean
}

/** 规则保存后立即补一次，兑现「保存后约补记 N 笔」；失败只记日志，不影响保存结果。 */
export async function catchUpAfterRuleSave(today: string): Promise<void> {
  try {
    const result = await runCatchUp(today)
    if (result.created > 0) console.info('[recurring:after-save]', result)
  } catch (err) {
    console.error('[recurring:after-save]', err)
  }
}

/** 补记到期账目，流水与生成进度在同一 batch 中原子提交。 */
export async function runCatchUp(today: string): Promise<CatchUpResult> {
  const rules = await loadActiveRules()

  const plans: CatchUpPlan[] = []
  let capacity = MAX_ROWS_PER_RUN
  let visited = 0

  for (const rule of rules) {
    // 写入额度耗尽后停止规划，控制请求执行时间。
    if (capacity <= 0) break

    visited += 1
    const plan = planFor(rule, today, capacity)
    if (plan === null) continue

    plans.push(plan)
    capacity -= plan.dates.length
  }

  // 被截断，或者还有规则没轮到 —— 两种都要再跑一轮
  const pending = visited < rules.length || plans.some((plan) => plan.dates.length < plan.total)

  if (plans.length === 0) return { rules: 0, created: 0, pending }

  const statements = []
  let created = 0

  for (const plan of plans) {
    if (plan.dates.length > 0) {
      // 合并为单条多行批量 INSERT，将最多 800 次语句缩减为每规则 1 次。
      statements.push(
        db()
          .insert(transactions)
          .values(
            plan.dates.map((occurredOn) => ({
              memberId: plan.rule.memberId,
              kind: plan.rule.kind,
              amountCents: plan.rule.amountCents,
              occurredOn,
              categoryId: plan.rule.categoryId,
              accountId: plan.rule.accountId,
              toAccountId: plan.rule.toAccountId,
              note: plan.rule.note,
              recurringRuleId: plan.rule.id,
            })),
          )
          // 唯一索引保证并发与重试不会重复写入。
          .onConflictDoNothing(),
      )
      created += plan.dates.length
    }

    // 流水与进度须在同一批次提交。
    statements.push(
      db()
        .update(recurringRules)
        .set({
          lastGeneratedOn: plan.watermark,
          ...(plan.finished ? { isActive: false } : {}),
          updatedAt: new Date(),
        })
        .where(eq(recurringRules.id, plan.rule.id)),
    )
  }

  // drizzle 的 batch 签名要求非空元组，而这里的长度是运行期才知道的。
  await db().batch(statements as [(typeof statements)[number], ...typeof statements])

  return { rules: plans.length, created, pending }
}

/** O(1) 推算 today 之后的首次发生日，避免为多年旧规则枚举全部历史日期。 */
export function nextOccurrenceAfter(rule: RecurringRuleShape, today: string): string | null {
  if (!rule.isActive) return null
  if (rule.endsOn != null && rule.endsOn <= today) return null

  const minOrd = Math.max(toOrdinal(rule.startsOn), toOrdinal(today) + 1)
  const start = toOrdinal(rule.startsOn)
  const n = Math.max(1, rule.intervalCount)
  let next: string | null = null

  switch (rule.frequency) {
    case 'daily': {
      const k = Math.max(0, Math.ceil((minOrd - start) / n))
      next = fromOrdinal(start + k * n)
      break
    }
    case 'weekly': {
      const target = rule.dayOfWeek ?? weekdayOf(start)
      const anchor = start + ((target - weekdayOf(start) + 7) % 7)
      const step = n * 7
      const k = Math.max(0, Math.ceil((minOrd - anchor) / step))
      next = fromOrdinal(anchor + k * step)
      break
    }
    case 'monthly': {
      const day = rule.dayOfMonth ?? parseInt2(rule.startsOn, 8)
      const startYear = parseInt4(rule.startsOn, 0)
      const startMonth = parseInt2(rule.startsOn, 5)
      const refDate = fromOrdinal(minOrd)
      const refYear = parseInt4(refDate, 0)
      const refMonth = parseInt2(refDate, 5)
      let k = Math.max(0, Math.floor(((refYear - startYear) * 12 + (refMonth - startMonth)) / n))
      for (; ; k += 1) {
        const total = startYear * 12 + (startMonth - 1) + k * n
        const year = Math.floor(total / 12)
        const month = total - year * 12 + 1
        const candidate = clampDate(year, month, day)
        if (toOrdinal(candidate) >= minOrd) {
          next = candidate
          break
        }
      }
      break
    }
    case 'yearly': {
      const month = parseInt2(rule.startsOn, 5)
      const day = parseInt2(rule.startsOn, 8)
      const startYear = parseInt4(rule.startsOn, 0)
      const refYear = parseInt4(fromOrdinal(minOrd), 0)
      let k = Math.max(0, Math.floor((refYear - startYear) / n))
      for (; ; k += 1) {
        const candidate = clampDate(startYear + k * n, month, day)
        if (toOrdinal(candidate) >= minOrd) {
          next = candidate
          break
        }
      }
      break
    }
  }

  if (next === null) return null
  if (rule.endsOn != null && next > rule.endsOn) return null
  return next
}
