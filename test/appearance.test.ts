// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { FONT_PRESETS, THEME_PRESETS } from '@shared/domain'
import { BUILTIN_THEMES, MIN_COUNTER_CONTRAST, contrastRatio, type ThemeDefinition } from '@shared/themes'
import {
  FONT_OPTIONS,
  THEME_OPTIONS,
  applyAppearanceToDocument,
  clearAppearanceCache,
  getThemeSwatchStyle,
  hydrateCachedAppearance,
  readAppearanceCache,
  writeAppearanceCache,
} from '@/lib/appearance'

const REMOTE_THEME: ThemeDefinition = {
  id: 'mid-autumn-2026',
  version: 1,
  name: '桂影明月',
  badge: '中秋',
  group: 'limited',
  palette: {
    counter: '#1b2338',
    counterInk: '#f6f1e4',
    counterInkSoft: '#c6c0ad',
    darkBackdrop: true,
    gradient: 'linear-gradient(165deg, #161d30 0%, #24304c 100%)',
    patternOpacity: 0.22,
  },
  backdropImage: {
    url: 'https://cdn.example.com/shibei/moon.webp',
    mode: 'cover',
    scrimOpacity: 0.26,
  },
  effect: {
    motion: 'rise',
    shape: 'diamond',
    count: 24,
    sizeRange: [2, 4.5],
    speedRange: [0.25, 0.7],
    colors: ['rgba(255, 224, 152, 0.72)'],
  },
  source: 'remote',
}

function resetRoot(): void {
  const root = document.documentElement
  for (const attr of [
    'data-theme',
    'data-font',
    'data-backdrop-dark',
    'data-has-bg-image',
    'data-has-theme-bg',
    'data-theme-bg-mode',
    'data-hide-pattern',
    'data-has-gradient',
    'data-pattern-opacity',
  ]) {
    root.removeAttribute(attr)
  }
  for (const prop of [
    '--counter',
    '--counter-ink',
    '--counter-ink-soft',
    '--counter-gradient',
    '--counter-pattern-opacity',
    '--user-bg-image',
    '--theme-bg-image',
    '--theme-bg-size',
    '--theme-bg-scrim',
  ]) {
    root.style.removeProperty(prop)
  }
}

beforeEach(() => {
  localStorage.clear()
  resetRoot()
  document.head.innerHTML = '<meta name="theme-color" content="#E8E8E8" />'
})

afterEach(() => {
  localStorage.clear()
})

describe('声明式主题配置目录、样式注入与零闪烁缓存', () => {
  test('内置主题与字体目录完整，themes.css 不改动小票纸色和墨色，所有内置主题满足 WCAG AA', () => {
    expect(FONT_OPTIONS.map((item) => item.id)).toEqual([...FONT_PRESETS])
    expect(THEME_OPTIONS.map((item) => item.id)).toEqual([...THEME_PRESETS])

    const css = readFileSync(path.resolve(process.cwd(), 'src/assets/themes.css'), 'utf8')
    expect(css).not.toMatch(/--paper\s*:/)
    expect(css).not.toMatch(/--ink\s*:/)

    for (const font of FONT_PRESETS) {
      if (font === 'pixel') continue
      expect(css, `themes.css 缺少字体 ${font}`).toContain(`html[data-font='${font}']`)
    }

    for (const theme of BUILTIN_THEMES) {
      expect(
        contrastRatio(theme.palette.counter, theme.palette.counterInk),
        `${theme.id} 台面与顶栏文字对比度不足 WCAG AA`,
      ).toBeGreaterThanOrEqual(MIN_COUNTER_CONTRAST)
    }
  })

  test('运行时注入远程主题的色板、渐变与官方背景图，且用户自定义背景图优先级更高', () => {
    applyAppearanceToDocument({
      theme: REMOTE_THEME.id,
      font: 'serif',
      catalog: [...BUILTIN_THEMES, REMOTE_THEME],
    })

    const root = document.documentElement
    expect(root.getAttribute('data-theme')).toBe('mid-autumn-2026')
    expect(root.getAttribute('data-font')).toBe('serif')
    expect(root.getAttribute('data-backdrop-dark')).toBe('true')
    expect(root.getAttribute('data-has-gradient')).toBe('true')
    expect(root.getAttribute('data-has-theme-bg')).toBe('true')
    expect(root.getAttribute('data-theme-bg-mode')).toBe('cover')
    expect(root.getAttribute('data-hide-pattern')).toBe('true')
    expect(root.style.getPropertyValue('--counter')).toBe('#1b2338')
    expect(root.style.getPropertyValue('--counter-ink')).toBe('#f6f1e4')
    expect(root.style.getPropertyValue('--theme-bg-image')).toContain(REMOTE_THEME.backdropImage!.url)
    expect(root.style.getPropertyValue('--counter-pattern-opacity')).toBe('0.22')
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#1B2338')

    // 用户上传自定义背景图后覆盖主题自带背景图，不丢失主题主色
    const validUserImg = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='
    applyAppearanceToDocument({
      theme: REMOTE_THEME.id,
      font: 'kaiti',
      backgroundImage: validUserImg,
      themeDefinition: REMOTE_THEME,
    })
    expect(root.getAttribute('data-has-bg-image')).toBe('true')
    expect(root.hasAttribute('data-has-theme-bg')).toBe(false)
    expect(root.style.getPropertyValue('--user-bg-image')).toContain(validUserImg)

    // 拒绝非法背景图协议并回到默认 classic
    applyAppearanceToDocument({
      theme: 'classic',
      font: 'pixel',
      backgroundImage: 'data:image/svg+xml;base64,PHN2Zz4=',
    })
    expect(root.hasAttribute('data-theme')).toBe(false)
    expect(root.hasAttribute('data-font')).toBe(false)
    expect(root.hasAttribute('data-backdrop-dark')).toBe(false)
    expect(root.hasAttribute('data-has-bg-image')).toBe(false)
    expect(root.style.getPropertyValue('--counter')).toBe('')
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#E8E8E8')
  })

  test('本机缓存保存远程主题快照，首屏同步零闪烁恢复且缩略图样式正确', () => {
    writeAppearanceCache({
      memberId: 'm1',
      theme: REMOTE_THEME.id,
      font: 'serif',
      snapshot: REMOTE_THEME,
    })

    const cached = readAppearanceCache()
    expect(cached?.theme).toBe('mid-autumn-2026')
    expect(cached?.snapshot?.id).toBe('mid-autumn-2026')

    hydrateCachedAppearance()
    expect(document.documentElement.getAttribute('data-theme')).toBe('mid-autumn-2026')
    expect(document.documentElement.style.getPropertyValue('--counter')).toBe('#1b2338')
    expect(document.documentElement.getAttribute('data-has-theme-bg')).toBe('true')

    const swatch = getThemeSwatchStyle(REMOTE_THEME)
    expect(swatch.backgroundImage).toContain(REMOTE_THEME.backdropImage!.url)

    clearAppearanceCache()
    expect(localStorage.getItem('shibei.appearance-cache')).toBeNull()
  })
})
