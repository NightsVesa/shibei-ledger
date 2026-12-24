/** 为支出账目新增退款（支持全额或多次部分退款）。 */
import { eq } from 'drizzle-orm'
import { accounts, transactionRefunds, transactions } from '../../db/schema.ts'
import { db } from '../_lib/db.ts'
import { loadRefundedTotal, loadTransaction } from '../_lib/queries.ts'
import { ApiError, json, parseBody, route } from '../_lib/route.ts'
import { pathId, transactionRefundCreateSchema } from '../_lib/validators.ts'

export default route({
  POST: async (req, res) => {
    const transactionId = pathId(req)
    const input = parseBody(req, transactionRefundCreateSchema)

    const [[parent], alreadyRefunded] = await Promise.all([
      db()
        .select({
          id: transactions.id,
          kind: transactions.kind,
          amountCents: transactions.amountCents,
          accountId: transactions.accountId,
        })
        .from(transactions)
        .where(eq(transactions.id, transactionId)),
      loadRefundedTotal(transactionId),
    ])

    if (!parent) {
      throw new ApiError(404, '原账目不存在或已被删除', 'transaction_not_found')
    }

    if (parent.kind !== 'expense') {
      throw new ApiError(400, '只有支出账目才能发起退款', 'invalid_refund_target')
    }

    const remaining = parent.amountCents - alreadyRefunded
    if (input.amountCents > remaining) {
      throw new ApiError(
        400,
        `退款金额超出剩余可退额度（最多可退 ¥${(Math.max(0, remaining) / 100).toFixed(2)}）`,
        'refund_exceeds_amount',
      )
    }

    const accountId = input.accountId !== undefined ? input.accountId : parent.accountId
    if (accountId !== null) {
      const [account] = await db()
        .select({ id: accounts.id })
        .from(accounts)
        .where(eq(accounts.id, accountId))
      if (!account) {
        throw new ApiError(400, '所选退款入账账户不存在', 'account_not_found')
      }
    }

    const [created] = await db()
      .insert(transactionRefunds)
      .values({
        transactionId,
        amountCents: input.amountCents,
        occurredOn: input.occurredOn,
        accountId,
        note: input.note,
      })
      .returning({ id: transactionRefunds.id })

    if (!created) throw new ApiError(500, '退款写入失败', 'insert_failed')

    const transaction = await loadTransaction(transactionId)
    if (!transaction) throw new ApiError(500, '退款写入失败', 'insert_failed')
    const refund = transaction.refunds?.find((item) => item.id === created.id) ?? null
    json(res, 201, { refund, transaction })
  },
})
