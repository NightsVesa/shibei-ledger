// @vitest-environment happy-dom
// 组件挂载依赖 DOM 环境。

/** 验证每日账单的响应式更新、合计与未完整加载提示。 */
import { mount } from '@vue/test-utils'
import { describe, expect, test } from 'vitest'
import DayReceipt from '@/components/DayReceipt.vue'
import type { DayGroupDto, TransactionDto } from '@shared/contracts'

/** 造一笔最小可渲染的流水。只填渲染真正会读到的字段。 */
function txn(id: string, amountCents: number, kind: TransactionDto['kind'] = 'expense'): TransactionDto {
  return {
    id,
    kind,
    amountCents,
    occurredOn: '2026-10-14',
    note: '',
    categoryId: 'c1',
    categoryName: kind === 'transfer' ? null : '午餐',
    parentCategoryId: 'p1',
    parentCategoryName: '餐饮',
    categoryIcon: kind === 'transfer' ? null : 'UtensilsCrossed',
    accountId: 'a1',
    accountName: '微信钱包',
    toAccountId: kind === 'transfer' ? 'a2' : null,
    toAccountName: kind === 'transfer' ? '支付宝' : null,
    memberId: null, memberName: null,
    recurringRuleId: null,
    createdAt: '2026-10-14T02:00:00.000Z',
  }
}

/** 分组金额由输入流水计算，保持测试数据一致。 */
function makeGroup(amounts: number[], options: { kind?: TransactionDto['kind']; partial?: boolean } = {}): DayGroupDto {
  const kind = options.kind ?? 'expense'
  const items = amounts.map((cents, i) => txn(`t${i}`, cents, kind))
  const expense = kind === 'expense' ? amounts.reduce((a, b) => a + b, 0) : 0
  const income = kind === 'income' ? amounts.reduce((a, b) => a + b, 0) : 0
  return {
    date: '2026-10-14',
    expenseCents: expense,
    incomeCents: income,
    items,
    partial: options.partial ?? false,
  }
}

/** 页面上的全部文字，用于「某个数字出现了没有」这类断言 */
const textOf = (wrapper: ReturnType<typeof mount>): string => wrapper.text()

/** 从渲染结果读取支出与合计，转账不带符号，不计入支出。 */
function readRendered(wrapper: ReturnType<typeof mount>): {
  /** 当天所有支出行的绝对值之和（单位：分） */
  expenseRowSumCents: number
  /** 日计显示的值（支出为负、无支出为 0） */
  dayTotalCents: number | null
} {
  const dayTotalEl = wrapper.find('[data-slot="day-total"]')
  const dayTotalText = dayTotalEl.exists() ? dayTotalEl.text().trim() : ''
  const dayTotalCents = parseAmount(dayTotalText)

  let expenseRowSumCents = 0
  for (const el of wrapper.findAll('.num')) {
    if (dayTotalEl.exists() && el.element === dayTotalEl.element) continue
    const text = el.text().trim()
    // 只算带减号的行 —— 那是支出
    if (!text.startsWith('\u2212')) continue
    const value = parseAmount(text)
    if (value !== null) expenseRowSumCents += Math.abs(value)
  }

  return { expenseRowSumCents, dayTotalCents }
}

/** "−50.00" / "+50.00" / "50.00" → 带符号的整数分；认不出来返回 null */
function parseAmount(text: string): number | null {
  const match = text.match(/^(\u2212|\+)?([\d,]+\.\d{2})$/)
  if (!match) return null
  const value = Math.round(Number.parseFloat(match[2].replace(/,/g, '')) * 100)
  return match[1] === '\u2212' ? -value : value
}

describe('DayReceipt 的响应式契约', () => {
  test('props 变化必须反映到 DOM（同 key 复用时最容易漏掉的一条）', async () => {
    const wrapper = mount(DayReceipt, { props: { group: makeGroup([5000]) } })
    expect(wrapper.find('[data-slot="day-total"]').text().trim()).toBe('\u221250.00')

    // 保留组件实例并更新 props，验证合计响应变化。
    await wrapper.setProps({ group: makeGroup([5000, 2000]) })

    expect(wrapper.find('[data-slot="day-total"]').text().trim()).toBe('\u221270.00')
  })

  test('日计等于它上面各行的和（账簿的记账规则本身）', async () => {
    const wrapper = mount(DayReceipt, { props: { group: makeGroup([3200, 1800, 1150]) } })
    const { expenseRowSumCents, dayTotalCents } = readRendered(wrapper)

    expect(expenseRowSumCents).toBe(6150)
    expect(dayTotalCents).toBe(-6150) // 支出带减号
  })

  test('连续多次更新之后仍然对得上', async () => {
    const wrapper = mount(DayReceipt, { props: { group: makeGroup([1000]) } })

    for (const amounts of [[1000, 500], [1000, 500, 250], [1000, 500, 250, 9999]]) {
      await wrapper.setProps({ group: makeGroup(amounts) })
      const { expenseRowSumCents, dayTotalCents } = readRendered(wrapper)
      const expected = amounts.reduce((a, b) => a + b, 0)
      expect(expenseRowSumCents).toBe(expected)
      expect(dayTotalCents).toBe(-expected)
    }
  })

  test('收入单独显示，且不会被算进支出的日计', async () => {
    const group = makeGroup([5000])
    group.incomeCents = 1850000
    group.items.push(txn('income-1', 1850000, 'income'))

    const wrapper = mount(DayReceipt, { props: { group } })
    expect(textOf(wrapper)).toContain('18,500.00')
    expect(textOf(wrapper)).toContain('50.00')

    // 日计只反映支出
    expect(readRendered(wrapper).dayTotalCents).toBe(-5000)
  })
})

describe('DayReceipt 的结算规则', () => {
  test('被截断的那一天不画结算线 —— 那是一个不完整的全天合计', async () => {
    // 未完整加载时不得显示全天合计。
    const wrapper = mount(DayReceipt, { props: { group: makeGroup([5000], { partial: true }) } })

    expect(wrapper.find('.rule-double').exists()).toBe(false)
    expect(textOf(wrapper)).toContain('未加载完整')
  })

  test('完整的一天画结算线', () => {
    const wrapper = mount(DayReceipt, { props: { group: makeGroup([5000]) } })
    expect(wrapper.find('.rule-double').exists()).toBe(true)
  })
})

describe('DayReceipt 的形制', () => {
  test('日期栏显示不补零的日号与星期', () => {
    const wrapper = mount(DayReceipt, { props: { group: makeGroup([100]) } })
    expect(textOf(wrapper)).toContain('14')
    expect(textOf(wrapper)).toContain('三')
  })

  test('转账行不带正负号，且不计入日计', async () => {
    // 转账无收支方向，不计入当日合计。
    const group = makeGroup([30000], { kind: 'transfer' })
    const wrapper = mount(DayReceipt, { props: { group } })

    expect(textOf(wrapper)).toContain('300.00')
    expect(textOf(wrapper)).not.toContain('+300.00')

    const { expenseRowSumCents, dayTotalCents } = readRendered(wrapper)
    expect(expenseRowSumCents).toBe(0)
    expect(dayTotalCents).toBe(0)
  })

  test('流水行显示「账户 · 备注」两段信息', () => {
    const group = makeGroup([3200])
    group.items[0].note = '和同事一起吃'

    const wrapper = mount(DayReceipt, { props: { group } })
    expect(textOf(wrapper)).toContain('微信钱包')
    expect(textOf(wrapper)).toContain('和同事一起吃')
  })

  test('转账行的次级信息是「转出 → 转入」', () => {
    const wrapper = mount(DayReceipt, { props: { group: makeGroup([100], { kind: 'transfer' }) } })
    expect(textOf(wrapper)).toContain('微信钱包')
    expect(textOf(wrapper)).toContain('支付宝')
  })

  test('部分退款与全额退款展示净支出、标签与原价，且日计与各行净额一致', () => {
    const partial = { ...txn('t1', 30000, 'expense'), refundedCents: 10000 }
    const full = { ...txn('t2', 15000, 'expense'), refundedCents: 15000 }
    const group: DayGroupDto = {
      date: '2026-10-14',
      expenseCents: 20000,
      incomeCents: 0,
      items: [partial, full],
      refundItems: [],
      partial: false,
    }
    const wrapper = mount(DayReceipt, { props: { group } })
    expect(textOf(wrapper)).toContain('已退 100.00')
    expect(textOf(wrapper)).toContain('原 300.00')
    expect(textOf(wrapper)).toContain('已全退')
    expect(textOf(wrapper)).toContain('原 150.00')

    const { expenseRowSumCents, dayTotalCents } = readRendered(wrapper)
    expect(expenseRowSumCents).toBe(20000)
    expect(dayTotalCents).toBe(-20000)
  })

  test('仅含退款日条目的小票展示退款明细与提示，不计入当日收支，点击触发 pickRefund', async () => {
    const refund = {
      id: 'rf-1',
      transactionId: 't1',
      amountCents: 10000,
      occurredOn: '2026-10-14',
      accountId: 'a1',
      accountName: '支付宝',
      note: '退差价',
      createdAt: '2026-10-14T08:00:00.000Z',
      transactionOccurredOn: '2026-09-28',
      transactionAmountCents: 30000,
      transactionKind: 'expense' as const,
      memberId: null,
      memberName: null,
      categoryId: 'c1',
      categoryName: '服饰',
      parentCategoryId: 'p1',
      parentCategoryName: '购物',
      categoryIcon: 'ShoppingBag',
      transactionNote: '运动鞋',
    }
    const group: DayGroupDto = {
      date: '2026-10-14',
      expenseCents: 0,
      incomeCents: 0,
      items: [],
      refundItems: [refund],
      partial: false,
    }
    const wrapper = mount(DayReceipt, { props: { group } })
    expect(textOf(wrapper)).toContain('退款 · 服饰')
    expect(textOf(wrapper)).toContain('抵扣 09/28')
    expect(textOf(wrapper)).toContain('+100.00')
    expect(textOf(wrapper)).toContain('本日只有退款，已抵扣原账单支出')
    expect(readRendered(wrapper).dayTotalCents).toBe(0)

    await wrapper.find('button').trigger('click')
    expect(wrapper.emitted('pickRefund')?.[0]).toEqual([refund])
  })
})
