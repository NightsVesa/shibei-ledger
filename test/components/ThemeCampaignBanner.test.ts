// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import ThemeCampaignBanner from '@/components/ThemeCampaignBanner.vue'
import { toDateKey } from '@/lib/date'
import { localDb } from '@/lib/offline-db'
import { online } from '@/lib/offline'
import { queries } from '@/lib/queries'
import { useLedgerStore } from '@/stores/ledger'
import type { MemberDto } from '@shared/contracts'
import { BUILTIN_THEMES, type ThemeDefinition } from '@shared/themes'

vi.mock('@/lib/queries', () => ({
  queries: {
    accounts: vi.fn(),
    categories: vi.fn(),
    members: vi.fn(),
    themeCatalog: vi.fn(),
    updateMember: vi.fn(),
    memberBackground: vi.fn(),
  },
}))

const today = toDateKey(new Date())

const FESTIVAL_THEME: ThemeDefinition = {
  id: 'lantern-2026',
  version: 1,
  name: '元宵灯影',
  badge: '元宵',
  group: 'limited',
  publishedAt: today,
  palette: {
    counter: '#361918',
    counterInk: '#fdf5ea',
    counterInkSoft: '#e5cabf',
    darkBackdrop: true,
  },
  schedule: {
    startsAt: today,
    endsAt: today,
    featured: true,
    tagline: '元宵限定「元宵灯影」已上线',
  },
  source: 'remote',
}

function makeMember(): MemberDto {
  return {
    id: 'm1',
    name: '我',
    sortOrder: 10,
    archived: false,
    transactionCount: 1,
    theme: 'classic',
    font: 'pixel',
    hasBackgroundImage: false,
    backgroundImageVersion: null,
  }
}

beforeEach(async () => {
  localStorage.clear()
  online.value = true
  await localDb.resources.clear()
  setActivePinia(createPinia())
  document.documentElement.removeAttribute('data-theme')
  vi.mocked(queries.accounts).mockResolvedValue({ accounts: [], netWorthCents: 0 })
  vi.mocked(queries.categories).mockResolvedValue({ all: [], tree: { expense: [], income: [] } })
  vi.mocked(queries.members).mockResolvedValue({ primaryMemberId: 'm1', members: [makeMember()] })
  vi.mocked(queries.memberBackground).mockResolvedValue({ backgroundImage: null, version: null })
  vi.mocked(queries.updateMember).mockReset().mockResolvedValue({ member: { ...makeMember(), theme: 'lantern-2026' } })
  vi.mocked(queries.themeCatalog).mockReset().mockResolvedValue({
    catalogVersion: '2026.03.03',
    fetchedAt: new Date().toISOString(),
    source: 'remote',
    themes: [...BUILTIN_THEMES, FESTIVAL_THEME],
  })
})

afterEach(() => {
  localStorage.clear()
})

describe('ThemeCampaignBanner 节日限定轻提示条', () => {
  test('支持试用、恢复原样与确认应用，并在忽略后隐藏', async () => {
    const ledger = useLedgerStore()
    ledger.members = [makeMember()]
    ledger.setDeviceMember('m1')

    const wrapper = mount(ThemeCampaignBanner)
    await flushPromises()

    expect(wrapper.text()).toContain('元宵限定「元宵灯影」已上线')

    // 点击试用：进入实时预览态，但不立即写库
    const tryBtn = wrapper.findAll('button').find((b) => b.text() === '试用')!
    await tryBtn.trigger('click')
    expect(wrapper.text()).toContain('正在试用「元宵灯影」')
    expect(document.documentElement.getAttribute('data-theme')).toBe('lantern-2026')
    expect(queries.updateMember).not.toHaveBeenCalled()

    // 点击恢复原样：退回 classic 并恢复发现态
    const restoreBtn = wrapper.findAll('button').find((b) => b.text() === '恢复原样')!
    await restoreBtn.trigger('click')
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
    expect(wrapper.text()).toContain('元宵限定「元宵灯影」已上线')

    // 再次试用并点击「就用这个」保存
    await wrapper.findAll('button').find((b) => b.text() === '试用')!.trigger('click')
    vi.mocked(queries.members).mockResolvedValueOnce({
      primaryMemberId: 'm1',
      members: [{ ...makeMember(), theme: 'lantern-2026' }],
    })
    await wrapper.findAll('button').find((b) => b.text() === '就用这个')!.trigger('click')
    await flushPromises()
    expect(queries.updateMember).toHaveBeenCalledWith('m1', { theme: 'lantern-2026' })
    // 已切换为当前活动主题后，提示条自动收起
    expect(wrapper.text()).toBe('')

    wrapper.unmount()
  })

  test('点击忽略按钮后不再提示该期活动', async () => {
    const ledger = useLedgerStore()
    ledger.members = [makeMember()]
    ledger.setDeviceMember('m1')

    const wrapper = mount(ThemeCampaignBanner)
    await flushPromises()

    expect(wrapper.text()).toContain('元宵限定「元宵灯影」已上线')
    await wrapper.get('button[aria-label="忽略主题提示"]').trigger('click')
    expect(wrapper.text()).toBe('')

    wrapper.unmount()
  })
})
