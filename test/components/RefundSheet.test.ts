// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, test, vi } from 'vitest'
import RefundSheet from '@/components/RefundSheet.vue'
import { openRefundSheet, useRefundSheet } from '@/composables/useTxnSheet'
import { useLedgerStore } from '@/stores/ledger'
import type { TransactionDto, TransactionRefundDto } from '@shared/contracts'

const { createRefund, updateRefund, deleteRefund } = vi.hoisted(() => ({
  createRefund: vi.fn(),
  updateRefund: vi.fn(),
  deleteRefund: vi.fn(),
}))

vi.mock('@/lib/queries', () => ({
  queries: { createRefund, updateRefund, deleteRefund },
}))
vi.mock('@/lib/offline', () => ({ online: { value: true } }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const baseTxn: TransactionDto = {
  id: 'txn-1',
  memberId: 'm1',
  memberName: '我',
  kind: 'expense',
  amountCents: 30000,
  refundedCents: 0,
  refunds: [],
  occurredOn: '2026-04-28',
  note: '运动鞋',
  categoryId: 'c1',
  categoryName: '服饰',
  parentCategoryId: 'p1',
  parentCategoryName: '购物',
  categoryIcon: 'ShoppingBag',
  accountId: 'acc-1',
  accountName: '支付宝',
  toAccountId: null,
  toAccountName: null,
  recurringRuleId: null,
  createdAt: '2026-04-28T10:00:00.000Z',
}

function setup() {
  setActivePinia(createPinia())
  const ledger = useLedgerStore()
  vi.spyOn(ledger, 'ensure').mockResolvedValue()
  vi.spyOn(ledger, 'refresh').mockResolvedValue()
  ledger.accounts = [
    {
      id: 'acc-1', name: '支付宝', kind: 'ewallet', ownerKind: 'unassigned', memberId: null, memberName: null,
      icon: 'Smartphone', initialBalanceCents: 0, balanceCents: 0, includeInNetWorth: true,
      sortOrder: 0, archived: false, transactionCount: 1,
    },
    {
      id: 'acc-2', name: '储蓄卡', kind: 'debit', ownerKind: 'unassigned', memberId: null, memberName: null,
      icon: 'Landmark', initialBalanceCents: 0, balanceCents: 0, includeInNetWorth: true,
      sortOrder: 1, archived: false, transactionCount: 0,
    },
  ]

  const slot = { template: '<div><slot /></div>' }
  return mount(RefundSheet, {
    global: {
      stubs: {
        Sheet: slot, SheetContent: slot, SheetHeader: slot, SheetTitle: slot, SheetDescription: slot,
        Dialog: slot, DialogContent: slot, DialogHeader: slot, DialogTitle: slot, DialogDescription: slot, DialogFooter: slot,
        AccountPicker: true, DateField: true,
      },
    },
  })
}

afterEach(() => {
  useRefundSheet().open.value = false
  createRefund.mockReset()
  updateRefund.mockReset()
  deleteRefund.mockReset()
  vi.restoreAllMocks()
})

describe('RefundSheet 退款管理', () => {
  test('支持一键全额退款与部分退款并校验金额上限', async () => {
    const wrapper = setup()
    openRefundSheet(structuredClone(baseTxn))
    await flushPromises()

    const amountInput = wrapper.get<HTMLInputElement>('input[aria-label="退款金额（元）"]')
    const submitBtn = () => wrapper.findAll('button').find((b) => b.text() === '确认退款')!

    // 超出原金额 300 元时提示并禁用提交
    await amountInput.setValue('350')
    expect(wrapper.text()).toContain('超出可退金额上限')
    expect(submitBtn().element.disabled).toBe(true)

    // 点击一键「全额退款」自动填满 300.00
    await wrapper.findAll('button').find((b) => b.text() === '全额退款')!.trigger('click')
    expect(amountInput.element.value).toBe('300.00')
    expect(submitBtn().element.disabled).toBe(false)

    // 改为部分退款 100 元并填写备注
    await amountInput.setValue('100')
    await wrapper.get('input[aria-label="退款备注"]').setValue('退差价')
    const createdRefund: TransactionRefundDto = {
      id: 'rf-1',
      transactionId: 'txn-1',
      amountCents: 10000,
      occurredOn: '2026-05-02',
      accountId: 'acc-1',
      accountName: '支付宝',
      note: '退差价',
      createdAt: '2026-05-02T01:00:00.000Z',
    }
    createRefund.mockResolvedValue({
      refund: createdRefund,
      transaction: { ...baseTxn, refundedCents: 10000, refunds: [createdRefund] },
    })

    await submitBtn().trigger('click')
    await flushPromises()

    expect(createRefund).toHaveBeenCalledWith('txn-1', expect.objectContaining({
      amountCents: 10000,
      accountId: 'acc-1',
      note: '退差价',
    }))
    // 保存后更新进度：已退 100.00，实付净额 200.00，快捷按钮变为「退剩余 200.00」
    expect(wrapper.text()).toContain('退剩余 200.00')
    expect(wrapper.text()).toContain('退款明细（1 笔）')
    wrapper.unmount()
  })

  test('点击已有退款条目可修改或撤销，全额退款后隐藏新增表单', async () => {
    const existingRefund: TransactionRefundDto = {
      id: 'rf-1',
      transactionId: 'txn-1',
      amountCents: 30000,
      occurredOn: '2026-05-02',
      accountId: 'acc-1',
      accountName: '支付宝',
      note: '整单退货',
      createdAt: '2026-05-02T01:00:00.000Z',
    }
    const wrapper = setup()
    openRefundSheet({
      ...baseTxn,
      refundedCents: 30000,
      refunds: [existingRefund],
    })
    await flushPromises()

    expect(wrapper.text()).toContain('该笔支出已全额退款')
    expect(wrapper.find('input[aria-label="退款金额（元）"]').exists()).toBe(false)

    // 点击已有记录进入编辑态
    await wrapper.findAll('button').find((b) => b.text().includes('整单退货'))!.trigger('click')
    await flushPromises()

    const amountInput = wrapper.get<HTMLInputElement>('input[aria-label="退款金额（元）"]')
    expect(amountInput.element.value).toBe('300.00')

    // 修改金额为 120 元
    await amountInput.setValue('120')
    const updatedRefund = { ...existingRefund, amountCents: 12000 }
    updateRefund.mockResolvedValue({
      refund: updatedRefund,
      transaction: { ...baseTxn, refundedCents: 12000, refunds: [updatedRefund] },
    })
    await wrapper.findAll('button').find((b) => b.text() === '保存退款修改')!.trigger('click')
    await flushPromises()
    expect(updateRefund).toHaveBeenCalledWith('txn-1', 'rf-1', expect.objectContaining({ amountCents: 12000 }))

    // 再次点击记录并撤销退款
    await wrapper.findAll('button').find((b) => b.text().includes('整单退货'))!.trigger('click')
    await flushPromises()
    deleteRefund.mockResolvedValue({ ok: true, transaction: { ...baseTxn, refundedCents: 0, refunds: [] } })
    await wrapper.get('[aria-label="删除这笔退款"]').trigger('click')
    await wrapper.findAll('button').find((b) => b.text() === '撤销')!.trigger('click')
    await flushPromises()

    expect(deleteRefund).toHaveBeenCalledWith('txn-1', 'rf-1')
    expect(wrapper.text()).toContain('全额退款')
    wrapper.unmount()
  })
})
