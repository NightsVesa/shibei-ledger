import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, expect, test, vi } from 'vitest'
import TxnSheet from '@/components/TxnSheet.vue'
import { useLedgerStore } from '@/stores/ledger'
import { openTxnSheet, openTxnSheetForEdit, useRefundSheet, useTxnSheet } from '@/composables/useTxnSheet'
import type { TransactionDto } from '@shared/contracts'

const { update } = vi.hoisted(() => ({ update: vi.fn() }))
vi.mock('@/lib/queries', () => ({ queries: { updateTransaction: update } }))
vi.mock('@/lib/offline', () => ({ online: { value: true } }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function setup() {
  // happy-dom 取消动画时会产生未处理的拒绝，交互测试使用减少动态效果模式。
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
  } as MediaQueryList))
  setActivePinia(createPinia())
  const ledger = useLedgerStore()
  vi.spyOn(ledger, 'ensure').mockResolvedValue()
  ledger.members = ['我', 'TA'].map((name, i) => ({
    id: String(i), name, sortOrder: i, transactionCount: i, archived: false,
  }))
  ledger.setDeviceMember('1')
  ledger.accounts = (['unassigned', 'member', 'shared'] as const).map((ownerKind) => ({
    id: ownerKind, name: ownerKind, ownerKind, memberId: ownerKind === 'member' ? '0' : null,
    memberName: null, icon: 'Wallet', kind: 'cash', initialBalanceCents: 0, balanceCents: 0,
    archived: false, includeInNetWorth: true, transactionCount: 0, sortOrder: 0,
  }))
  ledger.categories = ['root', 'child', 'other', 'salary'].map((id) => ({
    id, name: id, kind: id === 'salary' ? 'income' : 'expense',
    defaultShared: id === 'root', parentId: id === 'child' ? 'root' : null,
    icon: null, archived: false, isSystem: false, sortOrder: 0,
  }))
  const slot = { template: '<div><slot /></div>' }
  return mount(TxnSheet, { attachTo: document.body, global: { stubs: {
    Sheet: slot, SheetContent: slot, SheetHeader: slot, SheetTitle: slot, SheetDescription: slot,
    Dialog: true, CategoryPicker: true, AccountPicker: true, DateField: true,
  } } })
}
afterEach(() => {
  useTxnSheet().open.value = false
  useRefundSheet().open.value = false
  localStorage.removeItem('shibei:last-account')
  update.mockClear()
  vi.restoreAllMocks()
})

test('新建默认本机，账户和父分类联动，手选后固定', async () => {
  const wrapper = setup()
  openTxnSheet()
  await flushPromises()
  const selected = () => wrapper.get('[role="radio"][aria-checked="true"]').text()
  expect(selected()).toBe('TA')
  const pick = async (name: string, id: string) => {
    wrapper.findAllComponents({ name })[0]!.vm.$emit('select', id)
    await flushPromises()
  }
  await pick('AccountPicker', 'member')
  expect(selected()).toBe('我')
  await pick('AccountPicker', 'shared')
  expect(selected()).toBe('共同')
  await pick('AccountPicker', 'member')
  await pick('CategoryPicker', 'child')
  expect(selected()).toBe('共同')
  await wrapper.findAll('[role="radio"]')[1]!.trigger('click')
  await pick('AccountPicker', 'shared')
  await pick('CategoryPicker', 'root')
  expect(selected()).toBe('TA')
  wrapper.unmount()
})

test('编辑回显共同并可改为成员提交', async () => {
  const wrapper = setup()
  openTxnSheetForEdit({ id: 'txn', memberId: null, kind: 'expense', categoryId: 'other',
    amountCents: 100, occurredOn: '2026-12-01', note: '', accountId: 'member', toAccountId: null } as TransactionDto)
  await flushPromises()
  expect(wrapper.get('[aria-checked="true"]').text()).toBe('共同')
  await wrapper.findAll('[role="radio"]')[0]!.trigger('click')
  await wrapper.findAll('button').find((b) => b.text() === '保存修改')!.trigger('click')
  await flushPromises()
  expect(update).toHaveBeenCalledWith('txn', expect.objectContaining({ memberId: '0' }))
  wrapper.unmount()
})

const expense = {
  id: 'txn', memberId: '1', kind: 'expense', categoryId: 'other', amountCents: 3500,
  occurredOn: '2026-12-01', note: '', accountId: 'member', toAccountId: null,
} as TransactionDto

async function edit(overrides: Partial<TransactionDto> = {}) {
  const wrapper = setup()
  openTxnSheetForEdit({ ...expense, ...overrides })
  await flushPromises()
  const save = wrapper.findAll('button').find((b) => b.text() === '保存修改')!
  const amount = wrapper.get<HTMLInputElement>('input[aria-label="金额（元）"]')
  return { wrapper, save, amount }
}

test('编辑收入直接回显收入分类，重新打开面板不沿用上笔草稿', async () => {
  const { wrapper } = await edit({ kind: 'income', categoryId: 'salary' })
  expect(wrapper.get('[role="tab"][aria-selected="true"]').text()).toBe('收入')
  expect(wrapper.text()).not.toContain('不可改类型')
  expect(wrapper.text()).toContain('salary')
  await wrapper.get('#txn-expense-tab').trigger('click')
  useTxnSheet().open.value = false
  await flushPromises()
  openTxnSheetForEdit(expense)
  await flushPromises()
  await wrapper.get('#txn-income-tab').trigger('click')
  expect(wrapper.text()).toContain('选择分类')
  wrapper.unmount()
})

test('编辑时收支各自保留分类，切换和重新选分类不改变原归属', async () => {
  const { wrapper, save } = await edit()
  await wrapper.get('#txn-income-tab').trigger('click')
  expect(wrapper.text()).toContain('选择分类')
  expect(save.element.disabled).toBe(true)
  wrapper.findComponent({ name: 'CategoryPicker' }).vm.$emit('select', 'salary')
  await flushPromises()
  await wrapper.get('#txn-expense-tab').trigger('click')
  expect(wrapper.text()).toContain('other')
  await wrapper.get('#txn-income-tab').trigger('click')
  expect(wrapper.text()).toContain('salary')
  await save.trigger('click')
  expect(update).toHaveBeenCalledWith('txn', expect.objectContaining({
    kind: 'income', categoryId: 'salary', toAccountId: null, memberId: '1',
  }))
  wrapper.unmount()
})

test('改为转账补齐转出账户，切回转账恢复转入账户并清空分类', async () => {
  localStorage.setItem('shibei:last-account', 'member')
  const { wrapper, save } = await edit({ accountId: null, memberId: null })
  await wrapper.get('#txn-transfer-tab').trigger('click')
  wrapper.findAllComponents({ name: 'AccountPicker' })[1]!.vm.$emit('select', 'shared')
  await flushPromises()
  await wrapper.get('#txn-expense-tab').trigger('click')
  expect(wrapper.text()).toContain('other')
  await wrapper.get('#txn-transfer-tab').trigger('click')
  expect(wrapper.get('[aria-label="转入账户：shared"]').text()).toBe('shared')
  await save.trigger('click')
  expect(update).toHaveBeenCalledWith('txn', expect.objectContaining({
    kind: 'transfer', categoryId: null, accountId: 'member', toAccountId: 'shared', memberId: null,
  }))
  wrapper.unmount()
})

test.each([
  { cents: 3500, keys: ['8', '.', '5'], display: '8.5', result: 850 },
  { cents: 3550, keys: ['退格', '8'], display: '35.58', result: 3558 },
  { cents: 3500, keys: ['.', '5'], display: '0.5', result: 50 },
])('数字键盘编辑 $cents 分得到 $display 元', async ({ cents, keys, display, result }) => {
  const { wrapper, save, amount } = await edit({ amountCents: cents })
  for (const key of keys) {
    const button = key === '退格' ? wrapper.get('[aria-label="退格，长按清空"]')
      : wrapper.findAll('.number-pad button').find((b) => b.text() === key)!
    await button.trigger('click')
  }
  expect(amount.element.value).toBe(display)
  await save.trigger('click')
  expect(update).toHaveBeenCalledWith('txn', expect.objectContaining({ amountCents: result }))
  wrapper.unmount()
})

test('金额框允许光标修改中间数字，全角输入规范化后按回车提交', async () => {
  const { wrapper, amount } = await edit({ amountCents: 13550 })
  expect(amount.element.value).toBe('135.50')
  amount.element.focus()
  amount.element.setRangeText('４', 1, 2, 'end')
  amount.element.setSelectionRange(2, 2)
  await amount.trigger('input')
  expect(amount.element.value).toBe('145.50')
  expect(amount.element.selectionStart).toBe(2)
  await amount.trigger('keydown', { key: 'Enter' })
  expect(update).toHaveBeenCalledWith('txn', expect.objectContaining({ amountCents: 14550 }))
  wrapper.unmount()
})

test('新建时金额框粘贴全角小数，过滤多余字符并继续用数字键盘输入', async () => {
  const wrapper = setup()
  openTxnSheet()
  await flushPromises()
  const amount = wrapper.get<HTMLInputElement>('input[aria-label="金额（元）"]')
  await amount.setValue('￥．５６７')
  expect(amount.element.value).toBe('0.56')
  await wrapper.get('[aria-label="退格，长按清空"]').trigger('click')
  expect(amount.element.value).toBe('0.5')
  wrapper.unmount()
})

test('物理键盘直输避开输入框、选择器、快捷键和关闭后的面板', async () => {
  const { wrapper, amount } = await edit()
  function key(key: string, target: EventTarget = window, options: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
    target.dispatchEvent(event)
    return event.defaultPrevented
  }
  expect(key('Escape')).toBe(false)
  expect(key('8', window, { ctrlKey: true })).toBe(false)
  expect(key('8', wrapper.get('[aria-label="备注"]').element)).toBe(false)
  expect(key('8', amount.element)).toBe(false)
  await wrapper.findAll('button').find((b) => b.text() === 'other')!.trigger('click')
  expect(key('8')).toBe(false)
  wrapper.findComponent({ name: 'CategoryPicker' }).vm.$emit('update:open', false)
  await flushPromises()
  for (const digit of ['８', '．', '2', 'Backspace', '5']) expect(key(digit)).toBe(true)
  await flushPromises()
  expect(amount.element.value).toBe('8.5')
  wrapper.unmount()
  expect(key('8')).toBe(false)
})

test('编辑已有退款的支出时显示退款管理入口，并拦截改类型与低于已退总额的金额', async () => {
  const refundedTxn = {
    ...expense,
    amountCents: 30000,
    refundedCents: 12000,
    refunds: [
      {
        id: 'rf-1',
        transactionId: 'txn',
        amountCents: 12000,
        occurredOn: '2026-12-02',
        accountId: 'member',
        accountName: 'member',
        note: '部分退货',
        createdAt: '2026-12-02T01:00:00.000Z',
      },
    ],
  }
  const { wrapper, amount, save } = await edit(refundedTxn)
  expect(wrapper.text()).toContain('已退 ¥120.00')
  expect(wrapper.text()).toContain('实付 ¥180.00')

  // 禁止切换到收入
  await wrapper.get('#txn-income-tab').trigger('click')
  expect(wrapper.get('[role="tab"][aria-selected="true"]').text()).toBe('支出')

  // 金额改小到 100（小于已退 120）时阻止提交
  await amount.setValue('100')
  await save.trigger('click')
  expect(update).not.toHaveBeenCalled()

  // 点击退款管理条打开 RefundSheet
  await wrapper.findAll('button').find((b) => b.text().includes('管理'))!.trigger('click')
  expect(useRefundSheet().open.value).toBe(true)
  expect(useRefundSheet().target.value?.id).toBe('txn')
  wrapper.unmount()
})
