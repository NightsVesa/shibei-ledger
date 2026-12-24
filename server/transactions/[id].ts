/** 修改与删除账目，按更新后的类型校验分类和账户。 */
import { eq } from 'drizzle-orm'
import { categories, transactions } from '../../db/schema.ts'
import { db } from '../_lib/db.ts'
import { checkedMemberId, loadRefundedTotal, loadTransaction } from '../_lib/queries.ts'
import { ApiError, json, parseBody, route } from '../_lib/route.ts'
import { pathId, transactionUpdateSchema } from '../_lib/validators.ts'

export default route({
  GET: async (req, res) => {
    const id = pathId(req)
    const dto = await loadTransaction(id)
    if (!dto) throw new ApiError(404, '找不到了，可能已经被删除', 'transaction_not_found')
    json(res, 200, { transaction: dto })
  },

  PATCH: async (req, res) => {
    const id = pathId(req)
    const input = parseBody(req, transactionUpdateSchema)

    const [existing] = await db()
      .select({
        id: transactions.id,
        kind: transactions.kind,
        amountCents: transactions.amountCents,
        categoryId: transactions.categoryId,
        accountId: transactions.accountId,
        toAccountId: transactions.toAccountId,
      })
      .from(transactions)
      .where(eq(transactions.id, id))

    if (!existing) throw new ApiError(404, '找不到了，可能已经被删除', 'transaction_not_found')

    const nextKind = input.kind ?? existing.kind
    const kindChanged = nextKind !== existing.kind
    const nextAmountCents = input.amountCents ?? existing.amountCents
    const nextAccountId = input.accountId !== undefined ? input.accountId : existing.accountId
    const nextCategoryId = input.categoryId !== undefined ? input.categoryId : existing.categoryId
    const nextToAccountId = input.toAccountId !== undefined ? input.toAccountId : existing.toAccountId

    // 先完成纯内存形态校验，再并行执行所需的数据库校验查询，降低 Neon HTTP 串行往返延迟。
    if (nextKind === 'transfer') {
      if (input.categoryId != null) throw new ApiError(400, '转账不能有分类', 'invalid_input')
      if (nextToAccountId === null) {
        throw new ApiError(400, '转账必须有一个转入账户', 'missing_to_account')
      }
      if (nextAccountId === null || nextAccountId === nextToAccountId) {
        throw new ApiError(400, '转账的转出与转入账户必须是两个不同的账户', 'same_account')
      }
    } else if (input.toAccountId != null) {
      throw new ApiError(400, '只有转账才能指定转入账户', 'invalid_input')
    }

    const needsRefundCheck = existing.kind === 'expense' && (kindChanged || input.amountCents !== undefined)
    const needsCategoryCheck = nextKind !== 'transfer' && nextCategoryId !== null && (kindChanged || input.categoryId !== undefined)

    const [refundedCents, checkedMember, categoryRows] = await Promise.all([
      needsRefundCheck ? loadRefundedTotal(id) : Promise.resolve(0),
      input.memberId !== undefined ? checkedMemberId(input.memberId) : Promise.resolve(undefined),
      needsCategoryCheck
        ? db().select({ kind: categories.kind }).from(categories).where(eq(categories.id, nextCategoryId!))
        : Promise.resolve(undefined),
    ])

    if (needsRefundCheck && refundedCents > 0) {
      if (nextKind !== 'expense') {
        throw new ApiError(400, '已有退款记录的支出不能更改类型，请先删除退款记录', 'has_refunds')
      }
      if (nextAmountCents < refundedCents) {
        throw new ApiError(
          400,
          `支出金额不能小于已退款总额（¥${(refundedCents / 100).toFixed(2)}）`,
          'refund_exceeds_amount',
        )
      }
    }

    if (needsCategoryCheck) {
      const category = categoryRows?.[0]
      if (!category) throw new ApiError(400, '所选分类不存在', 'category_not_found')
      if (category.kind !== nextKind) {
        throw new ApiError(400, '分类与收支类型不匹配，请重新选择分类', 'kind_mismatch')
      }
    }

    const patch: Partial<typeof transactions.$inferInsert> = { updatedAt: new Date() }
    if (input.kind !== undefined) patch.kind = input.kind
    if (input.memberId !== undefined) patch.memberId = checkedMember
    if (input.amountCents !== undefined) patch.amountCents = input.amountCents
    if (input.occurredOn !== undefined) patch.occurredOn = input.occurredOn
    if (input.note !== undefined) patch.note = input.note
    if (input.accountId !== undefined) patch.accountId = nextAccountId
    if (nextKind === 'transfer') {
      if (existing.categoryId !== null || input.categoryId === null) patch.categoryId = null
      if (input.toAccountId !== undefined) patch.toAccountId = nextToAccountId
    } else {
      if (existing.toAccountId !== null || input.toAccountId === null) patch.toAccountId = null
      if (input.categoryId !== undefined) patch.categoryId = nextCategoryId
    }

    await db().update(transactions).set(patch).where(eq(transactions.id, id))

    json(res, 200, { transaction: await loadTransaction(id) })
  },

  DELETE: async (req, res) => {
    const id = pathId(req)

    const [existing] = await db()
      .select({ id: transactions.id })
      .from(transactions)
      .where(eq(transactions.id, id))

    if (!existing) throw new ApiError(404, '找不到了，可能已经被删除', 'transaction_not_found')

    await db().delete(transactions).where(eq(transactions.id, id))
    json(res, 200, { ok: true })
  },
})
