import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, expect, test, vi } from 'vitest'
import TxnSheet from '@/components/TxnSheet.vue'
import { useLedgerStore } from '@/stores/ledger'
import { openTxnSheet, openTxnSheetForEdit, useTxnSheet } from '@/composables/useTxnSheet'
import type { TransactionDto } from '@shared/contracts'

const { update } = vi.hoisted(() => ({ update: vi.fn() }))
vi.mock('@/lib/queries', () => ({ queries: { updateTransaction: update } }))
vi.mock('@/lib/offline', () => ({ online: { value: true } }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function setup() {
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
  ledger.categories = ['root', 'child', 'other'].map((id) => ({
    id, name: id, kind: 'expense', defaultShared: id === 'root', parentId: id === 'child' ? 'root' : null,
    icon: null, archived: false, isSystem: false, sortOrder: 0,
  }))
  const slot = { template: '<div><slot /></div>' }
  return mount(TxnSheet, { global: { stubs: {
    Sheet: slot, SheetContent: slot, SheetHeader: slot, SheetTitle: slot, SheetDescription: slot,
    Dialog: true, CategoryPicker: true, AccountPicker: true, DateField: true, NumberPad: true, SegmentedControl: true,
  } } })
}
afterEach(() => { useTxnSheet().open.value = false })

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
