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

const swatchStyleCache = new WeakMap<ThemeDefinition, Record<string, string>>()

/** 生成设置页主题缩略卡片的预览背景样式（支持纯色、渐变与官方背景图），按对象引用记忆化避免重复分配。 */
export function getThemeSwatchStyle(definition: ThemeDefinition): Record<string, string> {
  const cached = swatchStyleCache.get(definition)
  if (cached) return cached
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
    swatchStyleCache.set(definition, style)
    return style
  }
  if (definition.palette.gradient && isSafeThemeGradient(definition.palette.gradient)) {
    style.backgroundImage = definition.palette.gradient
  }
  swatchStyleCache.set(definition, style)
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

function setAttr(el: HTMLElement, name: string, value: string | null): void {
  if (value === null) {
    if (el.hasAttribute(name)) el.removeAttribute(name)
  } else if (el.getAttribute(name) !== value) {
    el.setAttribute(name, value)
  }
}

function setProp(el: HTMLElement, name: string, value: string | null): void {
  if (value === null) {
    if (el.style.getPropertyValue(name) !== '') el.style.removeProperty(name)
  } else if (el.style.getPropertyValue(name) !== value) {
    el.style.setProperty(name, value)
  }
}

function clearThemeMediaProperties(root: HTMLElement): void {
  setAttr(root, 'data-has-theme-bg', null)
  setAttr(root, 'data-theme-bg-mode', null)
  setAttr(root, 'data-hide-pattern', null)
  setProp(root, '--theme-bg-image', null)
  setProp(root, '--theme-bg-size', null)
  setProp(root, '--theme-bg-scrim', null)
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

  setAttr(root, 'data-theme', resolved.id === DEFAULT_THEME ? null : resolved.id)
  setAttr(root, 'data-font', font === DEFAULT_FONT ? null : font)

  const isPlainDefault =
    resolved.id === DEFAULT_THEME &&
    !safeGradient &&
    !themeBg &&
    resolved.palette.patternOpacity == null

  if (isPlainDefault) {
    setProp(root, '--counter', null)
    setProp(root, '--counter-ink', null)
    setProp(root, '--counter-ink-soft', null)
  } else {
    setProp(root, '--counter', resolved.palette.counter)
    setProp(root, '--counter-ink', resolved.palette.counterInk)
    setProp(root, '--counter-ink-soft', resolved.palette.counterInkSoft)
  }

  if (safeGradient) {
    setAttr(root, 'data-has-gradient', 'true')
    setProp(root, '--counter-gradient', safeGradient)
  } else {
    setAttr(root, 'data-has-gradient', null)
    setProp(root, '--counter-gradient', null)
  }

  if (typeof resolved.palette.patternOpacity === 'number') {
    setAttr(root, 'data-pattern-opacity', 'true')
    setProp(root, '--counter-pattern-opacity', String(resolved.palette.patternOpacity))
  } else {
    setAttr(root, 'data-pattern-opacity', null)
    setProp(root, '--counter-pattern-opacity', null)
  }

  const darkBackdrop = resolved.palette.darkBackdrop || userBg !== null
  setAttr(root, 'data-backdrop-dark', darkBackdrop ? 'true' : null)

  // 图层优先级：用户自定义背景图 > 远程主题背景图 > 渐变/纯色
  if (userBg) {
    clearThemeMediaProperties(root)
    setAttr(root, 'data-has-bg-image', 'true')
    setProp(root, '--user-bg-image', `url("${userBg}")`)
  } else if (themeBg) {
    setAttr(root, 'data-has-bg-image', null)
    setProp(root, '--user-bg-image', null)
    const mode = themeBg.mode ?? 'cover'
    const scrim = themeBg.scrimOpacity ?? (mode === 'cover' ? 0.22 : 0)
    const hidePattern = themeBg.hidePattern ?? mode === 'cover'
    setAttr(root, 'data-has-theme-bg', 'true')
    setAttr(root, 'data-theme-bg-mode', mode)
    setProp(root, '--theme-bg-image', `url("${themeBg.url}")`)
    setProp(root, '--theme-bg-scrim', String(scrim))
    setProp(root, '--theme-bg-size', mode === 'tile' ? `${themeBg.tileSize ?? 96}px ${themeBg.tileSize ?? 96}px` : null)
    setAttr(root, 'data-hide-pattern', hidePattern ? 'true' : null)
  } else {
    clearThemeMediaProperties(root)
    setAttr(root, 'data-has-bg-image', null)
    setProp(root, '--user-bg-image', null)
  }

  const themeColorMeta = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  const nextMetaColor = resolved.palette.counter.toUpperCase()
  if (themeColorMeta && themeColorMeta.getAttribute('content') !== nextMetaColor) {
    themeColorMeta.setAttribute('content', nextMetaColor)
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
