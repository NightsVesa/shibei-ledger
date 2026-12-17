// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { BUILTIN_THEMES } from '../../shared/themes.ts'
import { DEFAULT_THEME_FEED_URL, themeFeedUrl } from '../../server/_lib/env.ts'
import { loadThemeCatalog, resetThemeCatalogCache } from '../../server/_lib/theme-catalog.ts'
import handler from '../../server/themes/catalog.ts'
import type { ApiRequest, ApiResponse } from '../../server/_lib/http.ts'

vi.mock('../../server/_lib/auth.ts', () => ({ requireSession: vi.fn() }))

const remoteTheme = {
  id: 'mid-autumn-2026',
  version: 1,
  name: '桂影明月',
  badge: '中秋',
  group: 'limited',
  publishedAt: '2026-09-20',
  palette: {
    counter: '#1b2338',
    counterInk: '#f6f1e4',
    counterInkSoft: '#c6c0ad',
    darkBackdrop: true,
    gradient: 'linear-gradient(165deg, #161d30 0%, #24304c 100%)',
  },
  schedule: {
    startsAt: '2026-09-20',
    endsAt: '2026-10-01',
    featured: true,
    tagline: '中秋限定「桂影明月」已上线',
  },
}

beforeEach(() => {
  resetThemeCatalogCache()
  vi.unstubAllEnvs()
})

afterEach(() => {
  resetThemeCatalogCache()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('远程主题目录代理与缓存', () => {
  test('THEME_FEED_URL 未配置时使用官方默认地址，设为 off 时禁用外网拉取', async () => {
    expect(themeFeedUrl()).toBe(DEFAULT_THEME_FEED_URL)

    vi.stubEnv('THEME_FEED_URL', 'off')
    expect(themeFeedUrl()).toBeNull()

    const fetchMock = vi.fn()
    const result = await loadThemeCatalog({ fetchImpl: fetchMock as unknown as typeof fetch })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.source).toBe('builtin')
    expect(result.themes.map((t) => t.id)).toEqual(BUILTIN_THEMES.map((t) => t.id))
  })

  test('拉取远程清单、剔除非法条目、命中 TTL 缓存并支持 ETag 304 续期', async () => {
    vi.stubEnv('THEME_FEED_URL', 'https://themes.example.com/catalog.json')
    vi.stubEnv('THEME_FEED_TTL_SECONDS', '300')
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    let clock = 1_700_000_000_000
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            catalogVersion: '2026.09.20',
            themes: [
              remoteTheme,
              { id: 'bad contrast', version: 1, name: '坏主题', badge: '坏', group: 'limited' },
            ],
          }),
          { status: 200, headers: { etag: '"v1"' } },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 304, headers: { etag: '"v1"' } }))

    const first = await loadThemeCatalog({
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => clock,
    })
    expect(first.source).toBe('remote')
    expect(first.catalogVersion).toBe('2026.09.20')
    expect(first.themes.some((t) => t.id === 'mid-autumn-2026')).toBe(true)
    expect(first.themes.length).toBe(BUILTIN_THEMES.length + 1)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // TTL 内直接命中内存缓存，不重复请求
    clock += 60_000
    const cached = await loadThemeCatalog({
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => clock,
    })
    expect(cached).toBe(first)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // TTL 过期后携带 If-None-Match 收到 304，沿用已解析主题目录
    clock += 300_000
    const revalidated = await loadThemeCatalog({
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => clock,
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toMatchObject({ 'if-none-match': '"v1"' })
    expect(revalidated.themes.some((t) => t.id === 'mid-autumn-2026')).toBe(true)
  })

  test('远程上游异常时降级至内置目录，GET /api/themes/catalog 正常返回 JSON', async () => {
    vi.stubEnv('THEME_FEED_URL', 'https://themes.example.com/catalog.json')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'))

    const fallback = await loadThemeCatalog({ fetchImpl: fetchMock as unknown as typeof fetch })
    expect(fallback.source).toBe('builtin')
    expect(fallback.themes.length).toBe(BUILTIN_THEMES.length)

    vi.stubEnv('THEME_FEED_URL', 'off')
    let payload = ''
    const res = {
      statusCode: 0,
      setHeader() {},
      end(chunk: string) {
        payload = chunk
      },
    } as unknown as ApiResponse

    await handler({ method: 'GET', headers: {}, query: {} } as unknown as ApiRequest, res)
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(payload)).toMatchObject({
      source: 'builtin',
      catalogVersion: 'builtin',
    })
  })
})
