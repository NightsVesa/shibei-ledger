// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { ApiRequest, ApiResponse, Handler } from '../../server/_lib/http.ts'
import listCreateHandler from '../../server/subscriptions/index.ts'
import itemHandler from '../../server/subscriptions/[id].ts'

const {
  mockSelect,
  mockInsert,
  mockUpdate,
  mockDelete,
  mockRequireAuth,
  mockCheckedMemberId,
  mockCatchUpAfterRuleSave,
} = vi.hoisted(() => ({
  mockSelect: vi.fn(),
  mockInsert: vi.fn(),
  mockUpdate: vi.fn(),
  mockDelete: vi.fn(),
  mockRequireAuth: vi.fn(),
  mockCheckedMemberId: vi.fn(),
  mockCatchUpAfterRuleSave: vi.fn(),
}))

vi.mock('../../server/_lib/db.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../server/_lib/db.ts')>(),
  db: () => ({
    select: mockSelect,
    insert: mockInsert,
    update: mockUpdate,
    delete: mockDelete,
  }),
}))

vi.mock('../../server/_lib/auth.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../server/_lib/auth.ts')>(),
  requireSession: mockRequireAuth,
}))

vi.mock('../../server/_lib/queries.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../server/_lib/queries.ts')>(),
  checkedMemberId: mockCheckedMemberId,
}))

vi.mock('../../server/_lib/recurring.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../server/_lib/recurring.ts')>(),
  catchUpAfterRuleSave: mockCatchUpAfterRuleSave,
}))

vi.mock('../../server/_lib/period.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../server/_lib/period.ts')>(),
  todayInAppZone: () => '2026-12-18',
}))

const SUB_ID = '11111111-1111-4111-8111-111111111111'
const RULE_ID = '22222222-2222-4222-8222-222222222222'
const MEMBER_ID = '33333333-3333-4333-8333-333333333333'
const CAT_ID = '44444444-4444-4444-8444-444444444444'
const ACC_ID = '55555555-5555-4555-8555-555555555555'

const BASE_ROW = {
  id: SUB_ID,
  name: 'iCloud+',
  icon: 'Cloud',
  memberId: MEMBER_ID,
  memberName: '我',
  amountCents: 2100,
  billingCycle: 'monthly' as const,
  status: 'active' as const,
  startedOn: '2026-01-20',
  trialEndsOn: null,
  cancelledOn: null,
  remindDaysBefore: 3,
  categoryId: CAT_ID,
  categoryName: '订阅会员',
  parentCategoryName: '娱乐',
  categoryIcon: null,
  parentCategoryIcon: 'Gamepad2',
  accountId: ACC_ID,
  accountName: '支付宝',
  autoRecord: true,
  recurringRuleId: RULE_ID,
  url: 'https://www.icloud.com',
  note: '200GB',
  createdAt: new Date('2026-01-20T00:00:00.000Z'),
  updatedAt: new Date('2026-12-01T00:00:00.000Z'),
}

function mockJoinedSelect(rows: unknown[], withWhere = false) {
  const leaf = withWhere ? { where: async () => rows } : Promise.resolve(rows)
  const join4 = () => leaf
  const join3 = () => ({ leftJoin: join4 })
  const join2 = () => ({ leftJoin: join3 })
  const join1 = () => ({ leftJoin: join2 })
  return { from: () => ({ leftJoin: join1 }) }
}

async function call(
  handler: Handler,
  options: {
    method?: string
    body?: unknown
    params?: Record<string, string>
    query?: Record<string, string>
  },
) {
  let text = ''
  const req = {
    method: options.method ?? 'GET',
    body: options.body,
    params: options.params ?? {},
    query: options.query ?? {},
    headers: { host: 'localhost:5173' },
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as ApiRequest
  const res = {
    statusCode: 0,
    headersSent: false,
    writableEnded: false,
    setHeader: () => {},
    end: (chunk: string) => {
      text = chunk
    },
  } as unknown as ApiResponse
  await handler(req, res)
  return { status: res.statusCode, body: JSON.parse(text) }
}

beforeEach(() => {
  mockSelect.mockReset()
  mockInsert.mockReset()
  mockUpdate.mockReset()
  mockDelete.mockReset()
  mockRequireAuth.mockReset().mockResolvedValue(undefined)
  mockCheckedMemberId.mockReset().mockImplementation(async (id: string | null | undefined) => id ?? null)
  mockCatchUpAfterRuleSave.mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('订阅管理 API', () => {
  test('GET /api/subscriptions 按视角筛选并返回提醒与月均/年化汇总', async () => {
    const sharedRow = {
      ...BASE_ROW,
      id: '99999999-9999-4999-8999-999999999999',
      name: '家庭宽带视频',
      memberId: null,
      memberName: null,
      amountCents: 12000,
      billingCycle: 'yearly' as const,
      startedOn: '2026-01-01',
    }
    mockSelect.mockReturnValueOnce(mockJoinedSelect([BASE_ROW, sharedRow], false))

    const allRes = await call(listCreateHandler, { method: 'GET' })
    expect(allRes.status).toBe(200)
    expect(allRes.body.today).toBe('2026-12-18')
    expect(allRes.body.subscriptions).toHaveLength(2)
    expect(allRes.body.subscriptions[0]).toMatchObject({
      id: SUB_ID,
      nextBillingOn: '2026-12-20',
      daysUntilBilling: 2,
      isUpcoming: true,
      monthlyCents: 2100,
      annualCents: 25200,
    })
    expect(allRes.body.summary).toMatchObject({
      activeCount: 2,
      monthlyTotalCents: 3100,
      annualTotalCents: 37200,
      upcomingCount: 1,
    })

    mockSelect.mockReturnValueOnce(mockJoinedSelect([BASE_ROW, sharedRow], false))
    const sharedRes = await call(listCreateHandler, { method: 'GET', query: { owner: 'shared' } })
    expect(sharedRes.status).toBe(200)
    expect(sharedRes.body.subscriptions).toHaveLength(1)
    expect(sharedRes.body.subscriptions[0].name).toBe('家庭宽带视频')
  })

  test('POST /api/subscriptions 开启自动入账时创建关联周期规则并触发补记', async () => {
    // 分类校验 + 账户校验
    mockSelect
      .mockReturnValueOnce({ from: () => ({ where: () => ({ limit: async () => [{ id: CAT_ID, kind: 'expense' }] }) }) })
      .mockReturnValueOnce({ from: () => ({ where: () => ({ limit: async () => [{ id: ACC_ID }] }) }) })
      // loadSubscription
      .mockReturnValueOnce(mockJoinedSelect([BASE_ROW], true))

    const insertedRecurringValues = vi.fn().mockReturnValue({ returning: async () => [{ id: RULE_ID }] })
    mockInsert
      .mockReturnValueOnce({ values: () => ({ returning: async () => [{ id: SUB_ID }] }) })
      .mockReturnValueOnce({ values: insertedRecurringValues })

    const updatedSubscriptionSet = vi.fn().mockReturnValue({ where: async () => {} })
    mockUpdate.mockReturnValueOnce({ set: updatedSubscriptionSet })

    const res = await call(listCreateHandler, {
      method: 'POST',
      body: {
        name: 'iCloud+',
        icon: 'Cloud',
        memberId: MEMBER_ID,
        amountCents: 2100,
        billingCycle: 'monthly',
        startedOn: '2026-01-20',
        categoryId: CAT_ID,
        accountId: ACC_ID,
        autoRecord: true,
        note: '200GB',
      },
    })

    expect(res.status).toBe(201)
    expect(insertedRecurringValues).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'expense',
        amountCents: 2100,
        frequency: 'monthly',
        intervalCount: 1,
        dayOfMonth: 20,
        note: 'iCloud+ · 200GB',
        isActive: true,
      }),
    )
    expect(updatedSubscriptionSet).toHaveBeenCalledWith(
      expect.objectContaining({ recurringRuleId: RULE_ID }),
    )
    expect(mockCatchUpAfterRuleSave).toHaveBeenCalledWith('2026-12-18')
    expect(res.body.subscription.id).toBe(SUB_ID)
  })

  test('POST /api/subscriptions 拒绝绑定收入分类', async () => {
    mockSelect.mockReturnValueOnce({
      from: () => ({ where: () => ({ limit: async () => [{ id: CAT_ID, kind: 'income' }] }) }),
    })

    const res = await call(listCreateHandler, {
      method: 'POST',
      body: {
        name: '工资卡',
        amountCents: 1000,
        billingCycle: 'monthly',
        startedOn: '2026-12-01',
        categoryId: CAT_ID,
      },
    })

    expect(res.status).toBe(400)
    expect(res.body.code).toBe('kind_mismatch')
    expect(mockInsert).not.toHaveBeenCalled()
  })

  test('PATCH /api/subscriptions/:id 关闭自动入账时停用关联周期规则且不删历史流水', async () => {
    mockSelect
      .mockReturnValueOnce({ from: () => ({ where: () => ({ limit: async () => [BASE_ROW] }) }) })
      .mockReturnValueOnce(mockJoinedSelect([{ ...BASE_ROW, autoRecord: false }], true))

    const updateSubSet = vi.fn().mockReturnValue({ where: async () => {} })
    const deactivateRuleSet = vi.fn().mockReturnValue({ where: async () => {} })
    mockUpdate
      .mockReturnValueOnce({ set: updateSubSet })
      .mockReturnValueOnce({ set: deactivateRuleSet })

    const res = await call(itemHandler, {
      method: 'PATCH',
      params: { id: SUB_ID },
      body: { autoRecord: false },
    })

    expect(res.status).toBe(200)
    expect(deactivateRuleSet).toHaveBeenCalledWith(expect.objectContaining({ isActive: false }))
    expect(mockDelete).not.toHaveBeenCalled()
  })

  test('PATCH /api/subscriptions/:id 切换为已取消时自动写入 cancelledOn 并停用关联规则', async () => {
    mockSelect
      .mockReturnValueOnce({ from: () => ({ where: () => ({ limit: async () => [BASE_ROW] }) }) })
      .mockReturnValueOnce({ from: () => ({ where: () => ({ limit: async () => [{ id: RULE_ID, lastGeneratedOn: '2026-11-20' }] }) }) })
      .mockReturnValueOnce(
        mockJoinedSelect([{ ...BASE_ROW, status: 'cancelled' as const, cancelledOn: '2026-12-18' }], true),
      )

    const updateSubSet = vi.fn().mockReturnValue({ where: async () => {} })
    const updateRuleSet = vi.fn().mockReturnValue({ where: async () => {} })
    mockUpdate
      .mockReturnValueOnce({ set: updateSubSet })
      .mockReturnValueOnce({ set: updateRuleSet })

    const res = await call(itemHandler, {
      method: 'PATCH',
      params: { id: SUB_ID },
      body: { status: 'cancelled' },
    })

    expect(res.status).toBe(200)
    expect(updateSubSet).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'cancelled', cancelledOn: '2026-12-18' }),
    )
    expect(updateRuleSet).toHaveBeenCalledWith(expect.objectContaining({ isActive: false }))
  })

  test('DELETE /api/subscriptions/:id 删除订阅并清理独占关联的周期规则，不存在返回 404', async () => {
    mockDelete.mockReturnValueOnce({ where: () => ({ returning: async () => [] }) })
    const missing = await call(itemHandler, { method: 'DELETE', params: { id: SUB_ID } })
    expect(missing.status).toBe(404)
    expect(missing.body.code).toBe('subscription_not_found')

    mockDelete
      .mockReturnValueOnce({
        where: () => ({ returning: async () => [{ id: SUB_ID, recurringRuleId: RULE_ID }] }),
      })
      .mockReturnValueOnce({ where: async () => {} })

    const deleted = await call(itemHandler, { method: 'DELETE', params: { id: SUB_ID } })
    expect(deleted.status).toBe(200)
    expect(deleted.body).toEqual({ ok: true })
    expect(mockDelete).toHaveBeenCalledTimes(3)
  })
})
