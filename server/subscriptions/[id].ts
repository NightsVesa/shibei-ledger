/** 订阅更新与删除接口，同步维护关联的周期记账规则。 */
import { eq } from 'drizzle-orm'
import { recurringRules, subscriptions } from '../../db/schema.ts'
import { db } from '../_lib/db.ts'
import { todayInAppZone } from '../_lib/period.ts'
import { checkedMemberId } from '../_lib/queries.ts'
import { ApiError, json, parseBody, route } from '../_lib/route.ts'
import {
  assertAccountExists,
  assertExpenseCategory,
  loadSubscription,
  syncLinkedRecurringRule,
} from '../_lib/subscriptions.ts'
import { pathId, subscriptionUpdateSchema } from '../_lib/validators.ts'

export default route({
  PATCH: async (req, res) => {
    const id = pathId(req)
    const input = parseBody(req, subscriptionUpdateSchema)
    const today = todayInAppZone()

    const existingRows = await db()
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, id))
      .limit(1)
    const existing = existingRows[0]
    if (!existing) {
      throw new ApiError(404, '这条订阅已经不存在了', 'subscription_not_found')
    }

    await Promise.all([
      input.memberId !== undefined && input.memberId !== null
        ? checkedMemberId(input.memberId)
        : Promise.resolve(null),
      input.categoryId !== undefined ? assertExpenseCategory(input.categoryId) : Promise.resolve(),
      input.accountId !== undefined ? assertAccountExists(input.accountId) : Promise.resolve(),
    ])

    const nextStatus = input.status ?? existing.status
    const nextTrialEndsOn =
      input.trialEndsOn !== undefined ? input.trialEndsOn : existing.trialEndsOn
    if (nextStatus === 'trial' && !nextTrialEndsOn) {
      throw new ApiError(400, '试用中的订阅必须填写试用到期日', 'invalid_subscription')
    }

    let nextCancelledOn =
      input.cancelledOn !== undefined ? input.cancelledOn : existing.cancelledOn
    if (input.cancelledOn === undefined && input.status !== undefined) {
      if (input.status === 'cancelled' && existing.status !== 'cancelled') {
        nextCancelledOn = today
      } else if (input.status === 'active' || input.status === 'trial') {
        nextCancelledOn = null
      }
    }

    const patch: Record<string, unknown> = { updatedAt: new Date() }
    for (const [key, value] of Object.entries(input)) {
      if (value !== undefined) patch[key] = value
    }
    if (nextCancelledOn !== existing.cancelledOn) {
      patch.cancelledOn = nextCancelledOn
    }

    await db().update(subscriptions).set(patch).where(eq(subscriptions.id, id))

    const merged = {
      id: existing.id,
      name: input.name ?? existing.name,
      memberId: input.memberId !== undefined ? input.memberId : existing.memberId,
      amountCents: input.amountCents ?? existing.amountCents,
      billingCycle: input.billingCycle ?? existing.billingCycle,
      status: nextStatus,
      startedOn: input.startedOn ?? existing.startedOn,
      trialEndsOn: nextTrialEndsOn,
      categoryId: input.categoryId !== undefined ? input.categoryId : existing.categoryId,
      accountId: input.accountId !== undefined ? input.accountId : existing.accountId,
      autoRecord: input.autoRecord ?? existing.autoRecord,
      recurringRuleId: existing.recurringRuleId,
      note: input.note ?? existing.note,
    }

    if (merged.autoRecord || merged.recurringRuleId) {
      await syncLinkedRecurringRule(merged, today)
    }

    json(res, 200, { subscription: await loadSubscription(id, today) })
  },

  DELETE: async (req, res) => {
    const id = pathId(req)

    const [deleted] = await db()
      .delete(subscriptions)
      .where(eq(subscriptions.id, id))
      .returning({ id: subscriptions.id, recurringRuleId: subscriptions.recurringRuleId })

    if (!deleted) {
      throw new ApiError(404, '这条订阅已经不存在了', 'subscription_not_found')
    }

    // 清理独占关联的周期规则；历史已入账流水通过 onDelete: 'set null' 完整保留。
    if (deleted.recurringRuleId) {
      await db().delete(recurringRules).where(eq(recurringRules.id, deleted.recurringRuleId))
    }

    json(res, 200, { ok: true })
  },
})
