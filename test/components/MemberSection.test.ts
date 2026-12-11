import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { expect, test } from 'vitest'
import MemberSection from '@/components/settings/MemberSection.vue'
import { useLedgerStore } from '@/stores/ledger'

test('成员列表、设备默认人、快捷指令和活跃上限', async () => {
  setActivePinia(createPinia())
  const ledger = useLedgerStore()
  ledger.members = ['我', 'TA', '小贝'].map((name, i) => ({
    id: String(i), name, sortOrder: i, transactionCount: i, archived: i === 2,
  }))
  const wrapper = mount(MemberSection, { global: { stubs: { MemberSheet: true } } })
  expect(wrapper.text()).toContain('已归档')
  expect(wrapper.text()).toContain('2 笔')
  expect(wrapper.text()).toContain('X-Shibei-Owner: shared')
  const inputs = wrapper.findAll('input')
  expect(inputs).toHaveLength(2)
  await inputs[1]!.setValue(true)
  expect(ledger.deviceMemberId).toBe('1')
  await wrapper.get('button').trigger('click')
  expect(wrapper.getComponent({ name: 'MemberSheet' }).props('open')).toBe(true)
  ledger.members.push(...Array.from({ length: 4 }, (_, i) => ({ ...ledger.members[0]!, id: 'x' + i })))
  await wrapper.vm.$nextTick()
  expect(wrapper.findAll('button').map((button) => button.text())).not.toContain('添加')
  wrapper.unmount()
})
