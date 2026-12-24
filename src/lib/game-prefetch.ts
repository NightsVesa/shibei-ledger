/** 大厅空闲时优先预热轻量包，网速足够时再取 3D 包。 */

const prefetchedUrls = new Set<string>()

const GAME_ASSET_MANIFEST: Readonly<Record<string, readonly string[]>> = {
  'fruit-merge': [
    '/games-static/_shared/arcade-kit.js',
    '/games-static/fruit-merge/index.html',
    '/games-static/fruit-merge/css/style.css?v=2',
    '/games-static/fruit-merge/js/game.js?v=2',
  ],
  'sheep-stack': [
    '/games-static/_shared/arcade-kit.js',
    '/games-static/sheep-stack/index.html',
    '/games-static/sheep-stack/css/style.css?v=2',
    '/games-static/sheep-stack/js/game.js?v=2',
  ],
  'neon-air-hockey': [
    '/games-static/_shared/arcade-kit.js',
    '/games-static/neon-air-hockey/index.html',
    '/games-static/neon-air-hockey/css/style.css?v=2',
    '/games-static/neon-air-hockey/js/game.js?v=3',
  ],
  'ebike-parking-jam': [
    '/games-static/ebike-parking-jam/index.html',
    '/games-static/ebike-parking-jam/css/style.css?v=9',
    '/games-static/ebike-parking-jam/lib/three.min.js',
    '/games-static/ebike-parking-jam/js/audio.js?v=8',
    '/games-static/ebike-parking-jam/js/levels.js?v=9',
    '/games-static/ebike-parking-jam/js/models3d.js?v=10',
    '/games-static/ebike-parking-jam/js/streets3d.js?v=9',
    '/games-static/ebike-parking-jam/js/game3d.js?v=12',
  ],
}

const LIGHTWEIGHT_IDLE_SLUGS: readonly string[] = [
  'fruit-merge',
  'sheep-stack',
  'neon-air-hockey',
]

function connectionInfo() {
  if (typeof navigator === 'undefined') return
  return (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string; downlink?: number }
  }).connection
}

function shouldSkipPrefetch(): boolean {
  const conn = connectionInfo()
  return Boolean(conn?.saveData || conn?.effectiveType?.endsWith('2g'))
}

function prefetchUrl(url: string, preload = false): void {
  if (typeof document === 'undefined' || prefetchedUrls.has(url)) return
  prefetchedUrls.add(url)

  const link = document.createElement('link')
  link.rel = preload ? 'preload' : 'prefetch'
  if (preload) link.as = url.includes('.css') ? 'style' : 'script'
  link.href = url
  link.onerror = () => {
    prefetchedUrls.delete(url)
    link.remove()
  }
  document.head.appendChild(link)
}

// 直达链接已选定游戏，只并行加载它必需的脚本和样式。入口由 iframe 自己导航。
function preloadGameResources(slug: string): void {
  if (!Object.hasOwn(GAME_ASSET_MANIFEST, slug)) return
  for (const url of GAME_ASSET_MANIFEST[slug]!) {
    if (!url.endsWith('.html')) prefetchUrl(url, true)
  }
}

if (typeof location !== 'undefined') {
  const match = /^\/games\/([^/]+)\/?$/.exec(location.pathname)
  if (match) preloadGameResources(match[1]!)
}

export function prefetchGameAssets(slug: string): void {
  if (shouldSkipPrefetch()) return
  const assets = GAME_ASSET_MANIFEST[slug]
  if (!assets) return
  for (const url of assets) {
    prefetchUrl(url)
  }
}

export function scheduleIdleGamePrefetch(prepareEbike: () => void): (() => void) | undefined {
  if (typeof window === 'undefined' || shouldSkipPrefetch()) return
  const run = () => {
    if (document.hidden || !navigator.onLine || shouldSkipPrefetch()) return
    for (const slug of LIGHTWEIGHT_IDLE_SLUGS) {
      prefetchGameAssets(slug)
    }
    // 3D 包约 200 KB gzip。网速未知或较慢时只在指向卡片时预取。
    const conn = connectionInfo()
    if (conn?.effectiveType === '4g' && conn.downlink !== undefined && conn.downlink >= 5) {
      const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      if (memory !== undefined && memory >= 4 && navigator.hardwareConcurrency >= 4) {
        prepareEbike()
      } else {
        prefetchGameAssets('ebike-parking-jam')
      }
    }
  }
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 1200 })
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(run, 250)
  return () => window.clearTimeout(id)
}

export function resetPrefetchCacheForTest(): void {
  prefetchedUrls.clear()
}
