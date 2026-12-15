// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import AppearanceSection from '@/components/settings/AppearanceSection.vue'
import { localDb } from '@/lib/offline-db'
import { online } from '@/lib/offline'
import { queries } from '@/lib/queries'
import { compressBackgroundImage } from '@/lib/image-compress'
import { useLedgerStore } from '@/stores/ledger'
import type { MemberDto } from '@shared/contracts'

vi.mock('@/lib/queries', () => ({
  queries: {
    accounts: vi.fn(),
    categories: vi.fn(),
    members: vi.fn(),
    updateMember: vi.fn(),
    memberBackground: vi.fn(),
    uploadMemberBackground: vi.fn(),
    deleteMemberBackground: vi.fn(),
  },
}))

vi.mock('@/lib/image-compress', () => ({
  compressBackgroundImage: vi.fn(),
}))

const SAMPLE_BG = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='

function makeMembers(): MemberDto[] {
  return [
    {
      id: 'm1',
      name: '我',
      sortOrder: 10,
      archived: false,
      transactionCount: 2,
      theme: 'classic',
      font: 'pixel',
      hasBackgroundImage: false,
      backgroundImageVersion: null,
    },
    {
      id: 'm2',
      name: 'TA',
      sortOrder: 20,
      archived: false,
      transactionCount: 1,
      theme: 'snow',
      font: 'kaiti',
      hasBackgroundImage: false,
      backgroundImageVersion: null,
    },
  ]
}

beforeEach(async () => {
  localStorage.clear()
  online.value = true
  await localDb.resources.clear()
  setActivePinia(createPinia())
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('data-font')
  document.documentElement.removeAttribute('data-backdrop-dark')
  document.documentElement.removeAttribute('data-has-bg-image')
  document.documentElement.style.removeProperty('--user-bg-image')

  vi.mocked(queries.accounts).mockResolvedValue({ accounts: [], netWorthCents: 0 })
  vi.mocked(queries.categories).mockResolvedValue({ all: [], tree: { expense: [], income: [] } })
  vi.mocked(queries.members).mockResolvedValue({ primaryMemberId: 'm1', members: makeMembers() })
  vi.mocked(queries.updateMember).mockReset().mockResolvedValue({ member: makeMembers()[0]! })
  vi.mocked(queries.memberBackground).mockReset().mockResolvedValue({ backgroundImage: null, version: null })
  vi.mocked(queries.uploadMemberBackground).mockReset().mockResolvedValue({
    member: { ...makeMembers()[0]!, hasBackgroundImage: true, backgroundImageVersion: 'v1' },
    version: 'v1',
  })
  vi.mocked(queries.deleteMemberBackground).mockReset().mockResolvedValue({
    member: makeMembers()[0]!,
  })
  vi.mocked(compressBackgroundImage).mockReset().mockResolvedValue(SAMPLE_BG)
})

afterEach(() => {
  localStorage.clear()
})

describe('AppearanceSection 设置面板', () => {
  test('默认折叠展示摘要，展开后可切换成员、字体、台面主题并上传/清除背景图', async () => {
    const ledger = useLedgerStore()
    ledger.members = makeMembers()
    ledger.setDeviceMember('m1')

    const wrapper = mount(AppearanceSection)
    await flushPromises()

    // 默认折叠
    const toggle = wrapper.get('button[aria-controls="appearance-settings-panel"]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.text()).toContain('我 · 点阵像素 · 经典灰台面')
    expect(wrapper.get('#appearance-settings-panel').attributes('data-open')).toBe('false')

    // 点击展开
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('#appearance-settings-panel').attributes('data-open')).toBe('true')

    // 切换字体为「人文宋体」
    const serifBtn = wrapper.findAll('button').find((b) => b.text().includes('人文宋体'))!
    vi.mocked(queries.members).mockResolvedValueOnce({
      primaryMemberId: 'm1',
      members: [{ ...makeMembers()[0]!, font: 'serif' }, makeMembers()[1]!],
    })
    await serifBtn.trigger('click')
    await flushPromises()
    expect(queries.updateMember).toHaveBeenCalledWith('m1', { font: 'serif' })
    expect(document.documentElement.getAttribute('data-font')).toBe('serif')

    // 切换主题为「冬日飘雪」
    const snowBtn = wrapper.findAll('button').find((b) => b.text().includes('冬日飘雪'))!
    vi.mocked(queries.members).mockResolvedValueOnce({
      primaryMemberId: 'm1',
      members: [{ ...makeMembers()[0]!, font: 'serif', theme: 'snow' }, makeMembers()[1]!],
    })
    await snowBtn.trigger('click')
    await flushPromises()
    expect(queries.updateMember).toHaveBeenCalledWith('m1', { theme: 'snow' })
    expect(document.documentElement.getAttribute('data-theme')).toBe('snow')

    // 切换当前配置成员到「TA」
    const taBtn = wrapper.findAll('[aria-label="切换配置成员"] button').find((b) => b.text() === 'TA')!
    await taBtn.trigger('click')
    await flushPromises()
    expect(ledger.deviceMemberId).toBe('m2')
    expect(toggle.text()).toContain('TA · 手写楷体 · 冬日飘雪')

    // 上传自定义背景图并清除
    const fileInput = wrapper.get('input[type="file"]')
    const file = new File(['img'], 'bg.png', { type: 'image/png' })
    Object.defineProperty(fileInput.element, 'files', { value: [file], configurable: true })
    vi.mocked(queries.members).mockResolvedValueOnce({
      primaryMemberId: 'm1',
      members: [
        makeMembers()[0]!,
        { ...makeMembers()[1]!, hasBackgroundImage: true, backgroundImageVersion: 'v1' },
      ],
    })
    await fileInput.trigger('change')
    await flushPromises()
    expect(compressBackgroundImage).toHaveBeenCalledWith(file)
    expect(queries.uploadMemberBackground).toHaveBeenCalledWith('m2', SAMPLE_BG)
    expect(document.documentElement.getAttribute('data-has-bg-image')).toBe('true')

    const clearBtn = wrapper.get('button[aria-label="清除自定义背景图"]')
    vi.mocked(queries.members).mockResolvedValueOnce({
      primaryMemberId: 'm1',
      members: [makeMembers()[0]!, makeMembers()[1]!],
    })
    await clearBtn.trigger('click')
    await flushPromises()
    expect(queries.deleteMemberBackground).toHaveBeenCalledWith('m2')
    expect(document.documentElement.hasAttribute('data-has-bg-image')).toBe(false)

    wrapper.unmount()
  })
})
