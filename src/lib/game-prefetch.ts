/** 大厅空闲时低优先级预取静态资源：先轻量 2D 包，网速允许或连接信息不可用（如 iOS Safari）时再预取 3D 包，不占用主线程构建隐藏 WebGL 场景。 */

const prefetchedUrls = new Set<string>()
const THREE_URL = '/games-static/ebike-parking-jam/lib/three.min.js'

export const GAME_ASSET_MANIFEST: Readonly<Record<string, readonly string[]>> = {
  'fruit-merge': [
    '/games-static/_shared/arcade-kit.js?v=3',
    '/games-static/fruit-merge/index.html',
    '/games-static/fruit-merge/css/style.css?v=3',
    '/games-static/fruit-merge/js/game.js?v=5',
  ],
  'sheep-stack': [
    '/games-static/_shared/arcade-kit.js?v=3',
    '/games-static/sheep-stack/index.html',
    '/games-static/sheep-stack/css/style.css?v=3',
    '/games-static/sheep-stack/js/game.js?v=6',
  ],
  'neon-air-hockey': [
    '/games-static/_shared/arcade-kit.js?v=3',
    '/games-static/neon-air-hockey/index.html',
    '/games-static/neon-air-hockey/css/style.css?v=3',
    '/games-static/neon-air-hockey/js/game.js?v=7',
  ],
  'ebike-parking-jam': [
    '/games-static/ebike-parking-jam/index.html',
    '/games-static/ebike-parking-jam/css/style.css?v=9',
    THREE_URL,
    '/games-static/ebike-parking-jam/js/audio.js?v=9',
    '/games-static/ebike-parking-jam/js/levels.js?v=9',
    '/games-static/ebike-parking-jam/js/models3d.js?v=11',
    '/games-static/ebike-parking-jam/js/streets3d.js?v=9',
    '/games-static/ebike-parking-jam/js/game3d.js?v=14',
  ],
}

const LIGHTWEIGHT_SLUGS: readonly string[] = [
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

function canPrefetch3D(): boolean {
  if (typeof document === 'undefined' || document.hidden || !navigator.onLine) return false
  const conn = connectionInfo()
  // iOS Safari / Firefox 无 navigator.connection，在线空闲时仍允许低优先级静态预取。
  if (!conn) return true
  if (conn.saveData) return false
  if (conn.effectiveType && conn.effectiveType !== '4g') return false
  if (conn.downlink !== undefined && conn.downlink < 3) return false
  return true
}

function prefetchUrl(url: string): void {
  if (typeof document === 'undefined' || prefetchedUrls.has(url)) return
  prefetchedUrls.add(url)

  const link = document.createElement('link')
  link.rel = 'prefetch'
  link.href = url
  link.onerror = () => {
    prefetchedUrls.delete(url)
    link.remove()
  }
  document.head.appendChild(link)
}

export function prefetchGameAssets(slug: string): void {
  if (shouldSkipPrefetch()) return
  const assets = GAME_ASSET_MANIFEST[slug]
  if (!assets) return
  for (const url of assets) {
    prefetchUrl(url)
  }
}

export function scheduleIdleGamePrefetch(): (() => void) | undefined {
  if (typeof window === 'undefined' || document.hidden || !navigator.onLine || shouldSkipPrefetch()) return
  const run = () => {
    if (document.hidden || !navigator.onLine || shouldSkipPrefetch()) return
    for (const slug of LIGHTWEIGHT_SLUGS) {
      prefetchGameAssets(slug)
    }
    if (canPrefetch3D()) {
      prefetchGameAssets('ebike-parking-jam')
    }
  }
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 1500 })
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(run, 300)
  return () => window.clearTimeout(id)
}

export function resetPrefetchCacheForTest(): void {
  prefetchedUrls.clear()
}
