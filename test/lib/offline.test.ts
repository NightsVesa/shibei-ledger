// @vitest-environment node
import 'fake-indexeddb/auto'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { AccountDto, CategoryDto, TransactionDto } from '@shared/contracts'
import { api, ApiError } from '@/lib/api'
import { localDb, hasOfflineSession } from '@/lib/offline-db'
import { localQueries, offlineData, queueTransaction, syncOffline, syncError } from '@/lib/offline'
import { useSessionStore } from '@/stores/session'

vi.mock('@/lib/api', async (original) => ({ ...await original<typeof import('@/lib/api')>(),
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))

const members = ['我', 'TA'].map((name, index) => ({
  name, id: String(index), archived: false, sortOrder: index, transactionCount: 0,
}))

const account: AccountDto = {
  ownerKind: 'unassigned', memberId: null, memberName: null,
  id: 'account', name: '现金', kind: 'cash', icon: 'Wallet', initialBalanceCents: 10000,
  balanceCents: 10000, includeInNetWorth: true, sortOrder: 0, archived: false, transactionCount: 0,
}
const category: CategoryDto = { id: 'food', name: '餐饮', kind: 'expense', parentId: null,
  icon: 'Utensils', sortOrder: 0, isSystem: false, defaultShared: false, archived: false }
const input = { kind: 'expense' as const, amountCents: 2500, occurredOn: '2026-10-15', categoryId: 'food', accountId: 'account' }

beforeEach(async () => {
  vi.stubGlobal('navigator', { onLine: false })
  vi.stubGlobal('window', { addEventListener: vi.fn() })
  setActivePinia(createPinia())
  vi.mocked(api.get).mockReset()
  vi.mocked(api.post).mockReset()
  vi.mocked(api.patch).mockReset()
  vi.mocked(api.delete).mockReset()
  await localDb.transaction('rw', localDb.tables, async () => {
    for (const table of localDb.tables) await table.clear()
    await localDb.members.bulkPut(members)
    await localDb.accounts.put(account)
    await localDb.categories.put(category)
    await localDb.meta.bulkPut([{ key: 'session', value: 'test-session' }, { key: 'ready', value: 'ready' }])
  })
})
afterEach(() => vi.unstubAllGlobals())

function server(items: TransactionDto[] = []) {
  vi.mocked(api.get).mockImplementation(async (path) => {
    if (path === '/api/members') return { members, primaryMemberId: '0' }
    if (path === '/api/accounts') return { accounts: [account], netWorthCents: 10000 }
    if (path === '/api/categories') return { all: [category], tree: { expense: [], income: [] } }
    return { items, next: null, timeZone: 'Asia/Shanghai' }
  })
  vi.stubGlobal('navigator', { onLine: true })
}

test('断网保存后关闭数据库、重新打开，账目与队列都存在', async () => {
  const { transaction } = await queueTransaction('POST', input)
  localDb.close()
  await localDb.open()
  expect((await offlineData())!.transactions[0]!.id).toBe(transaction.id)
  expect(await localDb.outbox.count()).toBe(1)
  expect(api.post).not.toHaveBeenCalled()
  expect((await localQueries.summary('2026-10', 5))!.totals.expenseCents).toBe(2500)
  expect((await localQueries.accounts())!.netWorthCents).toBe(7500)
  expect((await localQueries.stats('2026-10', 6))!.expenseByCategory[0]!.amountCents).toBe(2500)
})

test('离线修改、删除立即反映在流水与余额中，转账不算收入支出', async () => {
  const created = (await queueTransaction('POST', input)).transaction
  await queueTransaction('PATCH', { amountCents: 500 }, created.id)
  expect((await localQueries.transactions({ month: '2026-10' }))!.totals.expenseCents).toBe(500)
  await queueTransaction('DELETE', undefined, created.id)
  expect((await localQueries.summary('2026-10', 5))!.totals.count).toBe(0)
  await localDb.accounts.put({ ...account, id: 'bank', name: '银行卡' })
  await queueTransaction('POST', { ...input, kind: 'transfer', categoryId: null, toAccountId: 'bank' })
  expect((await localQueries.summary('2026-10', 5))!.totals).toMatchObject({ expenseCents: 0, incomeCents: 0, count: 1 })
  expect((await localQueries.accounts())!.netWorthCents).toBe(20000)
})

test('离线支出改收入立即重算汇总、净资产和预算', async () => {
  await localDb.categories.put({ ...category, id: 'salary', name: '工资', kind: 'income' })
  await localDb.resources.put({ key: 'offline-budgets:2026-10', at: 0, value: {
    month: '2026-10', overall: { id: 'budget', amountCents: 10000, categoryId: null }, categories: [],
  } })
  const { transaction } = await queueTransaction('POST', input)
  expect((await localQueries.accounts())!.netWorthCents).toBe(7500)
  expect((await localQueries.budgets('2026-10'))!.overall?.spentCents).toBe(2500)
  const income = { kind: 'income' as const, amountCents: 4000, categoryId: 'salary' }
  await queueTransaction('PATCH', income, transaction.id)
  expect(await localQueries.summary('2026-10', 5)).toMatchObject({
    totals: { expenseCents: 0, incomeCents: 4000, count: 1 },
    recent: [{ ...income, categoryName: '工资', toAccountId: null }],
  })
  expect((await localQueries.accounts())!.netWorthCents).toBe(14000)
  expect((await localQueries.budgets('2026-10'))!.overall?.spentCents).toBe(0)
})

test('离线收入改转账再改支出，双边余额和回放请求均按当次类型更新', async () => {
  await localDb.categories.put({ ...category, id: 'salary', name: '工资', kind: 'income' })
  await localDb.accounts.put({ ...account, id: 'bank', name: '银行卡' })
  const created = (await queueTransaction('POST', { ...input, kind: 'income', categoryId: 'salary' })).transaction
  const transfer = (await queueTransaction('PATCH', {
    kind: 'transfer', amountCents: 4000, toAccountId: 'bank',
  }, created.id)).transaction
  expect(transfer).toMatchObject({ categoryId: null, categoryName: null, toAccountName: '银行卡' })
  expect((await localQueries.summary('2026-10', 5))!.totals).toMatchObject({ expenseCents: 0, incomeCents: 0 })
  const balances = (await localQueries.accounts())!
  expect(balances.netWorthCents).toBe(20000)
  expect(balances.accounts.find((row) => row.id === 'account')?.balanceCents).toBe(6000)
  expect(balances.accounts.find((row) => row.id === 'bank')?.balanceCents).toBe(14000)

  const expense = (await queueTransaction('PATCH', input, created.id)).transaction
  expect(expense).toMatchObject({ toAccountId: null, toAccountName: null, categoryName: '餐饮' })
  server([expense])
  vi.mocked(api.post).mockResolvedValue({ transaction: created })
  vi.mocked(api.patch).mockResolvedValueOnce({ transaction: transfer }).mockResolvedValueOnce({ transaction: expense })
  await syncOffline()
  const path = `/api/transactions/${created.id}`
  expect(api.patch).toHaveBeenNthCalledWith(1, path, expect.objectContaining({
    kind: 'transfer', amountCents: 4000, categoryId: null, toAccountId: 'bank',
  }))
  expect(api.patch).toHaveBeenNthCalledWith(2, path, expect.objectContaining({ ...input, toAccountId: null }))
  expect(await localDb.outbox.count()).toBe(0)
})

test('离线预算按待同步账目重算，不展示过期金额', async () => {
  await localDb.resources.put({ key: 'offline-budgets:2026-10', at: 0, value: {
    month: '2026-10', overall: { id: 'budget', amountCents: 10000, categoryId: null }, categories: [],
  } })
  await queueTransaction('POST', input)
  expect((await localQueries.budgets('2026-10'))!.overall).toMatchObject({ spentCents: 2500, remainingCents: 7500, txnCount: 1 })
  expect(await localQueries.budgets('2026-09')).toBeNull()
})

test('恢复网络按顺序发送创建、修改、删除，重复删除的 404 也能完成', async () => {
  const created = (await queueTransaction('POST', input)).transaction
  await queueTransaction('PATCH', { amountCents: 100 }, created.id)
  await queueTransaction('DELETE', undefined, created.id)
  server()
  vi.mocked(api.post).mockResolvedValue({ transaction: created })
  vi.mocked(api.patch).mockResolvedValue({ transaction: { ...created, amountCents: 100 } })
  vi.mocked(api.delete).mockRejectedValue(new ApiError(404, '已删除'))
  await syncOffline()
  expect(await localDb.outbox.count()).toBe(0)
  expect((await offlineData())!.transactions).toHaveLength(0)
  expect(api.post).toHaveBeenCalledWith('/api/transactions', expect.objectContaining({ id: created.id }))
  expect(vi.mocked(api.post).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.patch).mock.invocationCallOrder[0]!)
})

test('响应丢失时保留同一个 UUID，重试成功才清队列', async () => {
  const created = (await queueTransaction('POST', input)).transaction
  server([created])
  vi.mocked(api.post).mockRejectedValueOnce(new ApiError(0, '断开连接')).mockResolvedValue({ transaction: created })
  await syncOffline()
  expect(await localDb.outbox.count()).toBe(1)
  await syncOffline()
  expect(await localDb.outbox.count()).toBe(0)
  expect(vi.mocked(api.post).mock.calls.map((call) => (call[1] as { id: string }).id)).toEqual([created.id, created.id])
  expect((await offlineData())!.transactions).toHaveLength(1)
})

test('业务校验失败保留账目和队列，不声称同步成功', async () => {
  await queueTransaction('POST', input)
  server()
  vi.mocked(api.post).mockRejectedValue(new ApiError(400, '分类已删除'))
  await syncOffline()
  expect(syncError.value).toBe('分类已删除')
  expect(await localDb.outbox.count()).toBe(1)
  expect((await offlineData())!.transactions).toHaveLength(1)
})

test('用户修正被拒绝的新账目后可继续同步，即使旧创建实际已成功也会保存修正值', async () => {
  const created = (await queueTransaction('POST', input)).transaction
  server()
  vi.mocked(api.post).mockRejectedValueOnce(new ApiError(400, '分类不可用'))
  await syncOffline()
  vi.stubGlobal('navigator', { onLine: false })
  await queueTransaction('PATCH', { amountCents: 500, categoryId: null }, created.id)
  const queue = await localDb.outbox.orderBy('sequence').toArray()
  expect(queue.map((change) => change.method)).toEqual(['POST', 'PATCH'])
  expect(queue.every((change) => change.transaction.amountCents === 500)).toBe(true)
  const corrected = { ...created, amountCents: 500, categoryId: null }
  server([corrected])
  vi.mocked(api.post).mockResolvedValue({ transaction: created })
  vi.mocked(api.patch).mockResolvedValue({ transaction: corrected })
  await syncOffline()
  expect(await localDb.outbox.count()).toBe(0)
  expect((await localQueries.summary('2026-10', 5))!.totals.expenseCents).toBe(500)
})

test('可删除被服务器拒绝的账目，不再让失败操作堵住队列', async () => {
  const created = (await queueTransaction('POST', input)).transaction
  server()
  vi.mocked(api.post).mockRejectedValue(new ApiError(400, '分类不可用'))
  await syncOffline()
  vi.stubGlobal('navigator', { onLine: false })
  await queueTransaction('DELETE', undefined, created.id)
  expect((await localDb.outbox.toArray()).map((change) => change.method)).toEqual(['DELETE'])
  server()
  vi.mocked(api.delete).mockRejectedValue(new ApiError(404, '尚未创建'))
  await syncOffline()
  expect(await localDb.outbox.count()).toBe(0)
  expect((await offlineData())!.transactions).toHaveLength(0)
})

test('下载第二页失败保留上次完整快照，下次继续重新下载', async () => {
  const row = (await queueTransaction('POST', input)).transaction
  await localDb.transactions.put(row)
  await localDb.outbox.clear()
  server()
  const normal = vi.mocked(api.get).getMockImplementation()!
  vi.mocked(api.get).mockImplementation(async (path) => {
    if (path === '/api/offline') return { items: [], next: 'cursor' }
    if (path.includes('after=')) throw new ApiError(0, '断网')
    return normal(path)
  })
  await syncOffline()
  expect((await offlineData())!.transactions[0]!.id).toBe(row.id)
})

test('快照下载期间新增的本机账目在下一轮立即发送，不被旧快照覆盖', async () => {
  server()
  const normal = vi.mocked(api.get).getMockImplementation()!
  const remote: TransactionDto[] = []
  let created: TransactionDto | undefined
  vi.mocked(api.post).mockImplementation(async () => { remote.push(created!); return { transaction: created } })
  vi.mocked(api.get).mockImplementation(async (path) => {
    if (path === '/api/offline') {
      if (!created) created = (await queueTransaction('POST', input)).transaction
      return { items: [...remote], next: null, timeZone: 'Asia/Shanghai' }
    }
    return normal(path)
  })
  await syncOffline()
  expect(await localDb.outbox.count()).toBe(0)
  expect(api.post).toHaveBeenCalledTimes(1)
  expect((await localQueries.summary('2026-10', 5))!.totals.count).toBe(1)
})

test('另一个标签页持有租约时不发送任何请求', async () => {
  await queueTransaction('POST', input)
  await localDb.meta.put({ key: 'sync-lock', value: JSON.stringify({ owner: 'other-tab', until: Date.now() + 60000 }) })
  server()
  await syncOffline()
  expect(api.post).not.toHaveBeenCalled()
  expect(api.get).not.toHaveBeenCalled()
})

test('支持浏览器锁时不受刷新页面遗留的旧 IDB 租约阻塞', async () => {
  const created = (await queueTransaction('POST', input)).transaction
  await localDb.meta.put({ key: 'sync-lock', value: JSON.stringify({ owner: 'closed-page', until: Date.now() + 60000 }) })
  server([created])
  const request = vi.fn(async (_name: string, callback: () => Promise<void>) => callback())
  vi.stubGlobal('navigator', { onLine: true, locks: { request } })
  vi.mocked(api.post).mockResolvedValue({ transaction: created })
  await syncOffline()
  expect(request).toHaveBeenCalledWith('shibei-ledger-sync', expect.any(Function))
  expect(await localDb.outbox.count()).toBe(0)
})

test('离线已登录设备能重新打开，服务器明确拒绝登录时不放行', async () => {
  const session = useSessionStore()
  vi.mocked(api.get).mockRejectedValue(new ApiError(0, '离线'))
  await session.refresh()
  expect(session.authenticated).toBe(true)
  vi.mocked(api.get).mockResolvedValue({ authenticated: false })
  await session.refresh()
  expect(session.authenticated).toBe(false)
  expect(await hasOfflineSession()).toBe(false)
})

test('未同步时阻止退出并保留本机队列', async () => {
  await queueTransaction('POST', input)
  const session = useSessionStore()
  await expect(session.logout()).rejects.toThrow('还有账目未同步')
  expect(await localDb.outbox.count()).toBe(1)
})

test('无首次快照时拒绝记账，不把未落盘的数据当作已保存', async () => {
  await localDb.meta.delete('ready')
  await expect(queueTransaction('POST', input)).rejects.toThrow('首次同步')
  expect(await localDb.outbox.count()).toBe(0)
})

test('成员快照、离线多视角汇总、改名和队列归属一致', async () => {
  const rows = []
  for (const memberId of [undefined, '1', null]) {
    rows.push((await queueTransaction('POST', { ...input, memberId })).transaction)
  }
  expect((await localDb.outbox.toArray()).map((c) => c.transaction.memberId)).toEqual(['0', '1', null])
  expect((await localQueries.members())?.members.map((m) => m.transactionCount)).toEqual([1, 1])
  await localDb.members.update('1', { name: '小贝' })
  for (const owner of ['all', '1', 'shared']) {
    const n = owner === 'all' ? 3 : 1
    const summary = await localQueries.summary('2026-10', 5, owner)
    expect(summary?.totals.expenseCents).toBe(2500 * n)
    expect(summary?.recent).toHaveLength(n)
    expect(summary?.ownerBreakdown?.length).toBe(n === 3 ? 3 : undefined)
    expect((await localQueries.stats('2026-10', 6, owner))?.totals.count).toBe(n)
    expect((await localQueries.transactions({ month: '2026-10', owner }))?.totalCount).toBe(n)
    if (owner === '1') expect(summary?.recent[0]?.memberName).toBe('小贝')
  }
  server(rows)
  for (const transaction of rows) vi.mocked(api.post).mockResolvedValueOnce({ transaction })
  await syncOffline()
  expect((await localDb.members.get('1'))?.name).toBe('TA')
  expect(vi.mocked(api.post).mock.calls.map(([, body]) => (body as TransactionDto).memberId)).toEqual(['0', '1', null])
})

test('离线快照中的跨月部分退款与全额退款正确计算净支出、余额、预算与退款日双展示', async () => {
  await localDb.accounts.put({ ...account, id: 'bank', name: '银行卡', initialBalanceCents: 50000, balanceCents: 50000 })
  await localDb.resources.put({
    key: 'offline-budgets:2026-04',
    at: 0,
    value: {
      month: '2026-04',
      overall: { id: 'b-all', periodMonth: '2026-04-01', categoryId: null, categoryName: null, categoryIcon: null, amountCents: 50000, spentCents: 0, remainingCents: 50000, txnCount: 0 },
      categories: [],
    },
  })

  const partialOrder: TransactionDto = {
    id: 'txn-partial',
    memberId: '0',
    memberName: '我',
    kind: 'expense',
    amountCents: 30000,
    refundedCents: 10000,
    refunds: [
      {
        id: 'rf-1',
        transactionId: 'txn-partial',
        amountCents: 10000,
        occurredOn: '2026-05-02',
        accountId: 'bank',
        accountName: '银行卡',
        note: '退差价',
        createdAt: '2026-05-02T08:00:00.000Z',
      },
    ],
    occurredOn: '2026-04-28',
    note: '运动鞋',
    categoryId: 'food',
    categoryName: '餐饮',
    parentCategoryId: null,
    parentCategoryName: null,
    categoryIcon: 'Utensils',
    accountId: 'account',
    accountName: '现金',
    toAccountId: null,
    toAccountName: null,
    recurringRuleId: null,
    createdAt: '2026-04-28T10:00:00.000Z',
  }

  const fullOrder: TransactionDto = {
    ...partialOrder,
    id: 'txn-full',
    amountCents: 15000,
    refundedCents: 15000,
    refunds: [
      {
        id: 'rf-2',
        transactionId: 'txn-full',
        amountCents: 15000,
        occurredOn: '2026-05-03',
        accountId: 'account',
        accountName: '现金',
        note: '整单退货',
        createdAt: '2026-05-03T08:00:00.000Z',
      },
    ],
    occurredOn: '2026-04-29',
    note: '外套',
  }

  await localDb.transactions.bulkPut([partialOrder, fullOrder])

  // 4月统计：partialOrder 净支出 20000，fullOrder 全退净支出 0 不计入有效支出笔数
  const aprilStats = (await localQueries.stats('2026-04', 6))!
  expect(aprilStats.totals.expenseCents).toBe(20000)
  expect(aprilStats.counts.expense).toBe(1)
  expect(aprilStats.largestExpenseCents).toBe(20000)
  expect(aprilStats.expenseByCategory).toMatchObject([{ categoryId: 'food', amountCents: 20000, count: 1 }])

  // 4月预算按净支出计算
  const aprilBudgets = (await localQueries.budgets('2026-04'))!
  expect(aprilBudgets.overall).toMatchObject({ spentCents: 20000, remainingCents: 30000, txnCount: 1 })

  // 账户余额：现金 10000 - 30000 - 15000 + 15000 = -20000；银行卡 50000 + 10000 = 60000
  const accountsRes = (await localQueries.accounts())!
  expect(accountsRes.accounts.find((a) => a.id === 'account')).toMatchObject({ balanceCents: -20000, transactionCount: 3 })
  expect(accountsRes.accounts.find((a) => a.id === 'bank')).toMatchObject({ balanceCents: 60000, transactionCount: 1 })

  // 5月流水：虽无新支出，但退款日双展示 5/03 与 5/02，当日收支合计均为 0
  const mayList = (await localQueries.transactions({ month: '2026-05' }))!
  expect(mayList.totals.expenseCents).toBe(0)
  expect(mayList.totals.incomeCents).toBe(0)
  expect(mayList.days.map((d) => d.date)).toEqual(['2026-05-03', '2026-05-02'])
  expect(mayList.days[0]!.refundItems).toMatchObject([{ id: 'rf-2', amountCents: 15000, transactionOccurredOn: '2026-04-29' }])
  expect(mayList.days[1]!.refundItems).toMatchObject([{ id: 'rf-1', amountCents: 10000, accountName: '银行卡', transactionOccurredOn: '2026-04-28' }])

  // 离线单笔回读与修改保护
  expect((await localQueries.transaction('txn-partial'))?.refundedCents).toBe(10000)
  await expect(queueTransaction('PATCH', { kind: 'income' }, 'txn-partial')).rejects.toThrow('已有退款记录的支出不能更改类型')
  await expect(queueTransaction('PATCH', { amountCents: 9999 }, 'txn-partial')).rejects.toThrow('支出金额不能小于已退款总额')
})
