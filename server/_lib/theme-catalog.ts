/**
 * 远程静态主题清单拉取、校验与进程内缓存。
 * 支持 ETag 条件请求、超时保护与失败静默降级至内置主题，不阻塞核心记账功能。
 */
import {
  BUILTIN_THEMES,
  mergeThemeCatalog,
  validateThemeFeed,
  type ThemeCatalogResponse,
} from '../../shared/themes.ts'
import { themeFeedTtlMs, themeFeedUrl } from './env.ts'

const FETCH_TIMEOUT_MS = 4_000
const MAX_FEED_BYTES = 256 * 1024
const FAILURE_BACKOFF_MS = 60_000

interface CatalogCacheEntry {
  feedUrl: string
  catalog: ThemeCatalogResponse
  etag: string | null
  expiresAt: number
}

let cachedEntry: CatalogCacheEntry | null = null

export function resetThemeCatalogCache(): void {
  cachedEntry = null
}

function builtinCatalog(nowMs: number): ThemeCatalogResponse {
  return {
    catalogVersion: 'builtin',
    fetchedAt: new Date(nowMs).toISOString(),
    source: 'builtin',
    themes: [...BUILTIN_THEMES],
  }
}

export interface LoadThemeCatalogOptions {
  force?: boolean
  fetchImpl?: typeof fetch
  now?: () => number
}

export async function loadThemeCatalog(
  options: LoadThemeCatalogOptions = {},
): Promise<ThemeCatalogResponse> {
  const now = options.now ?? (() => Date.now())
  const nowMs = now()
  const feedUrl = themeFeedUrl()

  if (!feedUrl) {
    return builtinCatalog(nowMs)
  }

  const sameFeedCache = cachedEntry && cachedEntry.feedUrl === feedUrl ? cachedEntry : null
  if (!options.force && sameFeedCache && nowMs < sameFeedCache.expiresAt) {
    return sameFeedCache.catalog
  }

  const ttlMs = themeFeedTtlMs()
  const fetchImpl = options.fetchImpl ?? fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)

  try {
    const headers: Record<string, string> = { accept: 'application/json' }
    if (sameFeedCache?.etag) {
      headers['if-none-match'] = sameFeedCache.etag
    }

    const response = await fetchImpl(feedUrl, {
      method: 'GET',
      headers,
      signal: controller.signal,
    })

    if (response.status === 304 && sameFeedCache) {
      const refreshed: ThemeCatalogResponse = {
        ...sameFeedCache.catalog,
        fetchedAt: new Date(nowMs).toISOString(),
      }
      cachedEntry = {
        feedUrl,
        catalog: refreshed,
        etag: response.headers.get('etag') ?? sameFeedCache.etag,
        expiresAt: nowMs + ttlMs,
      }
      return refreshed
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }

    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > MAX_FEED_BYTES) {
      throw new Error('主题清单体积超出 256KB 上限')
    }

    const parsed: unknown = JSON.parse(text)
    const validated = validateThemeFeed(parsed)
    if (validated.rejected.length > 0) {
      console.warn(
        '[theme-catalog] 已忽略非法远程主题条目:',
        validated.rejected.map((item) => `${item.id ?? `#${item.index}`}: ${item.error}`).join('; '),
      )
    }

    const catalog: ThemeCatalogResponse = {
      catalogVersion: validated.catalogVersion,
      fetchedAt: new Date(nowMs).toISOString(),
      source: 'remote',
      themes: mergeThemeCatalog(validated.themes),
    }

    cachedEntry = {
      feedUrl,
      catalog,
      etag: response.headers.get('etag'),
      expiresAt: nowMs + ttlMs,
    }
    return catalog
  } catch (error) {
    console.warn('[theme-catalog] 远程主题目录拉取失败，已降级:', error instanceof Error ? error.message : String(error))
    if (sameFeedCache) {
      cachedEntry = {
        ...sameFeedCache,
        expiresAt: nowMs + Math.min(ttlMs, FAILURE_BACKOFF_MS),
      }
      return sameFeedCache.catalog
    }
    const fallback = builtinCatalog(nowMs)
    cachedEntry = {
      feedUrl,
      catalog: fallback,
      etag: null,
      expiresAt: nowMs + Math.min(ttlMs, FAILURE_BACKOFF_MS),
    }
    return fallback
  } finally {
    clearTimeout(timer)
  }
}
