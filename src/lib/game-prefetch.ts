/**
 * 小游戏静态资源预热器：
 * 1. 进入大厅空闲时静默预取轻量核心脚本（共约 35KB gzip），点击开玩时直接命中浏览器/SW 缓存近 0ms 秒开。
 * 2. 鼠标悬停或触屏按下卡片时即时预取对应游戏的全部静态资源（含 three.min.js），把下载隐藏在用户点击决策的 200ms 内。
 * 3. 自动去重并尊重省流模式（navigator.connection.saveData）。
 */

const prefetchedUrls = new Set<string>()

const GAME_ASSET_MANIFEST: Readonly<Record<string, readonly string[]>> = {
  'fruit-merge': [
    '/games-static/_shared/arcade-kit.js',
    '/games-static/fruit-merge/index.html',
    '/games-static/fruit-merge/css/style.css',
    '/games-static/fruit-merge/js/game.js',
  ],
  'sheep-stack': [
    '/games-static/_shared/arcade-kit.js',
    '/games-static/sheep-stack/index.html',
    '/games-static/sheep-stack/css/style.css',
    '/games-static/sheep-stack/js/game.js',
  ],
  'neon-air-hockey': [
    '/games-static/_shared/arcade-kit.js',
    '/games-static/neon-air-hockey/index.html',
    '/games-static/neon-air-hockey/css/style.css',
    '/games-static/neon-air-hockey/js/game.js',
  ],
  'ebike-parking-jam': [
    '/games-static/ebike-parking-jam/index.html',
    '/games-static/ebike-parking-jam/css/style.css?v=9',
    '/games-static/ebike-parking-jam/lib/three.min.js',
    '/games-static/ebike-parking-jam/js/audio.js?v=8',
    '/games-static/ebike-parking-jam/js/levels.js?v=9',
    '/games-static/ebike-parking-jam/js/models3d.js?v=9',
    '/games-static/ebike-parking-jam/js/streets3d.js?v=9',
    '/games-static/ebike-parking-jam/js/game3d.js?v=10',
  ],
}

const LIGHTWEIGHT_IDLE_SLUGS: readonly string[] = [
  'fruit-merge',
  'sheep-stack',
  'neon-air-hockey',
]

function isSaveDataEnabled(): boolean {
  if (typeof navigator === 'undefined') return false
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  return Boolean(conn?.saveData)
}

function prefetchUrl(url: string): void {
  if (typeof document === 'undefined' || prefetchedUrls.has(url)) return
  prefetchedUrls.add(url)

  const link = document.createElement('link')
  link.rel = 'prefetch'
  link.href = url
  if (url.includes('.js')) link.as = 'script'
  else if (url.includes('.css')) link.as = 'style'
  else if (url.includes('.html')) link.as = 'document'
  document.head.appendChild(link)
}

export function prefetchGameAssets(slug: string): void {
  if (isSaveDataEnabled()) return
  const assets = GAME_ASSET_MANIFEST[slug]
  if (!assets) return
  for (const url of assets) {
    prefetchUrl(url)
  }
}

export function scheduleIdleGamePrefetch(): void {
  if (typeof window === 'undefined' || isSaveDataEnabled()) return
  const run = () => {
    for (const slug of LIGHTWEIGHT_IDLE_SLUGS) {
      prefetchGameAssets(slug)
    }
  }
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
  }
  if (typeof win.requestIdleCallback === 'function') {
    win.requestIdleCallback(run, { timeout: 1200 })
  } else {
    setTimeout(run, 250)
  }
}

export function resetPrefetchCacheForTest(): void {
  prefetchedUrls.clear()
}
