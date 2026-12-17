/**
 * 个性化外观状态：
 * - 按当前设备默认记账人自动应用并多端同步字体、台面主题与背景图；
 * - 负责远程官方主题目录拉取、Dexie SWR 离线缓存与零闪烁快照；
 * - 管理设置页「上新」状态与总览页节日限定主题的临时试用/忽略态。
 */
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import {
  DEFAULT_FONT,
  DEFAULT_THEME,
  applyAppearanceToDocument,
  clearAppearanceCache,
  normalizeFont,
  normalizeTheme,
  readAppearanceCache,
  resolveThemeDefinition,
  writeAppearanceCache,
} from '@/lib/appearance'
import { toDateKey } from '@/lib/date'
import { localDb } from '@/lib/offline-db'
import { queries } from '@/lib/queries'
import { useLedgerStore } from '@/stores/ledger'
import { THEME_PRESETS, type FontPreset, type ThemeId } from '@shared/domain'
import {
  BUILTIN_THEMES,
  isThemeInSchedule,
  mergeThemeCatalog,
  validateThemeDefinition,
  type ThemeDefinition,
} from '@shared/themes'

interface CachedBackground {
  dataUrl: string
  version: string | null
}

interface CachedThemeCatalog {
  catalogVersion: string
  themes: ThemeDefinition[]
  fetchedAt: string
}

const CATALOG_CACHE_KEY = 'theme-catalog'
const CATALOG_TTL_MS = 6 * 60 * 60 * 1000
const SEEN_THEMES_KEY = 'shibei.seen-themes'
const DISMISSED_CAMPAIGNS_KEY = 'shibei.dismissed-campaigns'
const BUILTIN_ID_SET = new Set<string>(THEME_PRESETS)

function bgCacheKey(memberId: string): string {
  return `member-bg:${memberId}`
}

export function campaignKey(theme: Pick<ThemeDefinition, 'id' | 'version'>): string {
  return `${theme.id}@${theme.version}`
}

function readStringList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function writeStringList(key: string, items: readonly string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify([...new Set(items)].slice(-100)))
  } catch {
    /* 禁用本地存储时跳过 */
  }
}

async function readCachedBackground(memberId: string): Promise<CachedBackground | null> {
  try {
    const entry = await localDb.resources.get(bgCacheKey(memberId))
    const val = entry?.value as Partial<CachedBackground> | undefined
    if (typeof val?.dataUrl === 'string' && val.dataUrl.length > 0) {
      return { dataUrl: val.dataUrl, version: typeof val.version === 'string' ? val.version : null }
    }
  } catch {
    /* 离线存储不可用时忽略缓存 */
  }
  return null
}

async function writeCachedBackground(memberId: string, value: CachedBackground): Promise<void> {
  try {
    await localDb.resources.put({ key: bgCacheKey(memberId), value, at: Date.now() })
  } catch {
    /* 忽略 */
  }
}

async function removeCachedBackground(memberId: string): Promise<void> {
  try {
    await localDb.resources.delete(bgCacheKey(memberId))
  } catch {
    /* 忽略 */
  }
}

async function readCachedCatalog(): Promise<{ value: CachedThemeCatalog; at: number } | null> {
  try {
    const entry = await localDb.resources.get(CATALOG_CACHE_KEY)
    const val = entry?.value as Partial<CachedThemeCatalog> | undefined
    if (!val || !Array.isArray(val.themes)) return null
    const validThemes: ThemeDefinition[] = []
    for (const item of val.themes) {
      const checked = validateThemeDefinition(item)
      if (checked.ok) validThemes.push(checked.value)
    }
    return {
      value: {
        catalogVersion: typeof val.catalogVersion === 'string' ? val.catalogVersion : 'cached',
        themes: mergeThemeCatalog(validThemes.filter((item) => item.source === 'remote')),
        fetchedAt: typeof val.fetchedAt === 'string' ? val.fetchedAt : '',
      },
      at: typeof entry?.at === 'number' ? entry.at : 0,
    }
  } catch {
    return null
  }
}

async function writeCachedCatalog(value: CachedThemeCatalog): Promise<void> {
  try {
    await localDb.resources.put({ key: CATALOG_CACHE_KEY, value, at: Date.now() })
  } catch {
    /* 忽略 */
  }
}

export const useAppearanceStore = defineStore('appearance', () => {
  const ledger = useLedgerStore()
  const cached = readAppearanceCache()

  const theme = ref<ThemeId>(cached?.theme ?? DEFAULT_THEME)
  const font = ref<FontPreset>(cached?.font ?? DEFAULT_FONT)
  const backgroundImage = ref<string | null>(null)
  const cachedSnapshot = ref<ThemeDefinition | null>(cached?.snapshot ?? null)

  const catalog = ref<ThemeDefinition[]>([...BUILTIN_THEMES])
  const catalogVersion = ref<string>('builtin')
  const loadingCatalog = ref(false)
  const previewThemeId = ref<ThemeId | null>(null)

  const seenThemeIds = ref<string[]>(readStringList(SEEN_THEMES_KEY))
  const dismissedCampaigns = ref<string[]>(readStringList(DISMISSED_CAMPAIGNS_KEY))

  const saving = ref(false)
  const uploadingBackground = ref(false)

  const activeMember = computed(() => {
    if (ledger.deviceMemberId) {
      const found = ledger.memberById.get(ledger.deviceMemberId)
      if (found) return found
    }
    return ledger.activeMembers[0] ?? null
  })

  const effectiveThemeId = computed<ThemeId>(() => previewThemeId.value ?? theme.value)

  const activeTheme = computed<ThemeDefinition>(() =>
    resolveThemeDefinition(effectiveThemeId.value, catalog.value, cachedSnapshot.value),
  )

  const previewTheme = computed<ThemeDefinition | null>(() => {
    if (!previewThemeId.value) return null
    return catalog.value.find((item) => item.id === previewThemeId.value) ?? null
  })

  const visibleCatalog = computed<ThemeDefinition[]>(() => {
    const today = toDateKey(new Date())
    return catalog.value.filter((item) => {
      if (item.archived) return item.id === theme.value
      return isThemeInSchedule(item, today) || item.id === theme.value
    })
  })

  const unseenThemeIds = computed<string[]>(() => {
    const today = toDateKey(new Date())
    const seen = new Set(seenThemeIds.value)
    return catalog.value
      .filter(
        (item) =>
          item.source === 'remote' &&
          !BUILTIN_ID_SET.has(item.id) &&
          !item.archived &&
          isThemeInSchedule(item, today) &&
          item.id !== theme.value &&
          !seen.has(item.id),
      )
      .map((item) => item.id)
  })

  const hasUnseenThemes = computed(() => unseenThemeIds.value.length > 0)

  const activeCampaignTheme = computed<ThemeDefinition | null>(() => {
    const today = toDateKey(new Date())
    const dismissed = new Set(dismissedCampaigns.value)
    return (
      catalog.value.find(
        (item) =>
          !item.archived &&
          item.schedule?.featured === true &&
          isThemeInSchedule(item, today) &&
          item.id !== theme.value &&
          !dismissed.has(campaignKey(item)),
      ) ?? null
    )
  })

  const memoryBackgrounds = new Map<string, CachedBackground>()
  let bgSyncToken = 0
  let catalogSyncPromise: Promise<void> | null = null
  let catalogBootstrapped = false

  function persistCacheFor(memberId: string | null, nextTheme: ThemeId, nextFont: FontPreset): void {
    const resolved = resolveThemeDefinition(nextTheme, catalog.value, cachedSnapshot.value)
    if (resolved.id === nextTheme) {
      cachedSnapshot.value = resolved
    }
    writeAppearanceCache({
      memberId,
      theme: nextTheme,
      font: nextFont,
      snapshot: resolved.id === nextTheme ? resolved : null,
    })
  }

  function applyNow(): void {
    const resolved = activeTheme.value
    applyAppearanceToDocument({
      theme: effectiveThemeId.value,
      font: font.value,
      // 试用新主题时临时隐藏自定义照片，方便完整感受台面背景，取消试用即刻还原
      backgroundImage: previewThemeId.value ? null : backgroundImage.value,
      themeDefinition: resolved,
      catalog: catalog.value,
    })
  }

  async function syncCatalog(options?: { force?: boolean }): Promise<void> {
    if (catalogSyncPromise && !options?.force) return catalogSyncPromise

    const run = async () => {
      const local = await readCachedCatalog()
      if (local) {
        catalog.value = local.value.themes
        catalogVersion.value = local.value.catalogVersion
        applyNow()
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) return
      if (!options?.force && local && Date.now() - local.at < CATALOG_TTL_MS) return
      if (typeof queries.themeCatalog !== 'function') return

      loadingCatalog.value = true
      try {
        const remote = await queries.themeCatalog(Boolean(options?.force))
        const validRemote: ThemeDefinition[] = []
        for (const item of remote.themes ?? []) {
          const checked = validateThemeDefinition(item)
          if (checked.ok && checked.value.source === 'remote') {
            validRemote.push(checked.value)
          }
        }
        const merged = mergeThemeCatalog(validRemote)
        catalog.value = merged
        catalogVersion.value = remote.catalogVersion || 'remote'
        await writeCachedCatalog({
          catalogVersion: catalogVersion.value,
          themes: merged,
          fetchedAt: remote.fetchedAt || new Date().toISOString(),
        })
        if (activeMember.value) {
          persistCacheFor(activeMember.value.id, theme.value, font.value)
        }
        applyNow()
      } catch {
        /* 远程主题目录拉取失败时静默保留本地缓存或内置主题 */
      } finally {
        loadingCatalog.value = false
      }
    }

    const promise = run().finally(() => {
      if (catalogSyncPromise === promise) catalogSyncPromise = null
    })
    catalogSyncPromise = promise
    return promise
  }

  async function syncFromActiveMember(): Promise<void> {
    const member = activeMember.value
    if (!member) return

    const nextTheme = normalizeTheme(member.theme)
    const nextFont = normalizeFont(member.font)
    theme.value = nextTheme
    font.value = nextFont
    persistCacheFor(member.id, nextTheme, nextFont)

    if (!catalogBootstrapped) {
      catalogBootstrapped = true
      void syncCatalog()
    }

    const token = ++bgSyncToken

    if (!member.hasBackgroundImage) {
      memoryBackgrounds.delete(member.id)
      backgroundImage.value = null
      applyNow()
      void removeCachedBackground(member.id)
      return
    }

    const expectedVersion = member.backgroundImageVersion ?? null
    const inMem = memoryBackgrounds.get(member.id)
    if (inMem) {
      backgroundImage.value = inMem.dataUrl
      applyNow()
      if (inMem.version === expectedVersion) return
    }

    const localBg = inMem ?? (await readCachedBackground(member.id))
    if (token !== bgSyncToken) return

    if (localBg) {
      memoryBackgrounds.set(member.id, localBg)
      backgroundImage.value = localBg.dataUrl
      applyNow()
      if (localBg.version === expectedVersion) return
    } else {
      backgroundImage.value = null
      applyNow()
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) return

    try {
      const remote = await queries.memberBackground(member.id)
      if (token !== bgSyncToken) return
      if (remote.backgroundImage) {
        const entry: CachedBackground = {
          dataUrl: remote.backgroundImage,
          version: remote.version ?? expectedVersion,
        }
        memoryBackgrounds.set(member.id, entry)
        backgroundImage.value = entry.dataUrl
        applyNow()
        await writeCachedBackground(member.id, entry)
      } else {
        memoryBackgrounds.delete(member.id)
        backgroundImage.value = null
        applyNow()
        await removeCachedBackground(member.id)
      }
    } catch {
      /* 网络异常时保留本地已缓存背景图或纯主题背景 */
    }
  }

  watch(
    () => {
      const m = activeMember.value
      return m ? [m.id, m.theme, m.font, m.hasBackgroundImage, m.backgroundImageVersion] : null
    },
    () => {
      void syncFromActiveMember()
    },
    { immediate: true },
  )

  async function setTheme(nextTheme: ThemeId): Promise<void> {
    const member = activeMember.value
    if (!member) return
    const previous = theme.value
    const wasPreviewing = previewThemeId.value !== null
    previewThemeId.value = null
    if (previous === nextTheme) {
      if (wasPreviewing) applyNow()
      return
    }

    theme.value = nextTheme
    persistCacheFor(member.id, nextTheme, font.value)
    applyNow()
    saving.value = true
    try {
      await queries.updateMember(member.id, { theme: nextTheme })
      await ledger.refresh()
    } catch (error) {
      theme.value = previous
      persistCacheFor(member.id, previous, font.value)
      applyNow()
      throw error
    } finally {
      saving.value = false
    }
  }

  async function setFont(nextFont: FontPreset): Promise<void> {
    const member = activeMember.value
    if (!member) return
    const previous = font.value
    if (previous === nextFont) return

    font.value = nextFont
    persistCacheFor(member.id, theme.value, nextFont)
    applyNow()
    saving.value = true
    try {
      await queries.updateMember(member.id, { font: nextFont })
      await ledger.refresh()
    } catch (error) {
      font.value = previous
      persistCacheFor(member.id, theme.value, previous)
      applyNow()
      throw error
    } finally {
      saving.value = false
    }
  }

  async function setBackgroundImage(dataUrl: string): Promise<void> {
    const member = activeMember.value
    if (!member) return
    const previous = backgroundImage.value
    const token = ++bgSyncToken

    backgroundImage.value = dataUrl
    applyNow()
    uploadingBackground.value = true
    try {
      const { version } = await queries.uploadMemberBackground(member.id, dataUrl)
      if (token === bgSyncToken) {
        const entry = { dataUrl, version }
        memoryBackgrounds.set(member.id, entry)
        void writeCachedBackground(member.id, entry)
      }
      await ledger.refresh()
    } catch (error) {
      if (token === bgSyncToken) {
        backgroundImage.value = previous
        applyNow()
      }
      throw error
    } finally {
      uploadingBackground.value = false
    }
  }

  async function clearBackgroundImage(): Promise<void> {
    const member = activeMember.value
    if (!member) return
    const previous = backgroundImage.value
    const token = ++bgSyncToken

    backgroundImage.value = null
    applyNow()
    uploadingBackground.value = true
    try {
      await queries.deleteMemberBackground(member.id)
      if (token === bgSyncToken) {
        memoryBackgrounds.delete(member.id)
        void removeCachedBackground(member.id)
      }
      await ledger.refresh()
    } catch (error) {
      if (token === bgSyncToken) {
        backgroundImage.value = previous
        applyNow()
      }
      throw error
    } finally {
      uploadingBackground.value = false
    }
  }

  function startPreview(id: ThemeId): void {
    if (!catalog.value.some((item) => item.id === id)) return
    previewThemeId.value = id
    applyNow()
  }

  function cancelPreview(): void {
    if (previewThemeId.value === null) return
    previewThemeId.value = null
    applyNow()
  }

  async function applyPreview(): Promise<void> {
    const target = previewThemeId.value
    if (!target) return
    await setTheme(target)
  }

  function markCatalogSeen(): void {
    if (unseenThemeIds.value.length === 0) return
    seenThemeIds.value = [...new Set([...seenThemeIds.value, ...unseenThemeIds.value])]
    writeStringList(SEEN_THEMES_KEY, seenThemeIds.value)
  }

  function dismissCampaign(target: Pick<ThemeDefinition, 'id' | 'version'>): void {
    const key = campaignKey(target)
    if (!dismissedCampaigns.value.includes(key)) {
      dismissedCampaigns.value = [...dismissedCampaigns.value, key]
      writeStringList(DISMISSED_CAMPAIGNS_KEY, dismissedCampaigns.value)
    }
    if (previewThemeId.value === target.id) {
      cancelPreview()
    }
  }

  function reset(): void {
    bgSyncToken += 1
    catalogBootstrapped = false
    memoryBackgrounds.clear()
    previewThemeId.value = null
    cachedSnapshot.value = null
    theme.value = DEFAULT_THEME
    font.value = DEFAULT_FONT
    backgroundImage.value = null
    saving.value = false
    uploadingBackground.value = false
    clearAppearanceCache()
    applyNow()
  }

  return {
    activeMember,
    theme,
    font,
    backgroundImage,
    catalog,
    visibleCatalog,
    catalogVersion,
    loadingCatalog,
    activeTheme,
    previewThemeId,
    previewTheme,
    unseenThemeIds,
    hasUnseenThemes,
    activeCampaignTheme,
    saving,
    uploadingBackground,
    syncCatalog,
    setTheme,
    setFont,
    setBackgroundImage,
    clearBackgroundImage,
    startPreview,
    cancelPreview,
    applyPreview,
    markCatalogSeen,
    dismissCampaign,
    reset,
  }
})
