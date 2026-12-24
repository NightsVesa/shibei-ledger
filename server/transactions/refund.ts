/** 修改或撤销单笔退款记录，校验总额上限并回读原账目。 */
import { and, eq } from 'drizzle-orm'
import { accounts, transactionRefunds, transactions } from '../../db/schema.ts'
import { db } from '../_lib/db.ts'
import { loadRefundedTotal, loadTransaction } from '../_lib/queries.ts'
import { ApiError, json, parseBody, route } from '../_lib/route.ts'
import { pathId, pathRefundId, transactionRefundUpdateSchema } from '../_lib/validators.ts'

export default route({
  PATCH: async (req, res) => {
    const transactionId = pathId(req)
    const refundId = pathRefundId(req)
    const input = parseBody(req, transactionRefundUpdateSchema)

    const [[existing], [parent], alreadyRefunded] = await Promise.all([
      db()
        .select({
          id: transactionRefunds.id,
          transactionId: transactionRefunds.transactionId,
          amountCents: transactionRefunds.amountCents,
        })
        .from(transactionRefunds)
        .where(and(eq(transactionRefunds.id, refundId), eq(transactionRefunds.transactionId, transactionId))),
      db()
        .select({ id: transactions.id, kind: transactions.kind, amountCents: transactions.amountCents })
        .from(transactions)
        .where(eq(transactions.id, transactionId)),
      input.amountCents !== undefined ? loadRefundedTotal(transactionId) : Promise.resolve(0),
    ])

    if (!existing) {
      throw new ApiError(404, '退款记录不存在或已被删除', 'refund_not_found')
    }

    if (!parent) {
      throw new ApiError(404, '原账目不存在或已被删除', 'transaction_not_found')
    }

    const patch: Partial<typeof transactionRefunds.$inferInsert> = { updatedAt: new Date() }

    if (input.amountCents !== undefined) {
      const otherRefunded = Math.max(0, alreadyRefunded - existing.amountCents)
      const maxAllowed = Math.max(0, parent.amountCents - otherRefunded)
      if (input.amountCents > maxAllowed) {
        throw new ApiError(
          400,
          `退款金额超出剩余可退额度（最多可退 ¥${(maxAllowed / 100).toFixed(2)}）`,
          'refund_exceeds_amount',
        )
      }
      patch.amountCents = input.amountCents
    }

    if (input.occurredOn !== undefined) patch.occurredOn = input.occurredOn
    if (input.note !== undefined) patch.note = input.note

    if (input.accountId !== undefined) {
      if (input.accountId !== null) {
        const [account] = await db()
          .select({ id: accounts.id })
          .from(accounts)
          .where(eq(accounts.id, input.accountId))
        if (!account) {
          throw new ApiError(400, '所选退款入账账户不存在', 'account_not_found')
        }
      }
      patch.accountId = input.accountId
    }

    await db()
      .update(transactionRefunds)
      .set(patch)
      .where(and(eq(transactionRefunds.id, refundId), eq(transactionRefunds.transactionId, transactionId)))

    const transaction = await loadTransaction(transactionId)
    if (!transaction) throw new ApiError(404, '原账目不存在或已被删除', 'transaction_not_found')
    const refund = transaction.refunds?.find((item) => item.id === refundId) ?? null
    json(res, 200, { refund, transaction })
  },

  DELETE: async (req, res) => {
    const transactionId = pathId(req)
    const refundId = pathRefundId(req)

    const [existing] = await db()
      .select({ id: transactionRefunds.id })
      .from(transactionRefunds)
      .where(and(eq(transactionRefunds.id, refundId), eq(transactionRefunds.transactionId, transactionId)))

    if (!existing) {
      throw new ApiError(404, '退款记录不存在或已被删除', 'refund_not_found')
    }

    await db()
      .delete(transactionRefunds)
      .where(and(eq(transactionRefunds.id, refundId), eq(transactionRefunds.transactionId, transactionId)))

    const transaction = await loadTransaction(transactionId)
    json(res, 200, { ok: true, transaction })
  },
})
