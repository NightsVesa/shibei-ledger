/**
 * 小游戏模块配置注册表：后续新增小游戏只需在此追加配置并将静态包放到 public/games-static/<slug>/。
 * 静态目录统一使用 /games-static/*，与前端路由 /games、/games/:slug 严格分离，避免目录尾斜杠冲突。
 */

export type MinigameAspectRatio = '9/16' | '16/9' | '4/3' | '1/1'
export type MinigameStatus = 'available' | 'coming-soon'
export type MinigameMode = 'solo' | 'duel-local' | 'duel-seed' | 'duel-online'
export type MinigameCategory = 'puzzle' | 'merge' | 'arcade'
export type MinigameProgressUnit = 'level' | 'score' | 'wins'

export interface MinigameConfig {
  readonly id: string
  readonly slug: string
  readonly title: string
  readonly subtitle: string
  readonly description: string
  readonly category: MinigameCategory
  readonly tags: readonly string[]
  /** 同源静态入口路径（必须位于 /games-static/ 下，避免与 /games/:slug 撞路径）。 */
  readonly entryUrl: string
  readonly aspectRatio: MinigameAspectRatio
  readonly status: MinigameStatus
  readonly controlsHint: string
  readonly version: string
  /** 支持的玩法模式：单人、双机实时联机对战、好友同种子 PK。 */
  readonly modes: readonly MinigameMode[]
  readonly supportsMultiplayer: boolean
  /** 双人对战玩法简要说明，展示在大厅卡片中。 */
  readonly duelDescription?: string
  /** 舞台底色，沉浸全屏与移动端安全区无缝衔接，避免露出主站底纹。 */
  readonly themeColor: string
  /** 该游戏写入 localStorage 的进度键名（仅用于展示本机进度与说明）。 */
  readonly progressStorageKey?: string
  readonly progressUnit?: MinigameProgressUnit
}

export type MinigameBridgeEventType =
  | 'ready'
  | 'error'
  | 'level-clear'
  | 'score-update'
  | 'request-exit'
  | 'request-duel'
  | 'duel-live-state'
  | 'duel-attack'
  | 'duel-rtc-send'
  | 'duel-finish'
  | 'duel-share'

const BRIDGE_EVENT_TYPES: readonly MinigameBridgeEventType[] = [
  'ready',
  'error',
  'level-clear',
  'score-update',
  'request-exit',
  'request-duel',
  'duel-live-state',
  'duel-attack',
  'duel-rtc-send',
  'duel-finish',
  'duel-share',
]

/**
 * 预留与主站联动的 iframe postMessage 桥接协议类型。
 * 游戏侧向 window.parent.postMessage 发送符合此结构的同源消息，用于回传战绩、分享挑战码等。
 */
export interface MinigameBridgeEvent {
  readonly source: 'shibei-minigame'
  readonly gameId: string
  readonly type: MinigameBridgeEventType
  readonly payload?: Record<string, unknown>
}

export function isMinigameMode(value: unknown): value is MinigameMode {
  return value === 'solo' || value === 'duel-local' || value === 'duel-seed' || value === 'duel-online'
}

export function isMinigameBridgeEvent(value: unknown): value is MinigameBridgeEvent {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    record.source === 'shibei-minigame' &&
    typeof record.gameId === 'string' &&
    typeof record.type === 'string' &&
    (BRIDGE_EVENT_TYPES as readonly string[]).includes(record.type)
  )
}

export const MINIGAMES: readonly MinigameConfig[] = [
  {
    id: 'ebike-parking-jam',
    slug: 'ebike-parking-jam',
    title: '电驴抢车位 3D',
    subtitle: '挪车解堵，凑齐三辆同色车',
    description:
      '点击前方畅通的电动车驶入充电位，凑齐 3 辆同色满电发车送走乘客，合理使用道具突破早高峰拥堵。',
    category: 'puzzle',
    tags: ['3D 休闲', '三消挪车', '单手竖屏'],
    entryUrl: '/games-static/ebike-parking-jam/index.html',
    aspectRatio: '9/16',
    status: 'available',
    controlsHint: '点车出库 · 3 辆同色自动消除发车 · 底部 4 颗道具支持洗牌、挪出、撤回与扩位',
    version: 'v14',
    modes: ['solo'],
    supportsMultiplayer: false,
    themeColor: '#9ee095',
    progressStorageKey: 'ebike_highest_lvl',
    progressUnit: 'level',
  },
  {
    id: 'fruit-merge',
    slug: 'fruit-merge',
    title: '合成大西瓜 · 爆爽版',
    subtitle: '投下水果，合出大西瓜',
    description:
      '拖动瞄准投放 Q 弹水果，相同水果碰撞瞬间合体升级，连合暴击冲刺金冠大西瓜，支持摇一摇与清小果道具。',
    category: 'merge',
    tags: ['物理合成', '双机实时对战', '好友挑战码'],
    entryUrl: '/games-static/fruit-merge/index.html',
    aspectRatio: '9/16',
    status: 'available',
    controlsHint: '滑动瞄准松手下落 · 同级合成升级 · 双机对战连合可向对方手机投放捣蛋果',
    version: 'v2',
    modes: ['solo', 'duel-online', 'duel-seed'],
    supportsMultiplayer: true,
    duelDescription: '两台手机各自全屏操作，共享同一水果掉落序列；实时同步比分并向对手手机抛掷捣蛋果，亦支持同种子挑战码 PK。',
    themeColor: '#fff3d6',
    progressStorageKey: 'fruit_merge_best_score',
    progressUnit: 'score',
  },
  {
    id: 'sheep-stack',
    slug: 'sheep-stack',
    title: '羊羊叠叠乐',
    subtitle: '找出三张同款，清空牌堆',
    description:
      '从层层叠压的牧场方块中挑出亮面卡牌送入卡槽，凑齐 3 张同款秒速爆消，善用移出、撤回与洗牌杀出重围。',
    category: 'puzzle',
    tags: ['堆叠三消', '双机实时竞速', '好友挑战码'],
    entryUrl: '/games-static/sheep-stack/index.html',
    aspectRatio: '9/16',
    status: 'available',
    controlsHint: '点亮面牌入槽 · 3 张同款自动消除 · 移出3张/撤回/洗牌三大经典道具',
    version: 'v2',
    modes: ['solo', 'duel-online', 'duel-seed'],
    supportsMultiplayer: true,
    duelDescription: '两台手机各自全屏镜像牌堆竞速消消乐，实时同步清盘进度并在连消时向对手手机释放云雾干扰，亦支持同局镜像挑战码。',
    themeColor: '#c7f0a3',
    progressStorageKey: 'sheep_stack_highest_lvl',
    progressUnit: 'level',
  },
  {
    id: 'neon-air-hockey',
    slug: 'neon-air-hockey',
    title: '霓虹冰球大作战',
    subtitle: '拖动球拍，先得 7 分获胜',
    description:
      '两台手机实时联机各守己方球门！真实弹射物理、拖尾火花与随机狂欢道具，先攻入 7 球加冕球王。',
    category: 'arcade',
    tags: ['双机实时联机', '霓虹物理', '极速竞技'],
    entryUrl: '/games-static/neon-air-hockey/index.html',
    aspectRatio: '9/16',
    status: 'available',
    controlsHint: '在己方手机下方拖动球拍击球（电脑支持 WASD/鼠标） · 单人可挑战三档 AI',
    version: 'v2',
    modes: ['solo', 'duel-online'],
    supportsMultiplayer: true,
    duelDescription: '两台手机各自操作己方半场实时联机对决，自动翻转视角各守下方球门，支持低延迟直连与随机狂欢道具。',
    themeColor: '#0b1020',
    progressStorageKey: 'neon_hockey_best_wins',
    progressUnit: 'wins',
  },
] as const

export function getMinigameBySlug(slug: string): MinigameConfig | undefined {
  return MINIGAMES.find((game) => game.slug === slug)
}

export function getAvailableMinigames(): readonly MinigameConfig[] {
  return MINIGAMES.filter((game) => game.status === 'available')
}

export function getMultiplayerMinigames(): readonly MinigameConfig[] {
  return MINIGAMES.filter((game) => game.status === 'available' && game.supportsMultiplayer)
}
