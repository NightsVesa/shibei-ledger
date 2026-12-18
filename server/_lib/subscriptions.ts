/** 订阅数据读取、DTO 映射，以及与周期记账规则的自动同步。 */
import { eq } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { accounts, categories, members, recurringRules, subscriptions } from '../../db/schema.ts'
import type {
  SubscriptionDto,
  SubscriptionsResponse,
} from '../../shared/contracts.ts'
import type { LedgerScope, SubscriptionCycle, SubscriptionStatus } from '../../shared/domain.ts'
import {
  evaluateSubscriptionSchedule,
  matchesSubscriptionScope,
  sortSubscriptions,
  subscriptionToRecurrence,
  summarizeSubscriptions,
} from '../../shared/subscriptions.ts'
import { db } from './db.ts'
import { ApiError } from './http.ts'
import { previousDay } from './period.ts'
import { catchUpAfterRuleSave } from './recurring.ts'

const parentCategory = alias(categories, 'sub_parent_category')

const subscriptionColumns = {
  id: subscriptions.id,
  name: subscriptions.name,
  icon: subscriptions.icon,
  memberId: subscriptions.memberId,
  memberName: members.name,
  amountCents: subscriptions.amountCents,
  billingCycle: subscriptions.billingCycle,
  status: subscriptions.status,
  startedOn: subscriptions.startedOn,
  trialEndsOn: subscriptions.trialEndsOn,
  cancelledOn: subscriptions.cancelledOn,
  remindDaysBefore: subscriptions.remindDaysBefore,
  categoryId: subscriptions.categoryId,
  categoryName: categories.name,
  parentCategoryName: parentCategory.name,
  categoryIcon: categories.icon,
  parentCategoryIcon: parentCategory.icon,
  accountId: subscriptions.accountId,
  accountName: accounts.name,
  autoRecord: subscriptions.autoRecord,
  recurringRuleId: subscriptions.recurringRuleId,
  url: subscriptions.url,
  note: subscriptions.note,
  createdAt: subscriptions.createdAt,
  updatedAt: subscriptions.updatedAt,
}

function baseSubscriptionsQuery() {
  return db()
    .select(subscriptionColumns)
    .from(subscriptions)
    .leftJoin(members, eq(subscriptions.memberId, members.id))
    .leftJoin(categories, eq(subscriptions.categoryId, categories.id))
    .leftJoin(parentCategory, eq(categories.parentId, parentCategory.id))
    .leftJoin(accounts, eq(subscriptions.accountId, accounts.id))
}

export type SubscriptionRow = Awaited<ReturnType<typeof baseSubscriptionsQuery>>[number]

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value)
}

export function toSubscriptionDto(row: SubscriptionRow, today: string): SubscriptionDto {
  const evaluated = evaluateSubscriptionSchedule(
    {
      amountCents: row.amountCents,
      billingCycle: row.billingCycle,
      status: row.status,
      startedOn: row.startedOn,
      trialEndsOn: row.trialEndsOn,
      remindDaysBefore: row.remindDaysBefore,
    },
    today,
  )

  return {
    id: row.id,
    name: row.name,
    icon: row.icon,
    memberId: row.memberId,
    memberName: row.memberName,
    amountCents: row.amountCents,
    billingCycle: row.billingCycle,
    status: row.status,
    startedOn: row.startedOn,
    trialEndsOn: row.trialEndsOn,
    cancelledOn: row.cancelledOn,
    remindDaysBefore: row.remindDaysBefore,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    parentCategoryName: row.parentCategoryName,
    categoryIcon: row.parentCategoryIcon ?? row.categoryIcon,
    accountId: row.accountId,
    accountName: row.accountName,
    autoRecord: row.autoRecord,
    recurringRuleId: row.recurringRuleId,
    url: row.url,
    note: row.note,
    ...evaluated,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  }
}

export async function loadSubscriptionsResponse(
  today: string,
  owner: LedgerScope = 'all',
): Promise<SubscriptionsResponse> {
  const rows = await baseSubscriptionsQuery()
  const dtos = rows
    .map((row) => toSubscriptionDto(row, today))
    .filter((item) => matchesSubscriptionScope(item, owner))

  const sorted = sortSubscriptions(dtos)
  return {
    today,
    subscriptions: sorted,
    summary: summarizeSubscriptions(sorted, owner),
  }
}

export async function loadSubscription(id: string, today: string): Promise<SubscriptionDto | null> {
  const rows = await baseSubscriptionsQuery().where(eq(subscriptions.id, id))
  const row = rows[0]
  return row ? toSubscriptionDto(row, today) : null
}

/** 订阅仅允许绑定支出类目，避免联动周期记账触发复合外键冲突。 */
export async function assertExpenseCategory(categoryId: string | null | undefined): Promise<void> {
  if (!categoryId) return
  const rows = await db()
    .select({ id: categories.id, kind: categories.kind })
    .from(categories)
    .where(eq(categories.id, categoryId))
    .limit(1)
  const found = rows[0]
  if (!found) {
    throw new ApiError(400, '指定的分类不存在', 'category_not_found')
  }
  if (found.kind !== 'expense') {
    throw new ApiError(400, '订阅只能关联支出分类', 'kind_mismatch')
  }
}

export async function assertAccountExists(accountId: string | null | undefined): Promise<void> {
  if (!accountId) return
  const rows = await db()
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.id, accountId))
    .limit(1)
  if (!rows[0]) {
    throw new ApiError(400, '指定的扣费账户不存在', 'account_not_found')
  }
}

export interface LinkedSubscriptionState {
  id: string
  name: string
  memberId: string | null
  amountCents: number
  billingCycle: SubscriptionCycle
  status: SubscriptionStatus
  startedOn: string
  trialEndsOn: string | null
  categoryId: string | null
  accountId: string | null
  autoRecord: boolean
  recurringRuleId: string | null
  note: string
}

export function buildLinkedRecurringValues(state: LinkedSubscriptionState) {
  const anchorDate = state.status === 'trial' && state.trialEndsOn ? state.trialEndsOn : state.startedOn
  const schedule = subscriptionToRecurrence(state.billingCycle, anchorDate)
  const trimmedNote = state.note.trim()
  const ruleNote = (trimmedNote ? `${state.name} · ${trimmedNote}` : state.name).slice(0, 500)
  const isActive = state.autoRecord && (state.status === 'active' || state.status === 'trial')

  return {
    memberId: state.memberId,
    kind: 'expense' as const,
    amountCents: state.amountCents,
    categoryId: state.categoryId,
    accountId: state.accountId,
    toAccountId: null,
    note: ruleNote,
    frequency: schedule.frequency,
    intervalCount: schedule.intervalCount,
    dayOfMonth: schedule.dayOfMonth,
    dayOfWeek: schedule.dayOfWeek,
    startsOn: anchorDate,
    endsOn: null,
    isActive,
  }
}

/**
 * 同步维护订阅关联的周期记账规则：
 * - autoRecord = true 时新建或更新规则，并在生效且到期时补记；
 * - autoRecord = false 时仅停用已有规则，保留历史流水。
 */
export async function syncLinkedRecurringRule(
  state: LinkedSubscriptionState,
  today: string,
): Promise<string | null> {
  if (!state.autoRecord) {
    if (state.recurringRuleId) {
      await db()
        .update(recurringRules)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(recurringRules.id, state.recurringRuleId))
    }
    return state.recurringRuleId
  }

  const values = buildLinkedRecurringValues(state)
  let ruleId = state.recurringRuleId

  if (ruleId) {
    const existingRows = await db()
      .select({ id: recurringRules.id, lastGeneratedOn: recurringRules.lastGeneratedOn })
      .from(recurringRules)
      .where(eq(recurringRules.id, ruleId))
      .limit(1)
    const existing = existingRows[0]

    if (existing) {
      const resetWatermark =
        existing.lastGeneratedOn !== null && values.startsOn < existing.lastGeneratedOn
          ? { lastGeneratedOn: previousDay(values.startsOn) }
          : {}
      await db()
        .update(recurringRules)
        .set({ ...values, ...resetWatermark, updatedAt: new Date() })
        .where(eq(recurringRules.id, ruleId))
    } else {
      ruleId = null
    }
  }

  if (!ruleId) {
    const [created] = await db()
      .insert(recurringRules)
      .values(values)
      .returning({ id: recurringRules.id })
    ruleId = created?.id ?? null

    if (ruleId) {
      await db()
        .update(subscriptions)
        .set({ recurringRuleId: ruleId, updatedAt: new Date() })
        .where(eq(subscriptions.id, state.id))
    }
  }

  if (values.isActive && values.startsOn <= today) {
    await catchUpAfterRuleSave(today)
  }

  return ruleId
}
