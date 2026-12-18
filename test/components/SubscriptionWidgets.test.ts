import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { SubscriptionDto, SubscriptionsResponse } from '@shared/contracts'
import SubscriptionReceipt from '@/components/SubscriptionReceipt.vue'
import SubscriptionSection from '@/components/settings/SubscriptionSection.vue'
import SubscriptionStats from '@/components/stats/SubscriptionStats.vue'
import { clearResourceCache } from '@/lib/resource-cache'
import { makeStats } from '../fixtures/stats'

const { mockSubscriptionsQuery } = vi.hoisted(() => ({
  mockSubscriptionsQuery: vi.fn(),
}))

vi.mock('@/lib/queries', () => ({
  queries: {
    subscriptions: (...args: unknown[]) => mockSubscriptionsQuery(...args),
    accounts: vi.fn().mockResolvedValue({ accounts: [], netWorthCents: 0 }),
    categories: vi.fn().mockResolvedValue({ tree: { expense: [], income: [] }, all: [] }),
    members: vi.fn().mockResolvedValue({ primaryMemberId: 'm1', members: [] }),
  },
}))

const ITEM_1: SubscriptionDto = {
  id: 'sub-1',
  name: 'iCloud+',
  icon: 'Cloud',
  memberId: null,
  memberName: null,
  amountCents: 2100,
  billingCycle: 'monthly',
  status: 'active',
  startedOn: '2026-01-20',
  trialEndsOn: null,
  cancelledOn: null,
  remindDaysBefore: 3,
  categoryId: null,
  categoryName: '订阅会员',
  parentCategoryName: '娱乐',
  categoryIcon: 'Gamepad2',
  accountId: null,
  accountName: '支付宝',
  autoRecord: true,
  recurringRuleId: 'rule-1',
  url: null,
  note: '',
  monthlyCents: 2100,
  annualCents: 25200,
  nextBillingOn: '2026-12-20',
  daysUntilBilling: 2,
  isUpcoming: true,
  isOverdueTrial: false,
  createdAt: '2026-01-20T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
}

const ITEM_2: SubscriptionDto = {
  ...ITEM_1,
  id: 'sub-2',
  name: 'B站大会员',
  billingCycle: 'yearly',
  amountCents: 14800,
  monthlyCents: 1233,
  annualCents: 14800,
  nextBillingOn: '2027-06-01',
  daysUntilBilling: 165,
  isUpcoming: false,
}

const SAMPLE_RESPONSE: SubscriptionsResponse = {
  today: '2026-12-18',
  subscriptions: [ITEM_1, ITEM_2],
  summary: {
    activeCount: 2,
    trialCount: 0,
    pausedCount: 0,
    cancelledCount: 0,
    monthlyTotalCents: 3333,
    annualTotalCents: 40000,
    trialMonthlyCents: 0,
    upcomingCount: 1,
    upcoming7dCents: 2100,
    upcoming30dCents: 2100,
    cycleBreakdown: [
      { cycle: 'monthly', count: 1, monthlyCents: 2100, annualCents: 25200 },
      { cycle: 'yearly', count: 1, monthlyCents: 1233, annualCents: 14800 },
    ],
    ownerBreakdown: [],
  },
}

async function makeRouter() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'overview', component: { template: '<div />' } },
      { path: '/subscriptions', name: 'subscriptions', component: { template: '<div />' } },
    ],
  })
  await router.push('/')
  await router.isReady()
  return router
}

beforeEach(() => {
  setActivePinia(createPinia())
  clearResourceCache()
  mockSubscriptionsQuery.mockReset()
})

describe('概览、统计与设置页订阅集成组件', () => {
  test('SubscriptionReceipt 在概览页展示月均开销、即将扣费并可跳转管理页', async () => {
    mockSubscriptionsQuery.mockResolvedValue(SAMPLE_RESPONSE)
    const router = await makeRouter()

    const wrapper = mount(SubscriptionReceipt, { global: { plugins: [router] } })
    await flushPromises()

    expect(wrapper.find('[data-overview-subscriptions]').exists()).toBe(true)
    expect(wrapper.text()).toContain('33.33')
    expect(wrapper.text()).toContain('iCloud+')
    expect(wrapper.text()).toContain('2 天后')

    await wrapper.find('button').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('subscriptions')
  })

  test('SubscriptionStats 在统计页展示占比、周期拆分与月均排行', async () => {
    mockSubscriptionsQuery.mockResolvedValue(SAMPLE_RESPONSE)
    const router = await makeRouter()
    const stats = makeStats('2026-12', 6)
    stats.totals.expenseCents = 10000

    const wrapper = mount(SubscriptionStats, {
      props: { stats },
      global: { plugins: [router] },
    })
    await flushPromises()

    const card = wrapper.find('[data-stats-subscriptions]')
    expect(card.exists()).toBe(true)
    expect(card.text()).toContain('33.33')
    expect(card.text()).toContain('400.00')
    expect(card.text()).toContain('33%')
    expect(card.text()).toContain('月付 · 1 项')
    expect(card.text()).toContain('年付 · 1 项')
    expect(card.text()).toContain('iCloud+')
    expect(card.text()).toContain('B站大会员')
  })

  test('SubscriptionSection 在设置页展示摘要并跳转独立订阅页', async () => {
    mockSubscriptionsQuery.mockResolvedValue(SAMPLE_RESPONSE)
    const router = await makeRouter()

    const wrapper = mount(SubscriptionSection, { global: { plugins: [router] } })
    await flushPromises()

    expect(wrapper.text()).toContain('订阅管理')
    expect(wrapper.text()).toContain('月均 ¥33.33')
    expect(wrapper.text()).toContain('2 项生效')
    expect(wrapper.text()).toContain('1 项近期提醒')

    const navBtn = wrapper.findAll('button').find((b) => b.text().includes('月均'))!
    await navBtn.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('subscriptions')
  })
})
