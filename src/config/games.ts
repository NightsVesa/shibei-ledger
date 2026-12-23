/**
 * 小游戏模块配置注册表：后续新增小游戏只需在此追加配置并将静态包放到 public/games-static/<slug>/。
 * 静态目录统一使用 /games-static/*，与前端路由 /games、/games/:slug 严格分离，避免目录尾斜杠冲突。
 */

export type MinigameAspectRatio = '9/16' | '16/9' | '4/3' | '1/1'
export type MinigameStatus = 'available' | 'coming-soon'

export interface MinigameConfig {
  readonly id: string
  readonly slug: string
  readonly title: string
  readonly subtitle: string
  readonly description: string
  readonly tags: readonly string[]
  /** 同源静态入口路径（必须位于 /games-static/ 下，避免与 /games/:slug 撞路径）。 */
  readonly entryUrl: string
  readonly aspectRatio: MinigameAspectRatio
  readonly status: MinigameStatus
  readonly controlsHint: string
  readonly version: string
  /** 该游戏写入 localStorage 的进度键名（仅用于展示本机进度与说明）。 */
  readonly progressStorageKey?: string
}

/**
 * 预留给二期主站联动的 iframe postMessage 桥接协议类型。
 * 后续接入记账积分、云存档或排行榜时，游戏侧向 window.parent.postMessage 发送符合此结构的同源消息。
 */
export interface MinigameBridgeEvent {
  readonly source: 'shibei-minigame'
  readonly gameId: string
  readonly type: 'ready' | 'level-clear' | 'score-update' | 'request-exit'
  readonly payload?: Record<string, unknown>
}

export function isMinigameBridgeEvent(value: unknown): value is MinigameBridgeEvent {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    record.source === 'shibei-minigame' &&
    typeof record.gameId === 'string' &&
    typeof record.type === 'string' &&
    ['ready', 'level-clear', 'score-update', 'request-exit'].includes(record.type)
  )
}

export const MINIGAMES: readonly MinigameConfig[] = [
  {
    id: 'ebike-parking-jam',
    slug: 'ebike-parking-jam',
    title: '电驴抢车位 3D',
    subtitle: '挪车爱消除 · 早高峰沙盘',
    description:
      '点击前方畅通的电动车驶入充电位，凑齐 3 辆同色满电发车送走乘客，合理使用道具突破早高峰拥堵。',
    tags: ['3D 休闲', '三消挪车', '单手竖屏'],
    entryUrl: '/games-static/ebike-parking-jam/index.html',
    aspectRatio: '9/16',
    status: 'available',
    controlsHint: '点车出库 · 3 辆同色自动消除发车 · 底部 4 颗道具支持洗牌、挪出、撤回与扩位',
    version: 'v9',
    progressStorageKey: 'ebike_highest_lvl',
  },
] as const

export function getMinigameBySlug(slug: string): MinigameConfig | undefined {
  return MINIGAMES.find((game) => game.slug === slug)
}

export function getAvailableMinigames(): readonly MinigameConfig[] {
  return MINIGAMES.filter((game) => game.status === 'available')
}
