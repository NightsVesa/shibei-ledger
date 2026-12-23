// @vitest-environment node
import { beforeEach, expect, test, vi } from 'vitest'
import type { ApiRequest, ApiResponse } from '../../server/_lib/http.ts'
import handler from '../../server/transactions/[id].ts'

const { read, set, loadRefundedTotal } = vi.hoisted(() => ({
  read: vi.fn(),
  set: vi.fn(() => ({ where: vi.fn() })),
  loadRefundedTotal: vi.fn(async () => 0),
}))
vi.mock('../../server/_lib/auth.ts', () => ({ requireSession: vi.fn() }))
vi.mock('../../server/_lib/db.ts', () => ({
  db: () => ({
    select: () => ({ from: () => ({ where: read }) }),
    update: () => ({ set }),
  }),
}))
vi.mock('../../server/_lib/queries.ts', () => ({
  checkedMemberId: vi.fn(),
  loadRefundedTotal,
  loadTransaction: async (id: string) => ({ id }),
}))

const id = '00000000-0000-4000-8000-000000000001'
const cash = '00000000-0000-4000-8000-000000000002'
const bank = '00000000-0000-4000-8000-000000000003'
const food = '00000000-0000-4000-8000-000000000004'
const salary = '00000000-0000-4000-8000-000000000005'
const expense = { id, kind: 'expense', amountCents: 30000, accountId: cash, categoryId: food, toAccountId: null }
const transfer = { id, kind: 'transfer', amountCents: 30000, accountId: cash, categoryId: null, toAccountId: bank }

async function patch(body: unknown) {
  let data = ''
  const res = { setHeader() {}, end(chunk: string) { data = chunk } } as unknown as ApiResponse
  await handler({ method: 'PATCH', headers: {}, params: { id }, body } as unknown as ApiRequest, res)
  return { status: res.statusCode, ...JSON.parse(data) }
}

beforeEach(() => {
  read.mockReset().mockResolvedValue([expense])
  set.mockClear()
  loadRefundedTotal.mockReset().mockResolvedValue(0)
})

test('支出改收入同时更新分类和金额', async () => {
  read.mockResolvedValueOnce([expense]).mockResolvedValueOnce([{ kind: 'income' }])
  const input = { kind: 'income', categoryId: salary, amountCents: 4000 }
  expect(await patch(input)).toEqual({ status: 200, transaction: { id } })
  expect(set).toHaveBeenCalledWith({ ...input, updatedAt: expect.any(Date) })
})

test('切换收支时校验沿用的分类，同类型换分类也检查是否存在', async () => {
  read.mockResolvedValueOnce([expense]).mockResolvedValueOnce([{ kind: 'expense' }])
  expect(await patch({ kind: 'income' })).toMatchObject({ status: 400, code: 'kind_mismatch' })
  read.mockResolvedValueOnce([expense]).mockResolvedValueOnce([])
  expect(await patch({ categoryId: food })).toMatchObject({ status: 400, code: 'category_not_found' })
  expect(set).not.toHaveBeenCalled()
})

test('支出改转账自动清空分类，沿用转出账户', async () => {
  const input = { kind: 'transfer', toAccountId: bank }
  expect(await patch(input)).toMatchObject({ status: 200 })
  expect(set).toHaveBeenCalledWith({ ...input, categoryId: null, updatedAt: expect.any(Date) })
})

test('转账改支出自动清空转入账户', async () => {
  read.mockResolvedValueOnce([transfer]).mockResolvedValueOnce([{ kind: 'expense' }])
  const input = { kind: 'expense', categoryId: food }
  expect(await patch(input)).toMatchObject({ status: 200 })
  expect(set).toHaveBeenCalledWith({ ...input, toAccountId: null, updatedAt: expect.any(Date) })
})

test.each([
  [expense, { kind: 'transfer' }, 'missing_to_account'],
  [expense, { kind: 'transfer', accountId: cash, toAccountId: cash }, 'same_account'],
  [transfer, { accountId: bank }, 'same_account'],
  [transfer, { toAccountId: cash }, 'same_account'],
  [transfer, { accountId: null }, 'same_account'],
  [transfer, { toAccountId: null }, 'missing_to_account'],
  [expense, { toAccountId: bank }, 'invalid_input'],
  [transfer, { categoryId: food }, 'invalid_input'],
])('拒绝无效账户或分类组合 %j + %j', async (existing, input, code) => {
  read.mockResolvedValueOnce([existing])
  expect(await patch(input)).toMatchObject({ status: 400, code })
  expect(set).not.toHaveBeenCalled()
})

test('已有退款的支出禁止改类型或把金额改小到低于已退总额', async () => {
  loadRefundedTotal.mockResolvedValue(12000)

  expect(await patch({ kind: 'income', categoryId: salary })).toMatchObject({ status: 400, code: 'has_refunds' })
  expect(await patch({ kind: 'transfer', toAccountId: bank })).toMatchObject({ status: 400, code: 'has_refunds' })
  expect(await patch({ amountCents: 11999 })).toMatchObject({ status: 400, code: 'refund_exceeds_amount' })
  expect(set).not.toHaveBeenCalled()

  // 允许把原金额调整为大于等于已退总额
  expect(await patch({ amountCents: 12000 })).toMatchObject({ status: 200, transaction: { id } })
  expect(set).toHaveBeenCalledWith({ amountCents: 12000, updatedAt: expect.any(Date) })
})

test('GET /api/transactions/:id 返回单笔账目', async () => {
  let data = ''
  const res = { setHeader() {}, end(chunk: string) { data = chunk } } as unknown as ApiResponse
  await handler({ method: 'GET', headers: {}, params: { id } } as unknown as ApiRequest, res)
  expect(res.statusCode).toBe(200)
  expect(JSON.parse(data)).toEqual({ transaction: { id } })
})
