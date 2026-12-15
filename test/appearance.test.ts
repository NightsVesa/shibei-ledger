// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { FONT_PRESETS, THEME_PRESETS } from '@shared/domain'
import {
  APPEARANCE_CACHE_KEY,
  FONT_OPTIONS,
  THEME_OPTIONS,
  applyAppearanceToDocument,
  clearAppearanceCache,
  hydrateCachedAppearance,
  readAppearanceCache,
  writeAppearanceCache,
} from '@/lib/appearance'

function hexToLuminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

function contrastRatio(a: string, b: string): number {
  const l1 = hexToLuminance(a)
  const l2 = hexToLuminance(b)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

beforeEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('data-font')
  document.documentElement.removeAttribute('data-backdrop-dark')
  document.documentElement.removeAttribute('data-has-bg-image')
  document.documentElement.style.removeProperty('--user-bg-image')
  document.head.innerHTML = '<meta name="theme-color" content="#E8E8E8" />'
})

afterEach(() => {
  localStorage.clear()
})

describe('主题与字体配置目录和样式约束', () => {
  test('所有领域枚举都在选项目录与 themes.css 中完整定义，不改动小票纸色和墨色', () => {
    expect(FONT_OPTIONS.map((item) => item.id)).toEqual([...FONT_PRESETS])
    expect(THEME_OPTIONS.map((item) => item.id)).toEqual([...THEME_PRESETS])

    const css = readFileSync(path.resolve(process.cwd(), 'src/assets/themes.css'), 'utf8')
    // 主题样式不得覆盖小票纸面和黑墨色，保持原味小票风格。
    expect(css).not.toMatch(/--paper\s*:/)
    expect(css).not.toMatch(/--ink\s*:/)

    for (const font of FONT_PRESETS) {
      if (font === 'pixel') continue
      expect(css, `themes.css 缺少字体 ${font}`).toContain(`html[data-font='${font}']`)
    }

    for (const theme of THEME_OPTIONS) {
      if (theme.id === 'classic') continue
      const block = css.match(new RegExp(`html\\[data-theme='${theme.id}'\\]\\s*\\{([^}]*)\\}`))
      expect(block, `themes.css 缺少主题 ${theme.id}`).not.toBeNull()
      const counter = block![1]!.match(/--counter:\s*(#[0-9a-fA-F]{6})/)?.[1]?.toLowerCase()
      const counterInk = block![1]!.match(/--counter-ink:\s*(#[0-9a-fA-F]{6})/)?.[1]?.toLowerCase()
      expect(counter).toBe(theme.counter.toLowerCase())
      expect(counterInk, `${theme.id} 缺少 --counter-ink`).toBeTruthy()
      expect(
        contrastRatio(counter!, counterInk!),
        `${theme.id} 台面与顶栏文字对比度不足 WCAG AA`,
      ).toBeGreaterThanOrEqual(4.5)
    }
  })

  test('applyAppearanceToDocument 正确切换 DOM 属性、theme-color，并拒绝非法背景图协议', () => {
    const validImg = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='
    applyAppearanceToDocument({ theme: 'spring', font: 'kaiti', backgroundImage: validImg })

    const root = document.documentElement
    expect(root.getAttribute('data-theme')).toBe('spring')
    expect(root.getAttribute('data-font')).toBe('kaiti')
    expect(root.getAttribute('data-backdrop-dark')).toBe('true')
    expect(root.getAttribute('data-has-bg-image')).toBe('true')
    expect(root.style.getPropertyValue('--user-bg-image')).toContain(validImg)
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#8F2521')

    // 拒绝 SVG 或外链 URL
    applyAppearanceToDocument({
      theme: 'classic',
      font: 'pixel',
      backgroundImage: 'data:image/svg+xml;base64,PHN2Zz4=',
    })
    expect(root.hasAttribute('data-theme')).toBe(false)
    expect(root.hasAttribute('data-font')).toBe(false)
    expect(root.hasAttribute('data-backdrop-dark')).toBe(false)
    expect(root.hasAttribute('data-has-bg-image')).toBe(false)
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#E8E8E8')
  })

  test('本机外观缓存可正常读写、零闪烁恢复并清理', () => {
    writeAppearanceCache({ memberId: 'm1', theme: 'snow', font: 'serif' })
    expect(readAppearanceCache()).toEqual({ memberId: 'm1', theme: 'snow', font: 'serif' })

    hydrateCachedAppearance()
    expect(document.documentElement.getAttribute('data-theme')).toBe('snow')
    expect(document.documentElement.getAttribute('data-font')).toBe('serif')

    clearAppearanceCache()
    expect(localStorage.getItem(APPEARANCE_CACHE_KEY)).toBeNull()
  })
})
