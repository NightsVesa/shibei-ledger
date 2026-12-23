// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { ApiRequest, ApiResponse } from '../../server/_lib/http.ts'
import type { DayRefundDto, TransactionDto } from '../../shared/contracts.ts'
import refundsHandler from '../../server/transactions/refunds.ts'
import refundHandler from '../../server/transactions/refund.ts'
import { groupByDay } from '../../server/transactions/index.ts'

const { selectQueue, insertValues, updateSet, deleteWhere, loadRefundedTotal, loadTransaction } = vi.hoisted(() => ({
  selectQueue: [] as unknown[],
  insertValues: vi.fn(),
  updateSet: vi.fn(),
  deleteWhere: vi.fn(),
  loadRefundedTotal: vi.fn(async () => 0),
  loadTransaction: vi.fn(),
}))

vi.mock('../../server/_lib/auth.ts', () => ({ requireSession: vi.fn() }))
vi.mock('../../server/_lib/db.ts', () => ({
  db: () => ({
    select: () => ({
      from: () => ({
        where: async () => selectQueue.shift() ?? [],
      }),
    }),
    insert: () => ({
      values: (val: unknown) => {
        insertValues(val)
        return {
          returning: async () => [{ id: REFUND_ID }],
        }
      },
    }),
    update: () => ({
      set: (patch: unknown) => {
        updateSet(patch)
        return { where: async () => undefined }
      },
    }),
    delete: () => ({
      where: async (cond: unknown) => {
        deleteWhere(cond)
      },
    }),
  }),
}))
vi.mock('../../server/_lib/queries.ts', () => ({
  checkedMemberId: vi.fn(),
  loadDayRefunds: vi.fn(async () => []),
  loadTransactions: vi.fn(async () => ({ items: [], totalCount: 0 })),
  loadRefundedTotal,
  loadTransaction,
}))

const TXN_ID = '00000000-0000-4000-8000-000000000001'
const REFUND_ID = '00000000-0000-4000-8000-000000000011'
const ACC_ORIG = '00000000-0000-4000-8000-000000000002'
const ACC_ALT = '00000000-0000-4000-8000-000000000003'

async function call(
  handler: typeof refundsHandler,
  method: string,
  params: Record<string, string>,
  body?: unknown,
) {
  let data = ''
  const res = {
    statusCode: 0,
    headersSent: false,
    writableEnded: false,
    setHeader() {},
    end(chunk: string) { data = chunk },
  } as unknown as ApiResponse
  await handler({ method, headers: {}, params, body } as unknown as ApiRequest, res)
  return { status: res.statusCode, body: JSON.parse(data) }
}

beforeEach(() => {
  selectQueue.length = 0
  insertValues.mockReset()
  updateSet.mockReset()
  deleteWhere.mockReset()
  loadRefundedTotal.mockReset().mockResolvedValue(0)
  loadTransaction.mockReset().mockResolvedValue({
    id: TXN_ID,
    kind: 'expense',
    amountCents: 30000,
    refundedCents: 10000,
    refunds: [
      {
        id: REFUND_ID,
        transactionId: TXN_ID,
        amountCents: 10000,
        occurredOn: '2026-05-02',
        accountId: ACC_ORIG,
        accountName: '支付宝',
        note: '退差价',
        createdAt: '2026-05-02T01:00:00.000Z',
      },
    ],
  })
})

describe('POST /api/transactions/:id/refunds', () => {
  test('为支出创建部分退款，未传账户时默认沿用原付款账户', async () => {
    selectQueue.push(
      [{ id: TXN_ID, kind: 'expense', amountCents: 30000, accountId: ACC_ORIG }],
      [{ id: ACC_ORIG }],
    )
    const res = await call(refundsHandler, 'POST', { id: TXN_ID }, {
      amountCents: 10000,
      occurredOn: '2026-05-02',
      note: '退差价',
    })
    expect(res.status).toBe(201)
    expect(insertValues).toHaveBeenCalledWith({
      transactionId: TXN_ID,
      amountCents: 10000,
      occurredOn: '2026-05-02',
      accountId: ACC_ORIG,
      note: '退差价',
    })
    expect(res.body.refund.id).toBe(REFUND_ID)
    expect(res.body.transaction.refundedCents).toBe(10000)
  })

  test('支持指定不同于原付款账户的退款入账账户', async () => {
    selectQueue.push(
      [{ id: TXN_ID, kind: 'expense', amountCents: 30000, accountId: ACC_ORIG }],
      [{ id: ACC_ALT }],
    )
    const res = await call(refundsHandler, 'POST', { id: TXN_ID }, {
      amountCents: 30000,
      occurredOn: '2026-05-02',
      accountId: ACC_ALT,
    })
    expect(res.status).toBe(201)
    expect(insertValues).toHaveBeenCalledWith(expect.objectContaining({ accountId: ACC_ALT }))
  })

  test('拒绝非支出账目、超额退款、不存在的原账目或账户', async () => {
    selectQueue.push([])
    expect(await call(refundsHandler, 'POST', { id: TXN_ID }, {
      amountCents: 1000, occurredOn: '2026-05-02',
    })).toMatchObject({ status: 404, body: { code: 'transaction_not_found' } })

    selectQueue.push([{ id: TXN_ID, kind: 'income', amountCents: 30000, accountId: ACC_ORIG }])
    expect(await call(refundsHandler, 'POST', { id: TXN_ID }, {
      amountCents: 1000, occurredOn: '2026-05-02',
    })).toMatchObject({ status: 400, body: { code: 'invalid_refund_target' } })

    selectQueue.push([{ id: TXN_ID, kind: 'expense', amountCents: 30000, accountId: ACC_ORIG }])
    loadRefundedTotal.mockResolvedValueOnce(25000)
    expect(await call(refundsHandler, 'POST', { id: TXN_ID }, {
      amountCents: 6000, occurredOn: '2026-05-02',
    })).toMatchObject({ status: 400, body: { code: 'refund_exceeds_amount' } })

    selectQueue.push(
      [{ id: TXN_ID, kind: 'expense', amountCents: 30000, accountId: ACC_ORIG }],
      [],
    )
    expect(await call(refundsHandler, 'POST', { id: TXN_ID }, {
      amountCents: 5000, occurredOn: '2026-05-02', accountId: ACC_ALT,
    })).toMatchObject({ status: 400, body: { code: 'account_not_found' } })
    expect(insertValues).not.toHaveBeenCalled()
  })
})

describe('PATCH & DELETE /api/transactions/:id/refunds/:refundId', () => {
  test('修改退款金额在允许范围内成功，超出剩余额度被拒绝', async () => {
    // 原支出 30000，本笔原退 10000，已累计退 22000（其他退款 12000），本笔最多可改为 18000
    loadRefundedTotal.mockResolvedValue(22000)

    selectQueue.push(
      [{ id: REFUND_ID, transactionId: TXN_ID, amountCents: 10000 }],
      [{ id: TXN_ID, kind: 'expense', amountCents: 30000 }],
    )
    expect(await call(refundHandler, 'PATCH', { id: TXN_ID, refundId: REFUND_ID }, {
      amountCents: 18001,
    })).toMatchObject({ status: 400, body: { code: 'refund_exceeds_amount' } })
    expect(updateSet).not.toHaveBeenCalled()

    selectQueue.push(
      [{ id: REFUND_ID, transactionId: TXN_ID, amountCents: 10000 }],
      [{ id: TXN_ID, kind: 'expense', amountCents: 30000 }],
      [{ id: ACC_ALT }],
    )
    expect(await call(refundHandler, 'PATCH', { id: TXN_ID, refundId: REFUND_ID }, {
      amountCents: 18000,
      accountId: ACC_ALT,
      note: '追加退款',
    })).toMatchObject({ status: 200 })
    expect(updateSet).toHaveBeenCalledWith({
      amountCents: 18000,
      accountId: ACC_ALT,
      note: '追加退款',
      updatedAt: expect.any(Date),
    })
  })

  test('撤销退款返回更新后的原账目，不存在时返回 404', async () => {
    selectQueue.push([])
    expect(await call(refundHandler, 'DELETE', { id: TXN_ID, refundId: REFUND_ID }))
      .toMatchObject({ status: 404, body: { code: 'refund_not_found' } })

    selectQueue.push([{ id: REFUND_ID }])
    expect(await call(refundHandler, 'DELETE', { id: TXN_ID, refundId: REFUND_ID }))
      .toMatchObject({ status: 200, body: { ok: true, transaction: { id: TXN_ID } } })
    expect(deleteWhere).toHaveBeenCalledTimes(1)
  })
})

describe('groupByDay 退款日双展示与净支出汇总', () => {
  test('原支出日按净额汇总，退款日生成条目但不影响当日收支合计', () => {
    const expense: TransactionDto = {
      id: TXN_ID,
      memberId: null,
      memberName: null,
      kind: 'expense',
      amountCents: 30000,
      refundedCents: 10000,
      refunds: [],
      occurredOn: '2026-04-28',
      note: '运动鞋',
      categoryId: 'cat-1',
      categoryName: '服饰',
      parentCategoryId: 'cat-root',
      parentCategoryName: '购物',
      categoryIcon: 'ShoppingBag',
      accountId: ACC_ORIG,
      accountName: '支付宝',
      toAccountId: null,
      toAccountName: null,
      recurringRuleId: null,
      createdAt: '2026-04-28T10:00:00.000Z',
    }
    const dayRefund: DayRefundDto = {
      id: REFUND_ID,
      transactionId: TXN_ID,
      amountCents: 10000,
      occurredOn: '2026-04-30',
      accountId: ACC_ORIG,
      accountName: '支付宝',
      note: '退差价',
      createdAt: '2026-04-30T10:00:00.000Z',
      transactionOccurredOn: '2026-04-28',
      transactionAmountCents: 30000,
      transactionKind: 'expense',
      memberId: null,
      memberName: null,
      categoryId: 'cat-1',
      categoryName: '服饰',
      parentCategoryId: 'cat-root',
      parentCategoryName: '购物',
      categoryIcon: 'ShoppingBag',
      transactionNote: '运动鞋',
    }

    const days = groupByDay([expense], false, [dayRefund])
    expect(days.map((d) => d.date)).toEqual(['2026-04-30', '2026-04-28'])
    expect(days[0]).toMatchObject({
      date: '2026-04-30',
      expenseCents: 0,
      incomeCents: 0,
      items: [],
      refundItems: [dayRefund],
    })
    expect(days[1]).toMatchObject({
      date: '2026-04-28',
      expenseCents: 20000,
      incomeCents: 0,
      items: [expense],
      refundItems: [],
    })
  })
})
