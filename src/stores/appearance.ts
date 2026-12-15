/** 个性化外观状态：按当前设备默认记账人自动应用并多端同步字体、台面主题与背景图。 */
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
  writeAppearanceCache,
} from '@/lib/appearance'
import { localDb } from '@/lib/offline-db'
import { queries } from '@/lib/queries'
import { useLedgerStore } from '@/stores/ledger'
import type { FontPreset, ThemePreset } from '@shared/domain'

interface CachedBackground {
  dataUrl: string
  version: string | null
}

function bgCacheKey(memberId: string): string {
  return `member-bg:${memberId}`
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

export const useAppearanceStore = defineStore('appearance', () => {
  const ledger = useLedgerStore()
  const cached = readAppearanceCache()

  const theme = ref<ThemePreset>(cached?.theme ?? DEFAULT_THEME)
  const font = ref<FontPreset>(cached?.font ?? DEFAULT_FONT)
  const backgroundImage = ref<string | null>(null)
  const saving = ref(false)
  const uploadingBackground = ref(false)

  const activeMember = computed(() => {
    if (ledger.deviceMemberId) {
      const found = ledger.memberById.get(ledger.deviceMemberId)
      if (found) return found
    }
    return ledger.activeMembers[0] ?? null
  })

  const memoryBackgrounds = new Map<string, CachedBackground>()
  let bgSyncToken = 0

  function applyNow(): void {
    applyAppearanceToDocument({
      theme: theme.value,
      font: font.value,
      backgroundImage: backgroundImage.value,
    })
  }

  async function syncFromActiveMember(): Promise<void> {
    const member = activeMember.value
    if (!member) return

    const nextTheme = normalizeTheme(member.theme)
    const nextFont = normalizeFont(member.font)
    theme.value = nextTheme
    font.value = nextFont
    writeAppearanceCache({ memberId: member.id, theme: nextTheme, font: nextFont })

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

  async function setTheme(nextTheme: ThemePreset): Promise<void> {
    const member = activeMember.value
    if (!member) return
    const previous = theme.value
    if (previous === nextTheme) return

    theme.value = nextTheme
    writeAppearanceCache({ memberId: member.id, theme: nextTheme, font: font.value })
    applyNow()
    saving.value = true
    try {
      await queries.updateMember(member.id, { theme: nextTheme })
      await ledger.refresh()
    } catch (error) {
      theme.value = previous
      writeAppearanceCache({ memberId: member.id, theme: previous, font: font.value })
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
    writeAppearanceCache({ memberId: member.id, theme: theme.value, font: nextFont })
    applyNow()
    saving.value = true
    try {
      await queries.updateMember(member.id, { font: nextFont })
      await ledger.refresh()
    } catch (error) {
      font.value = previous
      writeAppearanceCache({ memberId: member.id, theme: theme.value, font: previous })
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
        await writeCachedBackground(member.id, entry)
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
        await removeCachedBackground(member.id)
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

  function reset(): void {
    bgSyncToken += 1
    memoryBackgrounds.clear()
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
    saving,
    uploadingBackground,
    setTheme,
    setFont,
    setBackgroundImage,
    clearBackgroundImage,
    reset,
  }
})
