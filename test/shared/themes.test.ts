// @vitest-environment node
import { describe, expect, test } from 'vitest'
import { THEME_PRESETS } from '../../shared/domain.ts'
import {
  BUILTIN_THEMES,
  MIN_COUNTER_CONTRAST,
  contrastRatio,
  isSafeThemeAssetUrl,
  isSafeThemeGradient,
  isThemeInSchedule,
  mergeThemeCatalog,
  validateThemeDefinition,
  validateThemeFeed,
} from '../../shared/themes.ts'

describe('声明式主题包协议与安全校验', () => {
  test('全部内置主题覆盖 THEME_PRESETS 且通过自身校验与 WCAG AA 对比度', () => {
    expect(BUILTIN_THEMES.map((item) => item.id)).toEqual([...THEME_PRESETS])
    for (const theme of BUILTIN_THEMES) {
      const checked = validateThemeDefinition(theme, { source: 'builtin' })
      expect(checked.ok, `${theme.id}: ${checked.ok ? '' : checked.error}`).toBe(true)
      expect(contrastRatio(theme.palette.counter, theme.palette.counterInk)).toBeGreaterThanOrEqual(
        MIN_COUNTER_CONTRAST,
      )
    }
  })

  test('拒绝低对比度、超限粒子数、非法渐变和危险图片 URL', () => {
    const base = {
      id: 'mid-autumn-2026',
      version: 1,
      name: '桂影明月',
      badge: '中秋',
      group: 'limited',
      palette: {
        counter: '#1c2338',
        counterInk: '#f4f0e4',
        counterInkSoft: '#c5bfa8',
        darkBackdrop: true,
      },
    }

    expect(validateThemeDefinition(base).ok).toBe(true)

    // 低对比度应被拦截
    expect(
      validateThemeDefinition({
        ...base,
        palette: { ...base.palette, counter: '#cccccc', counterInk: '#aaaaaa' },
      }).ok,
    ).toBe(false)

    // 粒子数量超上限（> 60）
    expect(
      validateThemeDefinition({
        ...base,
        effect: {
          motion: 'fall',
          shape: 'circle',
          count: 120,
          sizeRange: [1, 3],
          speedRange: [0.5, 1],
          colors: ['#ffffff'],
        },
      }).ok,
    ).toBe(false)

    // 渐变与背景图 URL 安全守卫
    expect(isSafeThemeGradient('linear-gradient(160deg, #1b2438 0%, #2a344c 100%)')).toBe(true)
    expect(isSafeThemeGradient('linear-gradient(160deg, #000, url(javascript:alert(1)))')).toBe(false)
    expect(isSafeThemeGradient('linear-gradient(160deg, #000); background: red')).toBe(false)

    expect(isSafeThemeAssetUrl('https://cdn.example.com/themes/moon.webp')).toBe(true)
    expect(isSafeThemeAssetUrl('/themes/assets/pattern.svg')).toBe(true)
    expect(isSafeThemeAssetUrl('http://cdn.example.com/themes/moon.webp')).toBe(false)
    expect(isSafeThemeAssetUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeThemeAssetUrl('/themes/../secret.png')).toBe(false)
    expect(isSafeThemeAssetUrl('https://cdn.example.com/a.webp");background:red')).toBe(false)
  })

  test('validateThemeFeed 仅剔除非法条目并保留合法远程主题，mergeThemeCatalog 正确合并版本', () => {
    const feed = validateThemeFeed({
      catalogVersion: '2026.09.15',
      themes: [
        {
          id: 'mid-autumn-2026',
          version: 1,
          name: '桂影明月',
          badge: '中秋',
          group: 'limited',
          palette: {
            counter: '#1c2338',
            counterInk: '#f4f0e4',
            counterInkSoft: '#c5bfa8',
            darkBackdrop: true,
            gradient: 'linear-gradient(180deg, #1a2236 0%, #26314c 100%)',
          },
          backdropImage: {
            url: 'https://cdn.example.com/shibei/moon.webp',
            mode: 'cover',
            scrimOpacity: 0.25,
          },
          schedule: {
            startsAt: '2026-09-20',
            endsAt: '2026-10-01',
            featured: true,
            tagline: '中秋限定「桂影明月」已上线',
          },
        },
        {
          id: 'broken-contrast',
          version: 1,
          name: '无效对比度',
          badge: '坏',
          group: 'limited',
          palette: {
            counter: '#ffffff',
            counterInk: '#eeeeee',
            counterInkSoft: '#dddddd',
            darkBackdrop: false,
          },
        },
        {
          id: 'classic',
          version: 2,
          name: '经典灰台面',
          badge: '默认',
          group: 'base',
          archived: true, // classic 不可被远程归档
          palette: {
            counter: '#e8e8e8',
            counterInk: '#0a0a0a',
            counterInkSoft: '#4a4a4a',
            darkBackdrop: false,
          },
        },
      ],
    })

    expect(feed.catalogVersion).toBe('2026.09.15')
    expect(feed.themes).toHaveLength(2)
    expect(feed.rejected).toHaveLength(1)
    expect(feed.rejected[0]?.id).toBe('broken-contrast')

    const merged = mergeThemeCatalog(feed.themes)
    expect(merged.find((item) => item.id === 'mid-autumn-2026')?.source).toBe('remote')
    expect(merged.find((item) => item.id === 'classic')?.archived).toBe(false)
    expect(merged.length).toBe(BUILTIN_THEMES.length + 1)

    const midAutumn = merged.find((item) => item.id === 'mid-autumn-2026')!
    expect(isThemeInSchedule(midAutumn, '2026-09-25')).toBe(true)
    expect(isThemeInSchedule(midAutumn, '2026-10-02')).toBe(false)
  })
})
