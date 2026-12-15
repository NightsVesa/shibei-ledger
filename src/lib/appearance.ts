/** 个性化字体与台面背景目录、DOM 生效与本机零闪烁缓存。 */
import {
  FONT_PRESETS,
  FONT_PRESET_LABELS,
  THEME_PRESETS,
  THEME_PRESET_LABELS,
  type FontPreset,
  type ThemePreset,
} from '@shared/domain'

export const DEFAULT_THEME: ThemePreset = 'classic'
export const DEFAULT_FONT: FontPreset = 'pixel'
export const APPEARANCE_CACHE_KEY = 'shibei.appearance-cache'

export type BackdropEffect = 'snow' | 'spring' | 'sakura' | 'moonlight' | null

export interface FontOption {
  id: FontPreset
  name: string
  description: string
  previewSans: string
  previewMono: string
}

export interface ThemeOption {
  id: ThemePreset
  name: string
  badge: string
  group: 'base' | 'seasonal'
  counter: string
  darkBackdrop: boolean
  effect: BackdropEffect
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

export const THEME_OPTIONS: readonly ThemeOption[] = [
  {
    id: 'classic',
    name: THEME_PRESET_LABELS.classic,
    badge: '默认',
    group: 'base',
    counter: '#e8e8e8',
    darkBackdrop: false,
    effect: null,
  },
  {
    id: 'charcoal',
    name: THEME_PRESET_LABELS.charcoal,
    badge: '深台面',
    group: 'base',
    counter: '#242426',
    darkBackdrop: true,
    effect: null,
  },
  {
    id: 'linen',
    name: THEME_PRESET_LABELS.linen,
    badge: '暖调',
    group: 'base',
    counter: '#ddd2c3',
    darkBackdrop: false,
    effect: null,
  },
  {
    id: 'sage',
    name: THEME_PRESET_LABELS.sage,
    badge: '清雅',
    group: 'base',
    counter: '#cfd9ce',
    darkBackdrop: false,
    effect: null,
  },
  {
    id: 'slate',
    name: THEME_PRESET_LABELS.slate,
    badge: '清爽',
    group: 'base',
    counter: '#cdd8e3',
    darkBackdrop: false,
    effect: null,
  },
  {
    id: 'blush',
    name: THEME_PRESET_LABELS.blush,
    badge: '温柔',
    group: 'base',
    counter: '#e4d3d8',
    darkBackdrop: false,
    effect: null,
  },
  {
    id: 'snow',
    name: THEME_PRESET_LABELS.snow,
    badge: '飘雪',
    group: 'seasonal',
    counter: '#c6d4e2',
    darkBackdrop: false,
    effect: 'snow',
  },
  {
    id: 'spring',
    name: THEME_PRESET_LABELS.spring,
    badge: '红韵',
    group: 'seasonal',
    counter: '#8f2521',
    darkBackdrop: true,
    effect: 'spring',
  },
  {
    id: 'sakura',
    name: THEME_PRESET_LABELS.sakura,
    badge: '落樱',
    group: 'seasonal',
    counter: '#e8d2da',
    darkBackdrop: false,
    effect: 'sakura',
  },
  {
    id: 'starry',
    name: THEME_PRESET_LABELS.starry,
    badge: '星夜',
    group: 'seasonal',
    counter: '#151c2c',
    darkBackdrop: true,
    effect: 'moonlight',
  },
]

export const BASE_THEME_OPTIONS = THEME_OPTIONS.filter((t) => t.group === 'base')
export const SEASONAL_THEME_OPTIONS = THEME_OPTIONS.filter((t) => t.group === 'seasonal')

const THEME_SET = new Set<string>(THEME_PRESETS)
const FONT_SET = new Set<string>(FONT_PRESETS)
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/

export function isValidTheme(value: unknown): value is ThemePreset {
  return typeof value === 'string' && THEME_SET.has(value)
}

export function isValidFont(value: unknown): value is FontPreset {
  return typeof value === 'string' && FONT_SET.has(value)
}

export function normalizeTheme(value: unknown): ThemePreset {
  return isValidTheme(value) ? value : DEFAULT_THEME
}

export function normalizeFont(value: unknown): FontPreset {
  return isValidFont(value) ? value : DEFAULT_FONT
}

export function getThemeOption(id: ThemePreset): ThemeOption {
  return THEME_OPTIONS.find((item) => item.id === id) ?? THEME_OPTIONS[0]!
}

export function getFontOption(id: FontPreset): FontOption {
  return FONT_OPTIONS.find((item) => item.id === id) ?? FONT_OPTIONS[0]!
}

export interface AppearanceState {
  theme: ThemePreset
  font: FontPreset
  backgroundImage?: string | null
}

export interface AppearanceCacheEntry {
  memberId: string | null
  theme: ThemePreset
  font: FontPreset
}

export function applyAppearanceToDocument(
  appearance: AppearanceState,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): void {
  if (!doc) return
  const root = doc.documentElement
  const theme = normalizeTheme(appearance.theme)
  const font = normalizeFont(appearance.font)
  const meta = getThemeOption(theme)
  const bg =
    typeof appearance.backgroundImage === 'string' && SAFE_DATA_IMAGE_RE.test(appearance.backgroundImage)
      ? appearance.backgroundImage
      : null

  if (theme === DEFAULT_THEME) root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', theme)

  if (font === DEFAULT_FONT) root.removeAttribute('data-font')
  else root.setAttribute('data-font', font)

  const darkBackdrop = meta.darkBackdrop || bg !== null
  if (darkBackdrop) root.setAttribute('data-backdrop-dark', 'true')
  else root.removeAttribute('data-backdrop-dark')

  if (bg) {
    root.setAttribute('data-has-bg-image', 'true')
    root.style.setProperty('--user-bg-image', `url("${bg}")`)
  } else {
    root.removeAttribute('data-has-bg-image')
    root.style.removeProperty('--user-bg-image')
  }

  const themeColorMeta = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (themeColorMeta) {
    themeColorMeta.setAttribute('content', meta.counter.toUpperCase())
  }
}

export function readAppearanceCache(): AppearanceCacheEntry | null {
  try {
    const raw = localStorage.getItem(APPEARANCE_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AppearanceCacheEntry>
    return {
      memberId: typeof parsed.memberId === 'string' ? parsed.memberId : null,
      theme: normalizeTheme(parsed.theme),
      font: normalizeFont(parsed.font),
    }
  } catch {
    return null
  }
}

export function writeAppearanceCache(entry: AppearanceCacheEntry): void {
  try {
    localStorage.setItem(APPEARANCE_CACHE_KEY, JSON.stringify(entry))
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
  applyAppearanceToDocument({ theme: cached.theme, font: cached.font })
}
