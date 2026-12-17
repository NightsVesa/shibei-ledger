// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { localDb } from '@/lib/offline-db'
import { queries } from '@/lib/queries'
import { useAppearanceStore } from '@/stores/appearance'
import { useLedgerStore } from '@/stores/ledger'
import type { MemberDto } from '@shared/contracts'

import { BUILTIN_THEMES, type ThemeDefinition } from '@shared/themes'
import { toDateKey } from '@/lib/date'

vi.mock('@/lib/queries', () => ({
  queries: {
    accounts: vi.fn(),
    categories: vi.fn(),
    members: vi.fn(),
    themeCatalog: vi.fn(),
    updateMember: vi.fn(),
    memberBackground: vi.fn(),
    uploadMemberBackground: vi.fn(),
    deleteMemberBackground: vi.fn(),
  },
}))

const BG_ME = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='

function makeMembers(): MemberDto[] {
  return [
    {
      id: 'm1',
      name: '我',
      sortOrder: 10,
      archived: false,
      transactionCount: 3,
      theme: 'snow',
      font: 'pixel',
      hasBackgroundImage: true,
      backgroundImageVersion: 'v1',
    },
    {
      id: 'm2',
      name: 'TA',
      sortOrder: 20,
      archived: false,
      transactionCount: 1,
      theme: 'sakura',
      font: 'kaiti',
      hasBackgroundImage: false,
      backgroundImageVersion: null,
    },
  ]
}

beforeEach(async () => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('data-font')
  document.documentElement.removeAttribute('data-backdrop-dark')
  document.documentElement.removeAttribute('data-has-bg-image')
  document.documentElement.style.removeProperty('--user-bg-image')
  document.head.innerHTML = '<meta name="theme-color" content="#E8E8E8" />'
  await localDb.resources.clear()

  setActivePinia(createPinia())
  vi.mocked(queries.accounts).mockResolvedValue({ accounts: [], netWorthCents: 0 })
  vi.mocked(queries.categories).mockResolvedValue({ all: [], tree: { expense: [], income: [] } })
  vi.mocked(queries.members).mockResolvedValue({ primaryMemberId: 'm1', members: makeMembers() })
  vi.mocked(queries.themeCatalog).mockReset().mockResolvedValue({
    catalogVersion: 'builtin',
    fetchedAt: '2026-12-17T00:00:00.000Z',
    source: 'builtin',
    themes: [...BUILTIN_THEMES],
  })
  vi.mocked(queries.memberBackground).mockResolvedValue({ backgroundImage: BG_ME, version: 'v1' })
  vi.mocked(queries.updateMember).mockReset().mockResolvedValue({ member: makeMembers()[0]! })
  vi.mocked(queries.uploadMemberBackground).mockReset().mockResolvedValue({
    member: makeMembers()[0]!,
    version: 'v2',
  })
  vi.mocked(queries.deleteMemberBackground).mockReset().mockResolvedValue({
    member: { ...makeMembers()[0]!, hasBackgroundImage: false, backgroundImageVersion: null },
  })
})

afterEach(() => {
  localStorage.clear()
})

describe('useAppearanceStore 成员联动与持久化', () => {
  test('切换本机默认记账人时，自动切换该成员的主题、字体与背景图', async () => {
    const ledger = useLedgerStore()
    ledger.members = makeMembers()
    ledger.setDeviceMember('m1')

    const appearance = useAppearanceStore()
    await flushPromises()

    expect(appearance.theme).toBe('snow')
    expect(appearance.font).toBe('pixel')
    expect(appearance.backgroundImage).toBe(BG_ME)
    expect(document.documentElement.getAttribute('data-theme')).toBe('snow')
    expect(document.documentElement.getAttribute('data-has-bg-image')).toBe('true')
    expect(queries.memberBackground).toHaveBeenCalledWith('m1')

    // 切换到第二位成员 TA：立即切换为 TA 的个性化风格，且清空背景图
    ledger.setDeviceMember('m2')
    await flushPromises()

    expect(appearance.theme).toBe('sakura')
    expect(appearance.font).toBe('kaiti')
    expect(appearance.backgroundImage).toBeNull()
    expect(document.documentElement.getAttribute('data-theme')).toBe('sakura')
    expect(document.documentElement.getAttribute('data-font')).toBe('kaiti')
    expect(document.documentElement.hasAttribute('data-has-bg-image')).toBe(false)

    // 切回 m1 时命中 IndexedDB 缓存，无需重复请求背景图接口
    vi.mocked(queries.memberBackground).mockClear()
    ledger.setDeviceMember('m1')
    await flushPromises()

    expect(appearance.backgroundImage).toBe(BG_ME)
    expect(queries.memberBackground).not.toHaveBeenCalled()
  })

  test('更新主题、字体、背景图支持乐观生效并在请求失败时回滚', async () => {
    const ledger = useLedgerStore()
    const current = makeMembers()
    ledger.members = current
    ledger.setDeviceMember('m2')

    const appearance = useAppearanceStore()
    await flushPromises()

    // 成功保存主题
    vi.mocked(queries.members).mockResolvedValueOnce({
      primaryMemberId: 'm1',
      members: [current[0]!, { ...current[1]!, theme: 'starry' }],
    })
    await appearance.setTheme('starry')
    expect(queries.updateMember).toHaveBeenCalledWith('m2', { theme: 'starry' })
    expect(appearance.theme).toBe('starry')
    expect(document.documentElement.getAttribute('data-backdrop-dark')).toBe('true')

    // 保存字体失败时回滚
    vi.mocked(queries.updateMember).mockRejectedValueOnce(new Error('network'))
    await expect(appearance.setFont('serif')).rejects.toThrow('network')
    expect(appearance.font).toBe('kaiti')
    expect(document.documentElement.getAttribute('data-font')).toBe('kaiti')

    // 上传与清除自定义背景图
    vi.mocked(queries.members).mockResolvedValueOnce({
      primaryMemberId: 'm1',
      members: [current[0]!, { ...current[1]!, theme: 'starry', hasBackgroundImage: true, backgroundImageVersion: 'v2' }],
    })
    await appearance.setBackgroundImage(BG_ME)
    expect(queries.uploadMemberBackground).toHaveBeenCalledWith('m2', BG_ME)
    expect(appearance.backgroundImage).toBe(BG_ME)

    vi.mocked(queries.members).mockResolvedValueOnce({
      primaryMemberId: 'm1',
      members: [current[0]!, { ...current[1]!, theme: 'starry', hasBackgroundImage: false, backgroundImageVersion: null }],
    })
    await appearance.clearBackgroundImage()
    expect(queries.deleteMemberBackground).toHaveBeenCalledWith('m2')
    expect(appearance.backgroundImage).toBeNull()

    // 退出登录重置恢复默认
    appearance.reset()
    expect(appearance.theme).toBe('classic')
    expect(appearance.font).toBe('pixel')
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
    expect(document.documentElement.hasAttribute('data-font')).toBe(false)
  })

  test('同步远程主题目录、支持上新徽标清除、节日限定试用预览与忽略', async () => {
    const today = toDateKey(new Date())
    const remoteFestival: ThemeDefinition = {
      id: 'winter-solstice',
      version: 1,
      name: '冬至暖汤',
      badge: '冬至',
      group: 'limited',
      publishedAt: today,
      palette: {
        counter: '#271e1b',
        counterInk: '#f8f2ea',
        counterInkSoft: '#d5c6b8',
        darkBackdrop: true,
        gradient: 'linear-gradient(160deg, #211815 0%, #342722 100%)',
      },
      schedule: {
        startsAt: today,
        endsAt: today,
        featured: true,
        tagline: '冬至限定「冬至暖汤」已上线',
      },
      source: 'remote',
    }

    vi.mocked(queries.themeCatalog).mockResolvedValueOnce({
      catalogVersion: '2026.12.21',
      fetchedAt: new Date().toISOString(),
      source: 'remote',
      themes: [...BUILTIN_THEMES, remoteFestival],
    })

    const ledger = useLedgerStore()
    ledger.members = makeMembers()
    ledger.setDeviceMember('m2')

    const appearance = useAppearanceStore()
    await flushPromises()

    expect(appearance.catalog.some((item) => item.id === 'winter-solstice')).toBe(true)
    expect(appearance.hasUnseenThemes).toBe(true)
    expect(appearance.activeCampaignTheme?.id).toBe('winter-solstice')

    // 试用预览实时生效但不落库
    appearance.startPreview('winter-solstice')
    expect(appearance.previewTheme?.id).toBe('winter-solstice')
    expect(document.documentElement.getAttribute('data-theme')).toBe('winter-solstice')
    expect(queries.updateMember).not.toHaveBeenCalled()

    // 取消试用后恢复原主题
    appearance.cancelPreview()
    expect(appearance.previewTheme).toBeNull()
    expect(document.documentElement.getAttribute('data-theme')).toBe('sakura')

    // 标记已读后清除上新提示；忽略活动后隐藏提示条
    appearance.markCatalogSeen()
    expect(appearance.hasUnseenThemes).toBe(false)

    appearance.dismissCampaign(remoteFestival)
    expect(appearance.activeCampaignTheme).toBeNull()
  })
})
