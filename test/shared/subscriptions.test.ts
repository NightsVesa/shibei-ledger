// @vitest-environment node
import { describe, expect, test } from 'vitest'
import type { SubscriptionDto } from '../../shared/contracts.ts'
import {
  diffDays,
  evaluateSubscriptionSchedule,
  nextSubscriptionBillingOn,
  sortSubscriptions,
  subscriptionAnnualCents,
  subscriptionMonthlyCents,
  subscriptionToRecurrence,
  summarizeSubscriptions,
} from '../../shared/subscriptions.ts'

function makeDto(overrides: Partial<SubscriptionDto> = {}): SubscriptionDto {
  const base: SubscriptionDto = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'iCloud+',
    icon: 'Cloud',
    memberId: 'm1',
    memberName: '我',
    amountCents: 2100,
    billingCycle: 'monthly',
    status: 'active',
    startedOn: '2026-01-15',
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
    recurringRuleId: null,
    url: null,
    note: '',
    monthlyCents: 2100,
    annualCents: 25200,
    nextBillingOn: '2026-12-15',
    daysUntilBilling: 3,
    isUpcoming: true,
    isOverdueTrial: false,
    createdAt: '2026-01-15T00:00:00.000Z',
    updatedAt: '2026-01-15T00:00:00.000Z',
    ...overrides,
  }
  const evaluated = evaluateSubscriptionSchedule(base, '2026-12-12')
  return { ...base, ...evaluated, ...overrides }
}

describe('订阅月均与年化折算', () => {
  test('覆盖五种计费周期并保持整数分精度', () => {
    expect(subscriptionMonthlyCents(1000, 'weekly')).toBe(4333)
    expect(subscriptionAnnualCents(1000, 'weekly')).toBe(52000)

    expect(subscriptionMonthlyCents(2100, 'monthly')).toBe(2100)
    expect(subscriptionAnnualCents(2100, 'monthly')).toBe(25200)

    expect(subscriptionMonthlyCents(6000, 'quarterly')).toBe(2000)
    expect(subscriptionAnnualCents(6000, 'quarterly')).toBe(24000)

    expect(subscriptionMonthlyCents(12000, 'semiannual')).toBe(2000)
    expect(subscriptionAnnualCents(12000, 'semiannual')).toBe(24000)

    expect(subscriptionMonthlyCents(14800, 'yearly')).toBe(1233)
    expect(subscriptionAnnualCents(14800, 'yearly')).toBe(14800)
  })

  test('周期映射到 recurring_rules 参数准确无歧义', () => {
    // 2026-12-18 是周五 (5)
    expect(subscriptionToRecurrence('weekly', '2026-12-18')).toEqual({
      frequency: 'weekly',
      intervalCount: 1,
      dayOfMonth: null,
      dayOfWeek: 5,
    })
    expect(subscriptionToRecurrence('monthly', '2026-01-31')).toEqual({
      frequency: 'monthly',
      intervalCount: 1,
      dayOfMonth: 31,
      dayOfWeek: null,
    })
    expect(subscriptionToRecurrence('quarterly', '2026-01-15')).toEqual({
      frequency: 'monthly',
      intervalCount: 3,
      dayOfMonth: 15,
      dayOfWeek: null,
    })
    expect(subscriptionToRecurrence('semiannual', '2026-01-15')).toEqual({
      frequency: 'monthly',
      intervalCount: 6,
      dayOfMonth: 15,
      dayOfWeek: null,
    })
    expect(subscriptionToRecurrence('yearly', '2024-02-29')).toEqual({
      frequency: 'yearly',
      intervalCount: 1,
      dayOfMonth: null,
      dayOfWeek: null,
    })
  })
})

describe('下次扣费日与提醒窗口计算', () => {
  test('包含扣费当天，且月末 31 号与闰年 2 月 29 日不漂移', () => {
    expect(
      nextSubscriptionBillingOn(
        { billingCycle: 'monthly', status: 'active', startedOn: '2026-01-31', trialEndsOn: null },
        '2026-02-01',
      ),
    ).toBe('2026-02-28')

    // 3 月恢复到 31 号，不因 2 月钳制漂移到 28 号
    expect(
      nextSubscriptionBillingOn(
        { billingCycle: 'monthly', status: 'active', startedOn: '2026-01-31', trialEndsOn: null },
        '2026-03-01',
      ),
    ).toBe('2026-03-31')

    // 当天扣费应返回当天（daysUntilBilling = 0）
    const todayEval = evaluateSubscriptionSchedule(
      {
        amountCents: 2100,
        billingCycle: 'monthly',
        status: 'active',
        startedOn: '2026-01-18',
        trialEndsOn: null,
        remindDaysBefore: 0,
      },
      '2026-12-18',
    )
    expect(todayEval.nextBillingOn).toBe('2026-12-18')
    expect(todayEval.daysUntilBilling).toBe(0)
    expect(todayEval.isUpcoming).toBe(true)

    // 闰年 2 月 29 日年付：平年落到 2/28，下一个闰年 2028 恢复 2/29
    expect(
      nextSubscriptionBillingOn(
        { billingCycle: 'yearly', status: 'active', startedOn: '2024-02-29', trialEndsOn: null },
        '2026-03-01',
      ),
    ).toBe('2027-02-28')
    expect(
      nextSubscriptionBillingOn(
        { billingCycle: 'yearly', status: 'active', startedOn: '2024-02-29', trialEndsOn: null },
        '2027-03-01',
      ),
    ).toBe('2028-02-29')
  })

  test('季付、半年付、周付跨年推算正确', () => {
    expect(
      nextSubscriptionBillingOn(
        { billingCycle: 'quarterly', status: 'active', startedOn: '2025-11-30', trialEndsOn: null },
        '2026-03-01',
      ),
    ).toBe('2026-05-30')

    expect(
      nextSubscriptionBillingOn(
        { billingCycle: 'semiannual', status: 'active', startedOn: '2025-08-31', trialEndsOn: null },
        '2026-02-01',
      ),
    ).toBe('2026-02-28')

    expect(
      nextSubscriptionBillingOn(
        { billingCycle: 'weekly', status: 'active', startedOn: '2026-12-01', trialEndsOn: null },
        '2026-12-18',
      ),
    ).toBe('2026-12-22')
  })

  test('试用期到期提醒与过期检测、暂停和取消不触发提醒', () => {
    const trialSoon = evaluateSubscriptionSchedule(
      {
        amountCents: 6800,
        billingCycle: 'monthly',
        status: 'trial',
        startedOn: '2026-12-01',
        trialEndsOn: '2026-12-20',
        remindDaysBefore: 3,
      },
      '2026-12-18',
    )
    expect(trialSoon.nextBillingOn).toBe('2026-12-20')
    expect(trialSoon.daysUntilBilling).toBe(2)
    expect(trialSoon.isUpcoming).toBe(true)
    expect(trialSoon.isOverdueTrial).toBe(false)

    // 即使关闭提醒，试用过期仍应标为 isOverdueTrial 且 isUpcoming = true
    const trialOverdue = evaluateSubscriptionSchedule(
      {
        amountCents: 6800,
        billingCycle: 'monthly',
        status: 'trial',
        startedOn: '2026-12-01',
        trialEndsOn: '2026-12-16',
        remindDaysBefore: null,
      },
      '2026-12-18',
    )
    expect(trialOverdue.daysUntilBilling).toBe(-2)
    expect(trialOverdue.isOverdueTrial).toBe(true)
    expect(trialOverdue.isUpcoming).toBe(true)

    const paused = evaluateSubscriptionSchedule(
      {
        amountCents: 2100,
        billingCycle: 'monthly',
        status: 'paused',
        startedOn: '2026-01-15',
        trialEndsOn: null,
        remindDaysBefore: 3,
      },
      '2026-12-18',
    )
    expect(paused.nextBillingOn).toBeNull()
    expect(paused.daysUntilBilling).toBeNull()
    expect(paused.isUpcoming).toBe(false)
    expect(diffDays('2026-12-18', '2026-12-21')).toBe(3)
  })
})

describe('订阅聚合与排序', () => {
  test('按视角汇总月均、年化、试用预估、7/30 天待扣费与成员分摊', () => {
    const items = [
      makeDto({
        id: 's1',
        name: 'iCloud+',
        memberId: 'm1',
        memberName: '我',
        amountCents: 2100,
        billingCycle: 'monthly',
        status: 'active',
        startedOn: '2026-01-15',
        remindDaysBefore: 3,
      }),
      makeDto({
        id: 's2',
        name: '家庭宽带视频',
        memberId: null,
        memberName: null,
        amountCents: 12000,
        billingCycle: 'yearly',
        status: 'active',
        startedOn: '2026-01-01',
        remindDaysBefore: 7,
      }),
      makeDto({
        id: 's3',
        name: 'AI 会员试用',
        memberId: 'm2',
        memberName: 'TA',
        amountCents: 14000,
        billingCycle: 'monthly',
        status: 'trial',
        startedOn: '2026-12-01',
        trialEndsOn: '2026-12-14',
        remindDaysBefore: 3,
      }),
      makeDto({
        id: 's4',
        name: '已取消音乐',
        memberId: 'm1',
        memberName: '我',
        amountCents: 1500,
        billingCycle: 'monthly',
        status: 'cancelled',
        cancelledOn: '2026-11-01',
      }),
    ]

    const all = summarizeSubscriptions(items, 'all')
    expect(all.activeCount).toBe(2)
    expect(all.trialCount).toBe(1)
    expect(all.cancelledCount).toBe(1)
    expect(all.monthlyTotalCents).toBe(2100 + 1000)
    expect(all.annualTotalCents).toBe(25200 + 12000)
    expect(all.trialMonthlyCents).toBe(14000)
    // s1 (3天内 2100) + s3 (2天内 14000)
    expect(all.upcoming7dCents).toBe(2100 + 14000)
    // s2 (20天内 12000) 也进入 30 天内
    expect(all.upcoming30dCents).toBe(2100 + 14000 + 12000)
    expect(all.ownerBreakdown).toHaveLength(2)
    expect(all.ownerBreakdown[0]?.ownerKey).toBe('m1')
    expect(all.ownerBreakdown[1]?.ownerKey).toBe('shared')

    const shared = summarizeSubscriptions(items, 'shared')
    expect(shared.activeCount).toBe(1)
    expect(shared.monthlyTotalCents).toBe(1000)

    const sorted = sortSubscriptions(items)
    expect(sorted.map((s) => s.id)).toEqual(['s3', 's1', 's2', 's4'])
  })
})
