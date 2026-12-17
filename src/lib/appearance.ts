/** 个性化字体与声明式台面主题渲染、DOM 变量注入与本机零闪烁缓存。 */
import {
  FONT_PRESETS,
  FONT_PRESET_LABELS,
  type FontPreset,
  type ThemeId,
} from '@shared/domain'
import {
  BUILTIN_THEMES,
  DEFAULT_THEME_ID,
  getBuiltinTheme,
  isSafeThemeAssetUrl,
  isSafeThemeGradient,
  isValidThemeId,
  validateThemeDefinition,
  type ParticleEffectConfig,
  type ThemeDefinition,
} from '@shared/themes'

export const DEFAULT_THEME: ThemeId = DEFAULT_THEME_ID
export const DEFAULT_FONT: FontPreset = 'pixel'
export const APPEARANCE_CACHE_KEY = 'shibei.appearance-cache'

export interface FontOption {
  id: FontPreset
  name: string
  description: string
  previewSans: string
  previewMono: string
}

/** 兼容旧视图字段的扁平主题视图项（内置目录派生）。 */
export interface ThemeOption {
  id: ThemeId
  name: string
  badge: string
  group: ThemeDefinition['group']
  counter: string
  darkBackdrop: boolean
  effect: ParticleEffectConfig | null
  definition: ThemeDefinition
}

export const FONT_OPTIONS: readonly FontOption[] = [
  {
    id: 'pixel',
    name: FONT_PRESET_LABELS.pixel,
    description: '复古热敏小票点阵风格',
    previewSans: "'Shibei Dot', -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif",
    previewMono: "'Shibei Dot', 'IBM Plex Mono', ui-monospace, monospace",
  },
  {
    id: 'sans',
    name: FONT_PRESET_LABELS.sans,
    description: '清晰现代无衬线字体',
    previewSans: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'HarmonyOS Sans SC', 'MiSans', 'Noto Sans SC', 'Microsoft YaHei', sans-serif",
    previewMono: "'IBM Plex Mono', ui-monospace, monospace",
  },
  {
    id: 'serif',
    name: FONT_PRESET_LABELS.serif,
    description: '温润典雅书卷宋体',
    previewSans: "'Songti SC', 'Noto Serif CJK SC', 'Source Han Serif SC', 'STSong', 'SimSun', Georgia, serif",
    previewMono: "'IBM Plex Mono', ui-monospace, monospace",
  },
  {
    id: 'kaiti',
    name: FONT_PRESET_LABELS.kaiti,
    description: '柔和手账楷书笔意',
    previewSans: "'Kaiti SC', 'STKaiti', 'KaiTi', 'LXGW WenKai', 'FangSong', serif",
    previewMono: "'IBM Plex Mono', ui-monospace, monospace",
  },
  {
    id: 'mono',
    name: FONT_PRESET_LABELS.mono,
    description: '全文等宽工整账单感',
    previewSans: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, 'PingFang SC', 'Microsoft YaHei', monospace",
    previewMono: "'IBM Plex Mono', ui-monospace, monospace",
  },
]

export function toThemeOption(definition: ThemeDefinition): ThemeOption {
  return {
    id: definition.id,
    name: definition.name,
    badge: definition.badge,
    group: definition.group,
    counter: definition.palette.counter,
    darkBackdrop: definition.palette.darkBackdrop,
    effect: definition.effect ?? null,
    definition,
  }
}

export const THEME_OPTIONS: readonly ThemeOption[] = BUILTIN_THEMES.map(toThemeOption)
export const BASE_THEME_OPTIONS = THEME_OPTIONS.filter((t) => t.group === 'base')
export const SEASONAL_THEME_OPTIONS = THEME_OPTIONS.filter((t) => t.group === 'seasonal')

const FONT_SET = new Set<string>(FONT_PRESETS)
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/

export function isValidTheme(value: unknown): value is ThemeId {
  return isValidThemeId(value)
}

export function isValidFont(value: unknown): value is FontPreset {
  return typeof value === 'string' && FONT_SET.has(value)
}

export function normalizeTheme(value: unknown): ThemeId {
  return isValidTheme(value) ? value : DEFAULT_THEME
}

export function normalizeFont(value: unknown): FontPreset {
  return isValidFont(value) ? value : DEFAULT_FONT
}

export function resolveThemeDefinition(
  id: ThemeId,
  catalog?: readonly ThemeDefinition[],
  snapshot?: ThemeDefinition | null,
): ThemeDefinition {
  const fromCatalog = catalog?.find((item) => item.id === id)
  if (fromCatalog) return fromCatalog
  const fromBuiltin = getBuiltinTheme(id)
  if (fromBuiltin) return fromBuiltin
  if (snapshot && snapshot.id === id) return snapshot
  return BUILTIN_THEMES[0]!
}

export function getThemeOption(id: ThemeId, catalog?: readonly ThemeDefinition[]): ThemeOption {
  return toThemeOption(resolveThemeDefinition(id, catalog))
}

export function getFontOption(id: FontPreset): FontOption {
  return FONT_OPTIONS.find((item) => item.id === id) ?? FONT_OPTIONS[0]!
}

/** 生成设置页主题缩略卡片的预览背景样式（支持纯色、渐变与官方背景图）。 */
export function getThemeSwatchStyle(definition: ThemeDefinition): Record<string, string> {
  const style: Record<string, string> = {
    backgroundColor: definition.palette.counter,
  }
  const media = definition.backdropImage
  if (media && isSafeThemeAssetUrl(media.url)) {
    const mode = media.mode ?? 'cover'
    const scrim = media.scrimOpacity ?? (mode === 'cover' ? 0.22 : 0)
    style.backgroundImage =
      scrim > 0
        ? `linear-gradient(rgb(10 10 10 / ${scrim}), rgb(10 10 10 / ${scrim})), url("${media.url}")`
        : `url("${media.url}")`
    style.backgroundSize = mode === 'tile' ? 'auto, 28px 28px' : 'cover'
    style.backgroundPosition = 'center'
    style.backgroundRepeat = mode === 'tile' ? 'no-repeat, repeat' : 'no-repeat'
    return style
  }
  if (definition.palette.gradient && isSafeThemeGradient(definition.palette.gradient)) {
    style.backgroundImage = definition.palette.gradient
  }
  return style
}

export interface AppearanceState {
  theme: ThemeId
  font: FontPreset
  backgroundImage?: string | null
  themeDefinition?: ThemeDefinition | null
  catalog?: readonly ThemeDefinition[]
}

export interface AppearanceCacheEntry {
  memberId: string | null
  theme: ThemeId
  font: FontPreset
  snapshot?: ThemeDefinition | null
}

function clearThemeMediaProperties(root: HTMLElement): void {
  root.removeAttribute('data-has-theme-bg')
  root.removeAttribute('data-theme-bg-mode')
  root.removeAttribute('data-hide-pattern')
  root.style.removeProperty('--theme-bg-image')
  root.style.removeProperty('--theme-bg-size')
  root.style.removeProperty('--theme-bg-scrim')
}

export function applyAppearanceToDocument(
  appearance: AppearanceState,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): void {
  if (!doc) return
  const root = doc.documentElement
  const requestedId = normalizeTheme(appearance.theme)
  const font = normalizeFont(appearance.font)
  const resolved =
    appearance.themeDefinition && appearance.themeDefinition.id === requestedId
      ? appearance.themeDefinition
      : resolveThemeDefinition(requestedId, appearance.catalog)

  const userBg =
    typeof appearance.backgroundImage === 'string' && SAFE_DATA_IMAGE_RE.test(appearance.backgroundImage)
      ? appearance.backgroundImage
      : null
  const themeBg =
    resolved.backdropImage && isSafeThemeAssetUrl(resolved.backdropImage.url)
      ? resolved.backdropImage
      : null
  const safeGradient =
    resolved.palette.gradient && isSafeThemeGradient(resolved.palette.gradient)
      ? resolved.palette.gradient
      : null

  if (resolved.id === DEFAULT_THEME) root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', resolved.id)

  if (font === DEFAULT_FONT) root.removeAttribute('data-font')
  else root.setAttribute('data-font', font)

  const isPlainDefault =
    resolved.id === DEFAULT_THEME &&
    !safeGradient &&
    !themeBg &&
    resolved.palette.patternOpacity == null

  if (isPlainDefault) {
    root.style.removeProperty('--counter')
    root.style.removeProperty('--counter-ink')
    root.style.removeProperty('--counter-ink-soft')
  } else {
    root.style.setProperty('--counter', resolved.palette.counter)
    root.style.setProperty('--counter-ink', resolved.palette.counterInk)
    root.style.setProperty('--counter-ink-soft', resolved.palette.counterInkSoft)
  }

  if (safeGradient) {
    root.setAttribute('data-has-gradient', 'true')
    root.style.setProperty('--counter-gradient', safeGradient)
  } else {
    root.removeAttribute('data-has-gradient')
    root.style.removeProperty('--counter-gradient')
  }

  if (typeof resolved.palette.patternOpacity === 'number') {
    root.setAttribute('data-pattern-opacity', 'true')
    root.style.setProperty('--counter-pattern-opacity', String(resolved.palette.patternOpacity))
  } else {
    root.removeAttribute('data-pattern-opacity')
    root.style.removeProperty('--counter-pattern-opacity')
  }

  const darkBackdrop = resolved.palette.darkBackdrop || userBg !== null
  if (darkBackdrop) root.setAttribute('data-backdrop-dark', 'true')
  else root.removeAttribute('data-backdrop-dark')

  // 图层优先级：用户自定义背景图 > 远程主题背景图 > 渐变/纯色
  if (userBg) {
    clearThemeMediaProperties(root)
    root.setAttribute('data-has-bg-image', 'true')
    root.style.setProperty('--user-bg-image', `url("${userBg}")`)
  } else if (themeBg) {
    root.removeAttribute('data-has-bg-image')
    root.style.removeProperty('--user-bg-image')
    const mode = themeBg.mode ?? 'cover'
    const scrim = themeBg.scrimOpacity ?? (mode === 'cover' ? 0.22 : 0)
    const hidePattern = themeBg.hidePattern ?? mode === 'cover'
    root.setAttribute('data-has-theme-bg', 'true')
    root.setAttribute('data-theme-bg-mode', mode)
    root.style.setProperty('--theme-bg-image', `url("${themeBg.url}")`)
    root.style.setProperty('--theme-bg-scrim', String(scrim))
    if (mode === 'tile') {
      const tileSize = themeBg.tileSize ?? 96
      root.style.setProperty('--theme-bg-size', `${tileSize}px ${tileSize}px`)
    } else {
      root.style.removeProperty('--theme-bg-size')
    }
    if (hidePattern) root.setAttribute('data-hide-pattern', 'true')
    else root.removeAttribute('data-hide-pattern')
  } else {
    clearThemeMediaProperties(root)
    root.removeAttribute('data-has-bg-image')
    root.style.removeProperty('--user-bg-image')
  }

  const themeColorMeta = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (themeColorMeta) {
    themeColorMeta.setAttribute('content', resolved.palette.counter.toUpperCase())
  }
}

export function readAppearanceCache(): AppearanceCacheEntry | null {
  try {
    const raw = localStorage.getItem(APPEARANCE_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AppearanceCacheEntry>
    let snapshot: ThemeDefinition | null = null
    if (parsed.snapshot) {
      const checked = validateThemeDefinition(parsed.snapshot)
      if (checked.ok) snapshot = checked.value
    }
    return {
      memberId: typeof parsed.memberId === 'string' ? parsed.memberId : null,
      theme: normalizeTheme(parsed.theme),
      font: normalizeFont(parsed.font),
      snapshot,
    }
  } catch {
    return null
  }
}

export function writeAppearanceCache(entry: AppearanceCacheEntry): void {
  try {
    const payload: AppearanceCacheEntry = {
      memberId: entry.memberId,
      theme: normalizeTheme(entry.theme),
      font: normalizeFont(entry.font),
      ...(entry.snapshot ? { snapshot: entry.snapshot } : {}),
    }
    localStorage.setItem(APPEARANCE_CACHE_KEY, JSON.stringify(payload))
  } catch {
    /* 禁用本地存储时跳过缓存 */
  }
}

export function clearAppearanceCache(): void {
  try {
    localStorage.removeItem(APPEARANCE_CACHE_KEY)
  } catch {
    /* 忽略 */
  }
}

export function hydrateCachedAppearance(): void {
  const cached = readAppearanceCache()
  if (!cached) return
  applyAppearanceToDocument({
    theme: cached.theme,
    font: cached.font,
    themeDefinition: cached.snapshot ?? undefined,
  })
}
