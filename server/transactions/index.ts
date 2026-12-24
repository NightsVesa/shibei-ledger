/** 流水列表与新建，由服务端统一计算按日分组与合计。 */
import type { DayGroupDto, DayRefundDto, TransactionDto, TransactionListResponse } from '../../shared/contracts.ts'
import { netAmountCentsOf } from '../../shared/refunds.ts'
import { transactions } from '../../db/schema.ts'
import { db } from '../_lib/db.ts'
import { monthRange, todayInAppTimeZone } from '../_lib/period.ts'
import { checkedMemberId, loadDayRefunds, loadTransaction, loadTransactions, type TransactionFilter } from '../_lib/queries.ts'
import { ApiError, json, parseBody, parseQuery, route } from '../_lib/route.ts'
import { transactionCreateSchema, transactionQuerySchema } from '../_lib/validators.ts'

/** 按日分组；支出按净额汇总，退款日明细合入对应日期但不计入当日收支合计。 */
export function groupByDay(
  items: TransactionDto[],
  hasMore: boolean,
  refundItems: DayRefundDto[] = [],
): DayGroupDto[] {
  const byDate = new Map<string, DayGroupDto>()

  function groupFor(date: string): DayGroupDto {
    let group = byDate.get(date)
    if (!group) {
      group = {
        date,
        expenseCents: 0,
        incomeCents: 0,
        items: [],
        refundItems: [],
        partial: false,
      }
      byDate.set(date, group)
    }
    return group
  }

  for (const item of items) {
    const current = groupFor(item.occurredOn)
    current.items.push(item)
    if (item.kind === 'expense') current.expenseCents += netAmountCentsOf(item)
    else if (item.kind === 'income') current.incomeCents += item.amountCents
    // 转账两边相抵，既不计入支出也不计入收入，所以这里没有分支
  }

  for (const refund of refundItems) {
    const current = groupFor(refund.occurredOn)
    current.refundItems!.push(refund)
  }

  const lastTxnDate = items.at(-1)?.occurredOn
  if (hasMore && lastTxnDate) {
    const lastGroup = byDate.get(lastTxnDate)
    if (lastGroup) lastGroup.partial = true
  }

  return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date))
}

export default route({
  GET: async (req, res) => {
    const query = parseQuery(req, transactionQuerySchema)

    let from: string
    let to: string

    if (query.month) {
      ;({ from, to } = monthRange(query.month))
    } else if (query.from && query.to) {
      from = query.from
      to = query.to
    } else {
      // 缺省给当月。客户端应该总是显式传月份 —— 它才知道用户的时区。
      const today = todayInAppTimeZone(process.env.APP_TIME_ZONE ?? 'Asia/Shanghai')
      ;({ from, to } = monthRange(today.slice(0, 7)))
    }

    if (from > to) {
      throw new ApiError(400, '起始日期不能晚于结束日期', 'invalid_range')
    }

    const filter: TransactionFilter = { from, to, limit: query.limit }
    if (query.owner) filter.owner = query.owner
    if (query.categoryId) filter.categoryId = query.categoryId
    if (query.accountId) filter.accountId = query.accountId

    const [{ items, totalCount }, refundItems] = await Promise.all([
      loadTransactions(filter),
      loadDayRefunds(filter),
    ])
    const hasMore = totalCount > items.length
    const days = groupByDay(items, hasMore, refundItems)

    const expenseCents = items.reduce((s, i) => (i.kind === 'expense' ? s + netAmountCentsOf(i) : s), 0)
    const incomeCents = items.reduce((s, i) => (i.kind === 'income' ? s + i.amountCents : s), 0)

    const payload: TransactionListResponse = {
      from,
      to,
      limit: query.limit,
      hasMore,
      totalCount,
      // 合计仅覆盖返回记录，区间全量合计由 summary 提供。
      totals: {
        expenseCents,
        incomeCents,
        balanceCents: incomeCents - expenseCents,
        count: items.length,
      },
      days,
    }

    json(res, 200, payload)
  },

  POST: async (req, res) => {
    const input = parseBody(req, transactionCreateSchema)

    // nullish → null：让 CHECK 约束看到的是明确的 NULL 而不是 undefined
    const [created] = await db()
      .insert(transactions)
      .values({
        id: input.id,
        memberId: await checkedMemberId(input.memberId),
        kind: input.kind,
        amountCents: input.amountCents,
        occurredOn: input.occurredOn,
        categoryId: input.kind === 'transfer' ? null : (input.categoryId ?? null),
        accountId: input.accountId ?? null,
        toAccountId: input.kind === 'transfer' ? (input.toAccountId ?? null) : null,
        note: input.note,
      })
      .onConflictDoNothing({ target: transactions.id })
      .returning({ id: transactions.id })

    // 客户端先持久化 UUID；成功响应丢失后重试仍返回原账目。
    if (!created && !input.id) throw new ApiError(500, '账目写入失败', 'insert_failed')

    // 新建账目尚无退款记录，跳过多余的退款查询往返；幂等重放（!created）仍完整回读。
    const dto = created ? await loadTransaction(created.id, false) : await loadTransaction(input.id!)
    if (!dto) throw new ApiError(500, '账目写入失败', 'insert_failed')
    json(res, created ? 201 : 200, { transaction: dto })
  },
})
