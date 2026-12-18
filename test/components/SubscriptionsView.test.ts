import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { SubscriptionDto, SubscriptionsResponse } from '@shared/contracts'
import { clearResourceCache } from '@/lib/resource-cache'
import { useTxnSheet } from '@/composables/useTxnSheet'
import SubscriptionsView from '@/views/SubscriptionsView.vue'

const { mockSubscriptionsQuery } = vi.hoisted(() => ({
  mockSubscriptionsQuery: vi.fn(),
}))

vi.mock('@/lib/queries', () => ({
  queries: {
    subscriptions: (...args: unknown[]) => mockSubscriptionsQuery(...args),
    accounts: vi.fn().mockResolvedValue({ accounts: [], netWorthCents: 0 }),
    categories: vi.fn().mockResolvedValue({ tree: { expense: [], income: [] }, all: [] }),
    members: vi.fn().mockResolvedValue({ primaryMemberId: 'm1', members: [] }),
    createSubscription: vi.fn(),
    updateSubscription: vi.fn(),
    deleteSubscription: vi.fn(),
  },
}))

function makeItem(overrides: Partial<SubscriptionDto> = {}): SubscriptionDto {
  return {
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
    categoryId: 'cat-sub',
    categoryName: '订阅会员',
    parentCategoryName: '娱乐',
    categoryIcon: 'Gamepad2',
    accountId: 'acc-1',
    accountName: '支付宝',
    autoRecord: false,
    recurringRuleId: null,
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
    ...overrides,
  }
}

const SAMPLE_RESPONSE: SubscriptionsResponse = {
  today: '2026-12-18',
  subscriptions: [
    makeItem(),
    makeItem({
      id: 'sub-2',
      name: '音乐会员',
      status: 'cancelled',
      cancelledOn: '2026-11-01',
      nextBillingOn: null,
      daysUntilBilling: null,
      isUpcoming: false,
    }),
  ],
  summary: {
    activeCount: 1,
    trialCount: 0,
    pausedCount: 0,
    cancelledCount: 1,
    monthlyTotalCents: 2100,
    annualTotalCents: 25200,
    trialMonthlyCents: 0,
    upcomingCount: 1,
    upcoming7dCents: 2100,
    upcoming30dCents: 2100,
    cycleBreakdown: [{ cycle: 'monthly', count: 1, monthlyCents: 2100, annualCents: 25200 }],
    ownerBreakdown: [],
  },
}

beforeEach(() => {
  setActivePinia(createPinia())
  clearResourceCache()
  mockSubscriptionsQuery.mockReset()
})

describe('SubscriptionsView', () => {
  test('展示月均固定开销、即将扣费提醒区并支持按状态筛选与快捷续费记账', async () => {
    mockSubscriptionsQuery.mockResolvedValue(SAMPLE_RESPONSE)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'overview', component: { template: '<div />' } },
        { path: '/subscriptions', name: 'subscriptions', component: SubscriptionsView },
      ],
    })
    await router.push('/subscriptions')
    await router.isReady()

    const wrapper = mount(SubscriptionsView, {
      global: { plugins: [router] },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('月均固定开销')
    expect(wrapper.text()).toContain('21.00')
    expect(wrapper.text()).toContain('252.00')
    expect(wrapper.find('[data-subscription-upcoming]').text()).toContain('iCloud+')
    expect(wrapper.find('[data-subscription-upcoming]').text()).toContain('2 天后')

    // 默认筛选为「在用」，不显示已取消项
    expect(wrapper.find('[data-subscription-list]').text()).toContain('iCloud+')
    expect(wrapper.find('[data-subscription-list]').text()).not.toContain('音乐会员')

    // 切换到「已取消」标签
    const cancelledTab = wrapper.findAll('[role="tab"]').find((b) => b.text() === '已取消')!
    await cancelledTab.trigger('click')
    expect(wrapper.find('[data-subscription-list]').text()).toContain('音乐会员')

    // 点击「记一笔」预填 TxnSheet 草稿
    const quickBtn = wrapper
      .findAll('[data-subscription-upcoming] button')
      .find((b) => b.text().trim() === '记一笔')!
    await quickBtn.trigger('click')
    const txn = useTxnSheet()
    expect(txn.open.value).toBe(true)
    expect(txn.draft.value).toMatchObject({
      kind: 'expense',
      amountCents: 2100,
      categoryId: 'cat-sub',
      accountId: 'acc-1',
      note: 'iCloud+',
    })
  })

  test('无订阅时展示空态引导', async () => {
    mockSubscriptionsQuery.mockResolvedValue({
      today: '2026-12-18',
      subscriptions: [],
      summary: {
        activeCount: 0,
        trialCount: 0,
        pausedCount: 0,
        cancelledCount: 0,
        monthlyTotalCents: 0,
        annualTotalCents: 0,
        trialMonthlyCents: 0,
        upcomingCount: 0,
        upcoming7dCents: 0,
        upcoming30dCents: 0,
        cycleBreakdown: [],
        ownerBreakdown: [],
      },
    })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/subscriptions', name: 'subscriptions', component: SubscriptionsView }],
    })
    await router.push('/subscriptions')
    await router.isReady()

    const wrapper = mount(SubscriptionsView, { global: { plugins: [router] } })
    await flushPromises()
    expect(wrapper.text()).toContain('还没有记录任何订阅')
    expect(wrapper.text()).toContain('添加第一个订阅')
  })
})
