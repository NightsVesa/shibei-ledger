/** 订阅列表与新建接口，支持视角筛选与自动入账周期规则联动。 */
import { subscriptions } from '../../db/schema.ts'
import { db } from '../_lib/db.ts'
import { todayInAppZone } from '../_lib/period.ts'
import { checkedMemberId } from '../_lib/queries.ts'
import { ApiError, json, parseBody, parseQuery, route } from '../_lib/route.ts'
import {
  assertAccountExists,
  assertExpenseCategory,
  loadSubscription,
  loadSubscriptionsResponse,
  syncLinkedRecurringRule,
} from '../_lib/subscriptions.ts'
import { subscriptionCreateSchema, subscriptionQuerySchema } from '../_lib/validators.ts'

export default route({
  GET: async (req, res) => {
    const query = parseQuery(req, subscriptionQuerySchema)
    const today = todayInAppZone()
    const payload = await loadSubscriptionsResponse(today, query.owner ?? 'all')
    json(res, 200, payload)
  },

  POST: async (req, res) => {
    const input = parseBody(req, subscriptionCreateSchema)
    const today = todayInAppZone()

    const [memberId] = await Promise.all([
      checkedMemberId(input.memberId),
      assertExpenseCategory(input.categoryId),
      assertAccountExists(input.accountId),
    ])

    const cancelledOn =
      input.status === 'cancelled' ? (input.cancelledOn ?? today) : (input.cancelledOn ?? null)

    const [created] = await db()
      .insert(subscriptions)
      .values({
        name: input.name,
        icon: input.icon,
        memberId,
        amountCents: input.amountCents,
        billingCycle: input.billingCycle,
        status: input.status,
        startedOn: input.startedOn,
        trialEndsOn: input.trialEndsOn ?? null,
        cancelledOn,
        remindDaysBefore: input.remindDaysBefore ?? null,
        categoryId: input.categoryId ?? null,
        accountId: input.accountId ?? null,
        autoRecord: input.autoRecord,
        url: input.url ?? null,
        note: input.note,
      })
      .returning({ id: subscriptions.id })

    if (!created) {
      throw new ApiError(500, '订阅创建失败，请重试', 'insert_failed')
    }

    if (input.autoRecord) {
      await syncLinkedRecurringRule(
        {
          id: created.id,
          name: input.name,
          memberId,
          amountCents: input.amountCents,
          billingCycle: input.billingCycle,
          status: input.status,
          startedOn: input.startedOn,
          trialEndsOn: input.trialEndsOn ?? null,
          categoryId: input.categoryId ?? null,
          accountId: input.accountId ?? null,
          autoRecord: input.autoRecord,
          recurringRuleId: null,
          note: input.note,
        },
        today,
      )
    }

    json(res, 201, { subscription: await loadSubscription(created.id, today) })
  },
})
