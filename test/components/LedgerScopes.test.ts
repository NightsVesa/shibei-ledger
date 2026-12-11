// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { queries } from '@/lib/queries'
import { useLedgerStore } from '@/stores/ledger'
import ScopeSwitcher from '@/components/ScopeSwitcher.vue'
import MemberStats from '@/components/stats/MemberStats.vue'
import OverviewView from '@/views/OverviewView.vue'
import LedgerView from '@/views/LedgerView.vue'
import StatsView from '@/views/StatsView.vue'
import { makeBudget, makeStats, statsGroup } from '../fixtures/stats'

vi.mock('@/lib/queries', () => ({ queries: {
  accounts: vi.fn(), categories: vi.fn(), members: vi.fn(), transactions: vi.fn(),
  summary: vi.fn(), stats: vi.fn(), budgets: vi.fn(),
} }))

const members = ['小贝', '小拾'].map((name, i) => ({
  id: String(i), name, sortOrder: i, archived: false, transactionCount: 1,
}))
const month = '2026-03'
const stats = makeStats(month, 6, [
  statsGroup('2026-03-01', 'expense', 1000, { memberId: '0', memberName: '小贝' }),
  statsGroup('2026-03-02', 'income', 3000, { memberId: '1', memberName: '小拾' }),
  statsGroup('2026-03-03', 'expense', 1500, { memberId: null, memberName: null }),
])
const transaction = {
  id: 'txn', memberId: '0', memberName: '小贝', kind: 'expense' as const, amountCents: 1000,
  occurredOn: '2026-03-01', categoryName: '餐饮', categoryId: 'food', accountId: 'cash', accountName: '现金',
  categoryIcon: null, parentCategoryId: null, parentCategoryName: null, note: '午饭', toAccountId: null,
  toAccountName: null, recurringRuleId: null, createdAt: '2026-03-01T00:00:00Z',
}
let wrapper: VueWrapper
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 2, 15, 12))
  vi.clearAllMocks()
  localStorage.clear()
  setActivePinia(createPinia())
  vi.mocked(queries.members).mockResolvedValue({ members, primaryMemberId: '0' })
  vi.mocked(queries.accounts).mockResolvedValue({ accounts: [{
    id: 'cash', name: '现金', ownerKind: 'member', memberId: '0', memberName: '小贝',
    sortOrder: 0, kind: 'cash', icon: 'Wallet', archived: false, includeInNetWorth: true,
    balanceCents: 1234, transactionCount: 1, initialBalanceCents: 2234,
  }], netWorthCents: 1234 })
  vi.mocked(queries.categories).mockResolvedValue({ all: [], tree: { expense: [], income: [] } })
  vi.mocked(queries.stats).mockResolvedValue(stats)
  vi.mocked(queries.budgets).mockResolvedValue({ month, overall: makeBudget(), categories: [] })
  vi.mocked(queries.summary).mockResolvedValue({ ...stats, recent: [transaction] })
  vi.mocked(queries.transactions).mockResolvedValue({
    from: stats.from, to: stats.to, totals: stats.totals, hasMore: false, limit: 500, totalCount: 1,
    days: [{ date: transaction.occurredOn, items: [transaction], expenseCents: 1000, incomeCents: 0, partial: false }],
  })
  await useLedgerStore().ensure()
})
afterEach(() => {
  wrapper?.unmount()
  localStorage.clear()
  vi.useRealTimers()
})

test('视角控件使用单选语义、方向键循环、单成员隐藏', async () => {
  wrapper = mount(ScopeSwitcher, { attachTo: document.body })
  const options = wrapper.findAll('[role="radio"]')
  expect(options.map((b) => b.text())).toEqual(['全部', '小贝', '小拾', '共同'])
  expect(wrapper.find('[role="tab"]').exists()).toBe(false)
  await options[0]!.trigger('keydown', { key: 'ArrowLeft' })
  expect(options[3]!.attributes('aria-checked')).toBe('true')
  expect(document.activeElement).toBe(options[3]!.element)
  await options[3]!.trigger('keydown', { key: 'ArrowRight' })
  expect(useLedgerStore().currentScope).toBe('all')
  useLedgerStore().members = members.slice(0, 1)
  await flushPromises()
  expect(wrapper.find('[role="radiogroup"]').exists()).toBe(false)
})

test('概览展示汇总、归属和预算，点成员时只显示其账户净资产', async () => {
  wrapper = mount(OverviewView)
  await flushPromises()
  expect(wrapper.find('[aria-label="月度预算"]').exists()).toBe(true)
  expect(wrapper.text()).toContain('小贝 · 现金 · 午饭')
  const rows = wrapper.getComponent(MemberStats).findAll('button')
  expect(rows).toHaveLength(3)
  await rows.find((b) => b.text().includes('小贝'))!.trigger('click')
  await flushPromises()
  expect(queries.summary).toHaveBeenLastCalledWith(month, 5, '0')
  expect(wrapper.find('[aria-label="月度预算"]').exists()).toBe(false)
  expect(wrapper.findComponent(MemberStats).exists()).toBe(false)
  expect(wrapper.text()).toContain('小贝账户净资产')
  expect(wrapper.text()).not.toContain('小贝 · 现金')
  await wrapper.findAll('[role="radio"]')[3]!.trigger('click')
  await flushPromises()
  expect(wrapper.find('[aria-label="月度预算"]').exists()).toBe(false)
  expect(queries.summary).toHaveBeenLastCalledWith(month, 5, 'shared')
})

test('流水和摘要同步按视角刷新，筛选后不重复打印归属', async () => {
  wrapper = mount(LedgerView)
  await flushPromises()
  expect(wrapper.text()).toContain('小贝 · 现金 · 午饭')
  await wrapper.findAll('[role="radio"]')[1]!.trigger('click')
  await flushPromises()
  expect(queries.transactions).toHaveBeenLastCalledWith({ month, limit: 500, owner: '0' })
  expect(queries.summary).toHaveBeenLastCalledWith(month, 0, '0')
  expect(wrapper.text()).not.toContain('小贝 · 现金')
  expect(wrapper.text()).toContain('现金 · 午饭')
})

test('统计的成员对比跟随收支选项，点行下钻，等待响应期间不串用总账', async () => {
  wrapper = mount(StatsView)
  await flushPromises()
  expect(wrapper.findAll('[role="tab"]')).toHaveLength(2)
  const section = wrapper.getComponent(MemberStats)
  expect(section.get('button').text()).toContain('共同')
  expect(section.get('button').text()).toContain('60.0%')
  await wrapper.findAll('[role="tab"]')[1]!.trigger('click')
  expect(section.text()).toContain('成员收入对比')
  expect(section.get('button').text()).toContain('小拾')
  expect(section.get('button').text()).toContain('100.0%')
  let finish!: (value: typeof stats) => void
  vi.mocked(queries.stats).mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
  await section.get('button').trigger('click')
  expect(wrapper.text()).toContain('正在加载')
  expect(wrapper.findComponent(MemberStats).exists()).toBe(false)
  finish(stats)
  await flushPromises()
  expect(queries.stats).toHaveBeenLastCalledWith(month, 6, '1')
  expect(wrapper.findComponent(MemberStats).exists()).toBe(false)
})
