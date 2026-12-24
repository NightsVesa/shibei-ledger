// @vitest-environment node
/** 校验所有已注册小游戏的静态入口、引用资源存在性及同源 CSP 合规性（禁止内联脚本与外链脚本）。 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { MINIGAMES } from '@/config/games'
import { GAME_ASSET_MANIFEST } from '@/lib/game-prefetch'

const PUBLIC_ROOT = path.resolve(process.cwd(), 'public')

describe('小游戏静态包完整性与 CSP 合规守卫', () => {
  test('所有注册小游戏的静态入口文件及其引用的同源脚本和样式文件均存在', () => {
    for (const game of MINIGAMES) {
      expect(game.entryUrl.startsWith('/games-static/')).toBe(true)
      const htmlPath = path.join(PUBLIC_ROOT, game.entryUrl.replace(/^\/+/, ''))
      expect(existsSync(htmlPath), `缺少小游戏入口文件：${htmlPath}`).toBe(true)

      const html = readFileSync(htmlPath, 'utf8')
      const baseDir = path.dirname(htmlPath)

      // 校验所有 <script src="..."> 与 <link rel="stylesheet" href="..."> 均为同源本地文件且存在
      for (const match of html.matchAll(/<script[^>]*\ssrc="([^"]+)"[^>]*>/gi)) {
        const rawSrc = match[1]!.split('?')[0]!
        expect(rawSrc).not.toMatch(/^https?:\/\//i)
        const resolved = rawSrc.startsWith('/')
          ? path.join(PUBLIC_ROOT, rawSrc.replace(/^\/+/, ''))
          : path.resolve(baseDir, rawSrc)
        expect(existsSync(resolved), `${game.slug} 缺少脚本：${rawSrc}`).toBe(true)
      }

      for (const match of html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/gi)) {
        const rawHref = match[1]!.split('?')[0]!
        expect(rawHref).not.toMatch(/^https?:\/\//i)
        const resolved = rawHref.startsWith('/')
          ? path.join(PUBLIC_ROOT, rawHref.replace(/^\/+/, ''))
          : path.resolve(baseDir, rawHref)
        expect(existsSync(resolved), `${game.slug} 缺少样式：${rawHref}`).toBe(true)
      }
    }
  })

  test('所有小游戏入口 HTML 不包含内联脚本或内联事件处理器，满足 script-src self CSP', () => {
    for (const game of MINIGAMES) {
      const htmlPath = path.join(PUBLIC_ROOT, game.entryUrl.replace(/^\/+/, ''))
      const html = readFileSync(htmlPath, 'utf8')

      const inlineScripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].filter(
        (match) => match[1]!.trim().length > 0,
      )
      expect(inlineScripts, `${game.slug} 包含违反 CSP 的内联脚本`).toEqual([])

      const inlineHandlers = html.match(/\son[a-z]+\s*=/gi) ?? []
      expect(inlineHandlers, `${game.slug} 包含违反 CSP 的内联事件属性`).toEqual([])
    }
  })

  test('GAME_ASSET_MANIFEST 与各小游戏入口 HTML 引用的脚本和样式版本号完全一致', () => {
    for (const game of MINIGAMES) {
      const htmlPath = path.join(PUBLIC_ROOT, game.entryUrl.replace(/^\/+/, ''))
      const html = readFileSync(htmlPath, 'utf8')
      const baseUrl = `https://shibei.local${game.entryUrl}`
      const expected = new Set<string>([game.entryUrl])

      for (const match of html.matchAll(/<script[^>]*\ssrc="([^"]+)"[^>]*>/gi)) {
        const u = new URL(match[1]!, baseUrl)
        expected.add(u.pathname + u.search)
      }
      for (const match of html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/gi)) {
        const u = new URL(match[1]!, baseUrl)
        expected.add(u.pathname + u.search)
      }

      const actual = new Set(GAME_ASSET_MANIFEST[game.slug] ?? [])
      expect([...actual].sort(), `${game.slug} 预取清单与入口 HTML 不一致`).toEqual([...expected].sort())
    }
  })
})
