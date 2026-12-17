/**
 * 声明式主题包协议、内置台面主题目录与零依赖校验守卫。
 * 前后端与发布校验脚本共用此模块：严守不覆写小票纸面（--paper）与黑墨（--ink），
 * 并强制台面与顶栏文字满足 WCAG AA（>= 4.5:1）对比度。
 */
import { THEME_PRESET_LABELS, type ThemeId } from './domain.ts'

export const DEFAULT_THEME_ID: ThemeId = 'classic'
export const THEME_ID_REGEX = /^[a-z0-9][a-z0-9-]{0,47}$/
export const MIN_COUNTER_CONTRAST = 4.5
export const MAX_PARTICLE_COUNT = 60

export const THEME_GROUPS = ['base', 'seasonal', 'limited'] as const
export type ThemeGroup = (typeof THEME_GROUPS)[number]

export const PARTICLE_MOTIONS = ['fall', 'rise', 'twinkle'] as const
export type ParticleMotion = (typeof PARTICLE_MOTIONS)[number]

export const PARTICLE_SHAPES = ['circle', 'petal', 'square', 'diamond', 'star', 'line'] as const
export type ParticleShape = (typeof PARTICLE_SHAPES)[number]

export const BACKDROP_MODES = ['cover', 'tile'] as const
export type BackdropMode = (typeof BACKDROP_MODES)[number]

export interface ParticleGlowConfig {
  /** 光晕中心水平位置比例（0~1） */
  xRatio: number
  /** 光晕中心垂直位置比例（0~1） */
  yRatio: number
  /** 光晕半径（px） */
  radius: number
  /** 中心色与过渡色 */
  colors: readonly [string, string]
}

export interface ParticleEffectConfig {
  motion: ParticleMotion
  shape: ParticleShape
  /** 粒子总数（1~60），控制移动端性能消耗 */
  count: number
  sizeRange: readonly [number, number]
  speedRange: readonly [number, number]
  sway?: number
  driftX?: readonly [number, number]
  colors: readonly string[]
  glow?: ParticleGlowConfig | null
}

export interface ThemeBackdropMedia {
  /** 仅允许受控 https:// 图片 URL 或同源 /themes/... 路径 */
  url: string
  mode?: BackdropMode
  /** mode='tile' 时的平铺尺寸（px） */
  tileSize?: number
  /** 压暗遮罩透明度（0~0.6），保证浮于台面的顶栏文字可读 */
  scrimOpacity?: number
  /** 是否隐藏默认拾贝暗纹（cover 模式默认 true） */
  hidePattern?: boolean
}

export interface ThemeSchedule {
  /** 生效开始日期（含），YYYY-MM-DD */
  startsAt: string
  /** 生效结束日期（含），YYYY-MM-DD */
  endsAt: string
  /** 窗口期内是否在总览页显示单行可关闭轻提示条 */
  featured?: boolean
  /** 轻提示条展示文案 */
  tagline?: string
}

export interface ThemePalette {
  counter: string
  counterInk: string
  counterInkSoft: string
  darkBackdrop: boolean
  /** 受限安全背景渐变（linear-gradient / radial-gradient） */
  gradient?: string | null
  /** 0~1，微调拾贝暗纹透明度 */
  patternOpacity?: number | null
}

export interface ThemeDefinition {
  id: ThemeId
  version: number
  name: string
  badge: string
  group: ThemeGroup
  palette: ThemePalette
  backdropImage?: ThemeBackdropMedia | null
  effect?: ParticleEffectConfig | null
  publishedAt?: string | null
  schedule?: ThemeSchedule | null
  archived?: boolean
  source?: 'builtin' | 'remote'
}

export interface ThemeCatalogResponse {
  catalogVersion: string
  fetchedAt: string
  source: 'builtin' | 'remote'
  themes: ThemeDefinition[]
}

export interface ThemeRejection {
  index: number
  id?: string
  error: string
}

export interface ValidatedThemeFeed {
  catalogVersion: string
  themes: ThemeDefinition[]
  rejected: ThemeRejection[]
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/
const RGB_COLOR_RE =
  /^rgba?\(\s*(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\s*,\s*|\s+)(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\s*,\s*|\s+)(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\s*(?:,|\/)\s*(?:0(?:\.\d+)?|1(?:\.0+)?|\.\d+))?\s*\)$/
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/
const SAFE_GRADIENT_RE = /^(?:linear|radial)-gradient\(\s*[a-zA-Z0-9#%,.()/\s-]{4,260}\)$/
const RELATIVE_THEME_ASSET_RE = /^\/themes\/[A-Za-z0-9/_.-]+\.(?:webp|png|jpe?g|svg)$/i
const SAFE_ASSET_EXT_RE = /\.(?:webp|png|jpe?g|svg)$/i
const FORBIDDEN_CSS_TOKEN_RE = /url\s*\(|expression\s*\(|;|["'\\{}<>]|[\u0000-\u001f\u007f]/i

export function isValidThemeId(value: unknown): value is string {
  return typeof value === 'string' && THEME_ID_REGEX.test(value)
}

export function isSafeHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value)
}

export function isSafeCssColor(value: unknown): value is string {
  if (typeof value !== 'string') return false
  return HEX_COLOR_RE.test(value) || RGB_COLOR_RE.test(value)
}

export function isSafeThemeGradient(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > 300) return false
  if (FORBIDDEN_CSS_TOKEN_RE.test(trimmed)) return false
  if (!SAFE_GRADIENT_RE.test(trimmed)) return false
  // 括号配平校验，防止提前闭合或注入畸形片段。
  let depth = 0
  for (const ch of trimmed) {
    if (ch === '(') depth += 1
    else if (ch === ')') {
      depth -= 1
      if (depth < 0) return false
    }
  }
  return depth === 0
}

export function isSafeThemeAssetUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > 500) return false
  if (/[\s"'()\\<>\u0000-\u001f\u007f]/.test(trimmed)) return false

  if (trimmed.startsWith('/')) {
    return !trimmed.includes('..') && RELATIVE_THEME_ASSET_RE.test(trimmed)
  }

  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:') return false
    if (parsed.username || parsed.password) return false
    if (!SAFE_ASSET_EXT_RE.test(parsed.pathname)) return false
    return true
  } catch {
    return false
  }
}

export function isValidDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_KEY_RE.test(value)) return false
  const [y, m, d] = value.split('-').map(Number) as [number, number, number]
  if (m < 1 || m > 12) return false
  const maxDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return d >= 1 && d <= maxDay
}

export function hexToLuminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => {
    const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = hexToLuminance(hexA)
  const l2 = hexToLuminance(hexB)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function isFiniteNumberInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function parseRange(
  raw: unknown,
  min: number,
  max: number,
  field: string,
): { ok: true; value: readonly [number, number] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length !== 2) {
    return { ok: false, error: `${field} 必须是长度为 2 的数字区间` }
  }
  const [low, high] = raw
  if (!isFiniteNumberInRange(low, min, max) || !isFiniteNumberInRange(high, min, max) || low > high) {
    return { ok: false, error: `${field} 超出合法区间 [${min}, ${max}]` }
  }
  return { ok: true, value: [low, high] }
}

function validateParticleEffect(
  raw: unknown,
): { ok: true; value: ParticleEffectConfig } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'effect 必须是对象' }
  }
  const obj = raw as Record<string, unknown>

  if (typeof obj.motion !== 'string' || !(PARTICLE_MOTIONS as readonly string[]).includes(obj.motion)) {
    return { ok: false, error: 'effect.motion 不合法' }
  }
  if (typeof obj.shape !== 'string' || !(PARTICLE_SHAPES as readonly string[]).includes(obj.shape)) {
    return { ok: false, error: 'effect.shape 不合法' }
  }
  if (
    typeof obj.count !== 'number' ||
    !Number.isInteger(obj.count) ||
    obj.count < 1 ||
    obj.count > MAX_PARTICLE_COUNT
  ) {
    return { ok: false, error: `effect.count 必须是 1~${MAX_PARTICLE_COUNT} 的整数` }
  }

  const sizeRange = parseRange(obj.sizeRange, 0.5, 14, 'effect.sizeRange')
  if (!sizeRange.ok) return sizeRange
  const speedRange = parseRange(obj.speedRange, 0, 3, 'effect.speedRange')
  if (!speedRange.ok) return speedRange

  let sway: number | undefined
  if (obj.sway !== undefined) {
    if (!isFiniteNumberInRange(obj.sway, 0, 1.5)) {
      return { ok: false, error: 'effect.sway 必须在 0~1.5 之间' }
    }
    sway = obj.sway
  }

  let driftX: readonly [number, number] | undefined
  if (obj.driftX !== undefined) {
    const parsedDrift = parseRange(obj.driftX, -2, 2, 'effect.driftX')
    if (!parsedDrift.ok) return parsedDrift
    driftX = parsedDrift.value
  }

  if (!Array.isArray(obj.colors) || obj.colors.length < 1 || obj.colors.length > 6) {
    return { ok: false, error: 'effect.colors 必须包含 1~6 个颜色' }
  }
  const colors: string[] = []
  for (const color of obj.colors) {
    if (!isSafeCssColor(color)) return { ok: false, error: 'effect.colors 包含非法颜色值' }
    colors.push(color.trim())
  }

  let glow: ParticleGlowConfig | null | undefined
  if (obj.glow !== undefined && obj.glow !== null) {
    if (typeof obj.glow !== 'object' || Array.isArray(obj.glow)) {
      return { ok: false, error: 'effect.glow 必须是对象' }
    }
    const g = obj.glow as Record<string, unknown>
    if (
      !isFiniteNumberInRange(g.xRatio, 0, 1) ||
      !isFiniteNumberInRange(g.yRatio, 0, 1) ||
      !isFiniteNumberInRange(g.radius, 40, 260)
    ) {
      return { ok: false, error: 'effect.glow 坐标或半径超出范围' }
    }
    if (
      !Array.isArray(g.colors) ||
      g.colors.length !== 2 ||
      !isSafeCssColor(g.colors[0]) ||
      !isSafeCssColor(g.colors[1])
    ) {
      return { ok: false, error: 'effect.glow.colors 必须是 2 个合法颜色' }
    }
    glow = {
      xRatio: g.xRatio,
      yRatio: g.yRatio,
      radius: g.radius,
      colors: [g.colors[0].trim(), g.colors[1].trim()],
    }
  } else if (obj.glow === null) {
    glow = null
  }

  return {
    ok: true,
    value: {
      motion: obj.motion as ParticleMotion,
      shape: obj.shape as ParticleShape,
      count: obj.count,
      sizeRange: sizeRange.value,
      speedRange: speedRange.value,
      ...(sway !== undefined ? { sway } : {}),
      ...(driftX !== undefined ? { driftX } : {}),
      colors,
      ...(glow !== undefined ? { glow } : {}),
    },
  }
}

function validateBackdropMedia(
  raw: unknown,
): { ok: true; value: ThemeBackdropMedia } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'backdropImage 必须是对象' }
  }
  const obj = raw as Record<string, unknown>
  if (!isSafeThemeAssetUrl(obj.url)) {
    return { ok: false, error: 'backdropImage.url 必须是合法的 https 图片地址或 /themes/ 相对路径' }
  }

  let mode: BackdropMode = 'cover'
  if (obj.mode !== undefined) {
    if (typeof obj.mode !== 'string' || !(BACKDROP_MODES as readonly string[]).includes(obj.mode)) {
      return { ok: false, error: 'backdropImage.mode 仅支持 cover 或 tile' }
    }
    mode = obj.mode as BackdropMode
  }

  let tileSize: number | undefined
  if (obj.tileSize !== undefined) {
    if (!isFiniteNumberInRange(obj.tileSize, 24, 320)) {
      return { ok: false, error: 'backdropImage.tileSize 必须在 24~320 之间' }
    }
    tileSize = obj.tileSize
  }

  let scrimOpacity: number | undefined
  if (obj.scrimOpacity !== undefined) {
    if (!isFiniteNumberInRange(obj.scrimOpacity, 0, 0.6)) {
      return { ok: false, error: 'backdropImage.scrimOpacity 必须在 0~0.6 之间' }
    }
    scrimOpacity = obj.scrimOpacity
  }

  let hidePattern: boolean | undefined
  if (obj.hidePattern !== undefined) {
    if (typeof obj.hidePattern !== 'boolean') {
      return { ok: false, error: 'backdropImage.hidePattern 必须是布尔值' }
    }
    hidePattern = obj.hidePattern
  }

  return {
    ok: true,
    value: {
      url: obj.url.trim(),
      mode,
      ...(tileSize !== undefined ? { tileSize } : {}),
      ...(scrimOpacity !== undefined ? { scrimOpacity } : {}),
      ...(hidePattern !== undefined ? { hidePattern } : {}),
    },
  }
}

function validateSchedule(
  raw: unknown,
): { ok: true; value: ThemeSchedule } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'schedule 必须是对象' }
  }
  const obj = raw as Record<string, unknown>
  if (!isValidDateKey(obj.startsAt) || !isValidDateKey(obj.endsAt)) {
    return { ok: false, error: 'schedule.startsAt / endsAt 必须是合法的 YYYY-MM-DD' }
  }
  if (obj.startsAt > obj.endsAt) {
    return { ok: false, error: 'schedule.endsAt 不能早于 startsAt' }
  }
  if (obj.featured !== undefined && typeof obj.featured !== 'boolean') {
    return { ok: false, error: 'schedule.featured 必须是布尔值' }
  }
  let tagline: string | undefined
  if (obj.tagline !== undefined) {
    if (typeof obj.tagline !== 'string' || obj.tagline.trim().length === 0 || obj.tagline.trim().length > 36) {
      return { ok: false, error: 'schedule.tagline 长度必须在 1~36 字之间' }
    }
    tagline = obj.tagline.trim()
  }
  return {
    ok: true,
    value: {
      startsAt: obj.startsAt,
      endsAt: obj.endsAt,
      ...(obj.featured !== undefined ? { featured: obj.featured } : {}),
      ...(tagline !== undefined ? { tagline } : {}),
    },
  }
}

export function validateThemeDefinition(
  raw: unknown,
  options?: { source?: 'builtin' | 'remote' },
): { ok: true; value: ThemeDefinition } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '主题项必须是对象' }
  }
  const obj = raw as Record<string, unknown>

  if (!isValidThemeId(obj.id)) {
    return { ok: false, error: 'id 必须符合小写字母、数字与连字符格式（1~48位）' }
  }
  const version = obj.version === undefined ? 1 : obj.version
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version > 9999) {
    return { ok: false, error: 'version 必须是正整数' }
  }

  if (typeof obj.name !== 'string' || obj.name.trim().length === 0 || obj.name.trim().length > 16) {
    return { ok: false, error: 'name 长度必须在 1~16 字之间' }
  }
  if (typeof obj.badge !== 'string' || obj.badge.trim().length === 0 || obj.badge.trim().length > 8) {
    return { ok: false, error: 'badge 长度必须在 1~8 字之间' }
  }
  if (typeof obj.group !== 'string' || !(THEME_GROUPS as readonly string[]).includes(obj.group)) {
    return { ok: false, error: 'group 仅支持 base、seasonal 或 limited' }
  }

  if (!obj.palette || typeof obj.palette !== 'object' || Array.isArray(obj.palette)) {
    return { ok: false, error: 'palette 必须是对象' }
  }
  const pal = obj.palette as Record<string, unknown>
  if (!isSafeHexColor(pal.counter) || !isSafeHexColor(pal.counterInk)) {
    return { ok: false, error: 'palette.counter 与 counterInk 必须是 #RRGGBB 色值' }
  }
  if (!isSafeCssColor(pal.counterInkSoft)) {
    return { ok: false, error: 'palette.counterInkSoft 必须是合法色值' }
  }
  if (typeof pal.darkBackdrop !== 'boolean') {
    return { ok: false, error: 'palette.darkBackdrop 必须是布尔值' }
  }
  const ratio = contrastRatio(pal.counter, pal.counterInk)
  if (ratio < MIN_COUNTER_CONTRAST) {
    return {
      ok: false,
      error: `台面与顶栏文字对比度不足 WCAG AA（当前 ${ratio.toFixed(2)}，须 >= ${MIN_COUNTER_CONTRAST}）`,
    }
  }

  let gradient: string | null | undefined
  if (pal.gradient !== undefined && pal.gradient !== null) {
    if (!isSafeThemeGradient(pal.gradient)) {
      return { ok: false, error: 'palette.gradient 包含不安全或不支持的语法' }
    }
    gradient = pal.gradient.trim()
  } else if (pal.gradient === null) {
    gradient = null
  }

  let patternOpacity: number | null | undefined
  if (pal.patternOpacity !== undefined && pal.patternOpacity !== null) {
    if (!isFiniteNumberInRange(pal.patternOpacity, 0, 1)) {
      return { ok: false, error: 'palette.patternOpacity 必须在 0~1 之间' }
    }
    patternOpacity = pal.patternOpacity
  } else if (pal.patternOpacity === null) {
    patternOpacity = null
  }

  let backdropImage: ThemeBackdropMedia | null | undefined
  if (obj.backdropImage !== undefined && obj.backdropImage !== null) {
    const media = validateBackdropMedia(obj.backdropImage)
    if (!media.ok) return media
    backdropImage = media.value
  } else if (obj.backdropImage === null) {
    backdropImage = null
  }

  let effect: ParticleEffectConfig | null | undefined
  if (obj.effect !== undefined && obj.effect !== null) {
    const parsedEffect = validateParticleEffect(obj.effect)
    if (!parsedEffect.ok) return parsedEffect
    effect = parsedEffect.value
  } else if (obj.effect === null) {
    effect = null
  }

  let publishedAt: string | null | undefined
  if (obj.publishedAt !== undefined && obj.publishedAt !== null) {
    if (!isValidDateKey(obj.publishedAt)) {
      return { ok: false, error: 'publishedAt 必须是合法的 YYYY-MM-DD' }
    }
    publishedAt = obj.publishedAt
  } else if (obj.publishedAt === null) {
    publishedAt = null
  }

  let schedule: ThemeSchedule | null | undefined
  if (obj.schedule !== undefined && obj.schedule !== null) {
    const parsedSchedule = validateSchedule(obj.schedule)
    if (!parsedSchedule.ok) return parsedSchedule
    schedule = parsedSchedule.value
  } else if (obj.schedule === null) {
    schedule = null
  }

  let archived: boolean | undefined
  if (obj.archived !== undefined) {
    if (typeof obj.archived !== 'boolean') {
      return { ok: false, error: 'archived 必须是布尔值' }
    }
    archived = obj.archived
  }

  const source =
    options?.source ?? (obj.source === 'builtin' || obj.source === 'remote' ? obj.source : undefined)

  return {
    ok: true,
    value: {
      id: obj.id,
      version,
      name: obj.name.trim(),
      badge: obj.badge.trim(),
      group: obj.group as ThemeGroup,
      palette: {
        counter: pal.counter.toLowerCase(),
        counterInk: pal.counterInk.toLowerCase(),
        counterInkSoft: pal.counterInkSoft.trim(),
        darkBackdrop: pal.darkBackdrop,
        ...(gradient !== undefined ? { gradient } : {}),
        ...(patternOpacity !== undefined ? { patternOpacity } : {}),
      },
      ...(backdropImage !== undefined ? { backdropImage } : {}),
      ...(effect !== undefined ? { effect } : {}),
      ...(publishedAt !== undefined ? { publishedAt } : {}),
      ...(schedule !== undefined ? { schedule } : {}),
      ...(archived !== undefined ? { archived } : {}),
      ...(source !== undefined ? { source } : {}),
    },
  }
}

export function validateThemeFeed(raw: unknown): ValidatedThemeFeed {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      catalogVersion: 'builtin',
      themes: [],
      rejected: [{ index: -1, error: '主题清单根节点必须是对象' }],
    }
  }
  const obj = raw as Record<string, unknown>
  const catalogVersion =
    typeof obj.catalogVersion === 'string' && obj.catalogVersion.trim().length > 0 && obj.catalogVersion.trim().length <= 64
      ? obj.catalogVersion.trim()
      : 'remote'

  if (!Array.isArray(obj.themes)) {
    return {
      catalogVersion,
      themes: [],
      rejected: [{ index: -1, error: 'themes 字段必须是数组' }],
    }
  }

  const themes: ThemeDefinition[] = []
  const rejected: ThemeRejection[] = []
  for (let index = 0; index < obj.themes.length; index += 1) {
    const item = obj.themes[index]
    const result = validateThemeDefinition(item, { source: 'remote' })
    if (result.ok) {
      themes.push(result.value)
    } else {
      const id =
        item && typeof item === 'object' && typeof (item as Record<string, unknown>).id === 'string'
          ? ((item as Record<string, unknown>).id as string)
          : undefined
      rejected.push({ index, ...(id ? { id } : {}), error: result.error })
    }
  }

  return { catalogVersion, themes, rejected }
}

export function isThemeInSchedule(theme: ThemeDefinition, today: string): boolean {
  if (!theme.schedule) return true
  return today >= theme.schedule.startsAt && today <= theme.schedule.endsAt
}

export const BUILTIN_THEMES: readonly ThemeDefinition[] = [
  {
    id: 'classic',
    version: 1,
    name: THEME_PRESET_LABELS.classic,
    badge: '默认',
    group: 'base',
    palette: {
      counter: '#e8e8e8',
      counterInk: '#0a0a0a',
      counterInkSoft: '#4a4a4a',
      darkBackdrop: false,
    },
    effect: null,
    source: 'builtin',
  },
  {
    id: 'charcoal',
    version: 1,
    name: THEME_PRESET_LABELS.charcoal,
    badge: '深台面',
    group: 'base',
    palette: {
      counter: '#242426',
      counterInk: '#f4f2ec',
      counterInkSoft: '#c4c0b8',
      darkBackdrop: true,
    },
    effect: null,
    source: 'builtin',
  },
  {
    id: 'linen',
    version: 1,
    name: THEME_PRESET_LABELS.linen,
    badge: '暖调',
    group: 'base',
    palette: {
      counter: '#ddd2c3',
      counterInk: '#1c1712',
      counterInkSoft: '#52473b',
      darkBackdrop: false,
    },
    effect: null,
    source: 'builtin',
  },
  {
    id: 'sage',
    version: 1,
    name: THEME_PRESET_LABELS.sage,
    badge: '清雅',
    group: 'base',
    palette: {
      counter: '#cfd9ce',
      counterInk: '#121c14',
      counterInkSoft: '#435446',
      darkBackdrop: false,
    },
    effect: null,
    source: 'builtin',
  },
  {
    id: 'slate',
    version: 1,
    name: THEME_PRESET_LABELS.slate,
    badge: '清爽',
    group: 'base',
    palette: {
      counter: '#cdd8e3',
      counterInk: '#101a24',
      counterInkSoft: '#405163',
      darkBackdrop: false,
    },
    effect: null,
    source: 'builtin',
  },
  {
    id: 'blush',
    version: 1,
    name: THEME_PRESET_LABELS.blush,
    badge: '温柔',
    group: 'base',
    palette: {
      counter: '#e4d3d8',
      counterInk: '#211318',
      counterInkSoft: '#59424a',
      darkBackdrop: false,
    },
    effect: null,
    source: 'builtin',
  },
  {
    id: 'snow',
    version: 1,
    name: THEME_PRESET_LABELS.snow,
    badge: '飘雪',
    group: 'seasonal',
    palette: {
      counter: '#c6d4e2',
      counterInk: '#0f1924',
      counterInkSoft: '#3d4f63',
      darkBackdrop: false,
    },
    effect: {
      motion: 'fall',
      shape: 'circle',
      count: 52,
      sizeRange: [1.5, 4.3],
      speedRange: [0.55, 1.5],
      driftX: [-0.225, 0.225],
      sway: 0.28,
      colors: ['rgba(255, 255, 255, 0.68)', 'rgba(255, 255, 255, 0.84)', 'rgba(255, 255, 255, 0.94)'],
    },
    source: 'builtin',
  },
  {
    id: 'spring',
    version: 1,
    name: THEME_PRESET_LABELS.spring,
    badge: '红韵',
    group: 'seasonal',
    palette: {
      counter: '#8f2521',
      counterInk: '#fcf6ec',
      counterInkSoft: '#ebd4cd',
      darkBackdrop: true,
    },
    effect: {
      motion: 'fall',
      shape: 'square',
      count: 30,
      sizeRange: [2, 5.2],
      speedRange: [0.35, 1],
      driftX: [-0.15, 0.15],
      sway: 0.28,
      colors: ['rgba(255, 214, 120, 0.62)', 'rgba(242, 190, 88, 0.72)', 'rgba(255, 236, 178, 0.54)'],
    },
    source: 'builtin',
  },
  {
    id: 'sakura',
    version: 1,
    name: THEME_PRESET_LABELS.sakura,
    badge: '落樱',
    group: 'seasonal',
    palette: {
      counter: '#e8d2da',
      counterInk: '#211218',
      counterInkSoft: '#5c414c',
      darkBackdrop: false,
    },
    effect: {
      motion: 'fall',
      shape: 'petal',
      count: 30,
      sizeRange: [3.5, 7],
      speedRange: [0.45, 1.2],
      driftX: [-0.9, -0.35],
      sway: 0.28,
      colors: ['rgba(244, 165, 188, 0.72)', 'rgba(255, 205, 220, 0.8)', 'rgba(232, 134, 164, 0.58)'],
    },
    source: 'builtin',
  },
  {
    id: 'starry',
    version: 1,
    name: THEME_PRESET_LABELS.starry,
    badge: '星夜',
    group: 'seasonal',
    palette: {
      counter: '#151c2c',
      counterInk: '#eef2fa',
      counterInkSoft: '#b6c2da',
      darkBackdrop: true,
    },
    effect: {
      motion: 'twinkle',
      shape: 'circle',
      count: 46,
      sizeRange: [0.8, 2.6],
      speedRange: [0, 0],
      sway: 0,
      colors: ['rgba(235, 242, 255, 0.9)'],
      glow: {
        xRatio: 0.85,
        yRatio: 0.12,
        radius: 110,
        colors: ['rgba(246, 238, 200, 0.32)', 'rgba(210, 224, 255, 0.1)'],
      },
    },
    source: 'builtin',
  },
]

const BUILTIN_THEME_MAP = new Map<string, ThemeDefinition>(
  BUILTIN_THEMES.map((theme) => [theme.id, theme]),
)

export function getBuiltinTheme(id: string): ThemeDefinition | undefined {
  return BUILTIN_THEME_MAP.get(id)
}

/** 合并内置主题与远程主题：同 ID 仅当远程版本更高时覆盖，默认 classic 不可被归档。 */
export function mergeThemeCatalog(remoteThemes: readonly ThemeDefinition[]): ThemeDefinition[] {
  const merged = new Map<string, ThemeDefinition>()
  for (const theme of BUILTIN_THEMES) {
    merged.set(theme.id, theme)
  }
  for (const candidate of remoteThemes) {
    const existing = merged.get(candidate.id)
    if (existing && candidate.version <= existing.version) continue
    const normalized: ThemeDefinition =
      candidate.id === DEFAULT_THEME_ID
        ? { ...candidate, archived: false, source: 'remote' }
        : { ...candidate, source: 'remote' }
    merged.set(candidate.id, normalized)
  }
  return [...merged.values()]
}
