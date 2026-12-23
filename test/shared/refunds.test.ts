// @vitest-environment node
import { describe, expect, test } from 'vitest'
import {
  hasRefunds,
  isFullyRefunded,
  netAmountCentsOf,
  refundableCentsOf,
  refundedCentsOf,
} from '../../shared/refunds.ts'

describe('退款口径辅助函数', () => {
  test('无退款支出保持原金额，剩余可退等于原金额', () => {
    const txn = { kind: 'expense' as const, amountCents: 30000 }
    expect(refundedCentsOf(txn)).toBe(0)
    expect(netAmountCentsOf(txn)).toBe(30000)
    expect(refundableCentsOf(txn)).toBe(30000)
    expect(hasRefunds(txn)).toBe(false)
    expect(isFullyRefunded(txn)).toBe(false)
  })

  test('部分退款（含多次）按明细汇总计算净支出与可退余额', () => {
    const txn = {
      kind: 'expense' as const,
      amountCents: 30000,
      refunds: [{ amountCents: 8000 }, { amountCents: 12000 }],
    }
    expect(refundedCentsOf(txn)).toBe(20000)
    expect(netAmountCentsOf(txn)).toBe(10000)
    expect(refundableCentsOf(txn)).toBe(10000)
    expect(hasRefunds(txn)).toBe(true)
    expect(isFullyRefunded(txn)).toBe(false)
  })

  test('全额退款净支出为 0 且标记已全退', () => {
    const txn = { kind: 'expense' as const, amountCents: 15000, refundedCents: 15000 }
    expect(refundedCentsOf(txn)).toBe(15000)
    expect(netAmountCentsOf(txn)).toBe(0)
    expect(refundableCentsOf(txn)).toBe(0)
    expect(hasRefunds(txn)).toBe(true)
    expect(isFullyRefunded(txn)).toBe(true)
  })

  test('异常超退值被安全截断到原支出金额，净支出永不为负', () => {
    const txn = { kind: 'expense' as const, amountCents: 10000, refundedCents: 12000 }
    expect(refundedCentsOf(txn)).toBe(10000)
    expect(netAmountCentsOf(txn)).toBe(0)
    expect(refundableCentsOf(txn)).toBe(0)
    expect(isFullyRefunded(txn)).toBe(true)
  })

  test('收入与转账不受退款字段影响', () => {
    for (const kind of ['income', 'transfer'] as const) {
      const txn = { kind, amountCents: 5000, refundedCents: 2000 }
      expect(refundedCentsOf(txn)).toBe(0)
      expect(netAmountCentsOf(txn)).toBe(5000)
      expect(refundableCentsOf(txn)).toBe(0)
      expect(hasRefunds(txn)).toBe(false)
      expect(isFullyRefunded(txn)).toBe(false)
    }
  })
})
