import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import MinigameSection from '@/components/settings/MinigameSection.vue'
import {
  MINIGAMES,
  getAvailableMinigames,
  getMinigameBySlug,
  getMultiplayerMinigames,
  isMinigameBridgeEvent,
} from '@/config/games'
import {
  buildMinigameEntryUrl,
  clearDuelHistory,
  decodeDuelChallenge,
  encodeDuelChallenge,
  loadDuelHistory,
  loadDuelPlayers,
  recordDuelMatch,
  saveDuelPlayers,
  summarizeDuelRecord,
} from '@/lib/game-duel'
import {
  GAME_ASSET_MANIFEST,
  resetPrefetchCacheForTest,
  scheduleIdleGamePrefetch,
} from '@/lib/game-prefetch'
import { useSessionStore } from '@/stores/session'
import { useGameDuelsStore } from '@/stores/game-duels'
import { useLedgerStore } from '@/stores/ledger'
import ArcadeView from '@/views/ArcadeView.vue'
import GamePlayView from '@/views/GamePlayView.vue'
import GamesView from '@/views/GamesView.vue'

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'overview', component: { template: '<div>overview</div>' } },
      { path: '/unlock', name: 'unlock', component: { template: '<div>unlock</div>' } },
      { path: '/games', name: 'games', component: GamesView },
      { path: '/games/:slug', name: 'game-play', component: GamePlayView },
    ],
  })
}

describe('小游戏配置注册表', () => {
  test('注册表包含电驴抢车位 3D 与三款双人热门小游戏，静态入口与前端路由无路径冲突', () => {
    const game = getMinigameBySlug('ebike-parking-jam')
    expect(game).toBeDefined()
    expect(game?.title).toBe('电驴抢车位 3D')
    expect(game?.entryUrl).toBe('/games-static/ebike-parking-jam/index.html')
    expect(game?.entryUrl.startsWith('/games-static/')).toBe(true)
    expect(game?.aspectRatio).toBe('9/16')
    expect(game?.status).toBe('available')
    expect(getAvailableMinigames().length).toBeGreaterThanOrEqual(4)
    expect(getMultiplayerMinigames().map((item) => item.slug)).toEqual([
      'fruit-merge',
      'sheep-stack',
      'neon-air-hockey',
    ])
    expect(MINIGAMES.every((item) => item.entryUrl.startsWith('/games-static/'))).toBe(true)
  })

  test('postMessage 桥接事件类型守卫正确校验来源与事件类型', () => {
    expect(
      isMinigameBridgeEvent({
        source: 'shibei-minigame',
        gameId: 'ebike-parking-jam',
        type: 'ready',
      }),
    ).toBe(true)
    expect(
      isMinigameBridgeEvent({
        source: 'shibei-minigame',
        gameId: 'fruit-merge',
        type: 'duel-finish',
        payload: { winner: 'p1', p1Score: 1200, p2Score: 900 },
      }),
    ).toBe(true)
    expect(
      isMinigameBridgeEvent({
        source: 'shibei-minigame',
        gameId: 'sheep-stack',
        type: 'duel-share',
        payload: { challengeCode: 'SB1.abc' },
      }),
    ).toBe(true)
    expect(
      isMinigameBridgeEvent({
        source: 'shibei-minigame',
        gameId: 'ebike-parking-jam',
        type: 'error',
        payload: { message: 'webgl failed' },
      }),
    ).toBe(true)
    expect(isMinigameBridgeEvent({ source: 'other', gameId: 'x', type: 'ready' })).toBe(false)
    expect(isMinigameBridgeEvent(null)).toBe(false)
  })
})

describe('双人对战工具与挑战码编解码', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  test('挑战码编解码往返一致，并支持从完整分享链接提取', () => {
    const token = encodeDuelChallenge({
      slug: 'fruit-merge',
      seed: 428913,
      challenger: '小贝',
      score: 1860,
      durationSec: 90,
      metric: 'score',
    })
    expect(token.startsWith('SB1.')).toBe(true)

    const parsedDirect = decodeDuelChallenge(token)
    expect(parsedDirect).toEqual({
      v: 1,
      slug: 'fruit-merge',
      seed: 428913,
      challenger: '小贝',
      score: 1860,
      durationSec: 90,
      metric: 'score',
    })

    const fromUrl = decodeDuelChallenge(
      `快来挑战我！https://example.com/games/fruit-merge?mode=duel-seed&challenge=${token}`,
    )
    expect(fromUrl?.seed).toBe(428913)
    expect(fromUrl?.challenger).toBe('小贝')
    expect(decodeDuelChallenge('invalid-code')).toBeNull()
  })

  test('本地双人昵称与战绩汇总正常读写并可清空', () => {
    expect(loadDuelPlayers()).toEqual({ p1: '红方', p2: '蓝方' })
    saveDuelPlayers({ p1: '阿明', p2: '小红' })
    expect(loadDuelPlayers()).toEqual({ p1: '阿明', p2: '小红' })

    recordDuelMatch({
      gameId: 'neon-air-hockey',
      gameTitle: '霓虹冰球大作战',
      mode: 'duel-local',
      p1Name: '阿明',
      p2Name: '小红',
      p1Score: 7,
      p2Score: 5,
      winner: 'p1',
    })
    recordDuelMatch({
      gameId: 'fruit-merge',
      gameTitle: '合成大西瓜 · 爆爽版',
      mode: 'duel-local',
      p1Name: '阿明',
      p2Name: '小红',
      p1Score: 800,
      p2Score: 950,
      winner: 'p2',
    })

    const history = loadDuelHistory()
    expect(history).toHaveLength(2)
    expect(summarizeDuelRecord(history)).toEqual({
      total: 2,
      p1Wins: 1,
      p2Wins: 1,
      draws: 0,
    })

    clearDuelHistory()
    expect(loadDuelHistory()).toHaveLength(0)
  })

  test('buildMinigameEntryUrl 单人默认保持原路径，双人模式携带参数', () => {
    const ebike = getMinigameBySlug('ebike-parking-jam')!
    const fruit = getMinigameBySlug('fruit-merge')!

    expect(buildMinigameEntryUrl(ebike, { mode: 'solo' })).toBe(
      '/games-static/ebike-parking-jam/index.html',
    )
    expect(
      buildMinigameEntryUrl(fruit, {
        mode: 'duel-online',
        players: { p1: '小拾', p2: '小贝' },
        duelId: 'duel-1',
        role: 'challenger',
      }),
    ).toContain('/games-static/fruit-merge/index.html?mode=duel-online&')
  })
})

describe('小游戏大厅、游玩壳层与设置入口', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useSessionStore().status = 'anonymous'
    window.localStorage.clear()
  })

  test('大厅页展示全部游戏卡片、双人对战筛选、战绩榜与挑战码入口', async () => {
    window.localStorage.setItem('ebike_highest_lvl', '4')
    window.localStorage.setItem('fruit_merge_best_score', '2400')
    recordDuelMatch({
      gameId: 'neon-air-hockey',
      gameTitle: '霓虹冰球大作战',
      mode: 'duel-local',
      p1Name: '红方',
      p2Name: '蓝方',
      p1Score: 7,
      p2Score: 4,
      winner: 'p1',
    })

    const router = makeRouter()
    await router.push('/games')
    await router.isReady()

    const wrapper = mount(GamesView, {
      global: { plugins: [router] },
    })

    expect(wrapper.text()).toContain('拾贝游乐厅')
    expect(wrapper.text()).toContain('电驴抢车位 3D')
    expect(wrapper.text()).toContain('合成大西瓜 · 爆爽版')
    expect(wrapper.text()).toContain('羊羊叠叠乐')
    expect(wrapper.text()).toContain('霓虹冰球大作战')
    expect(wrapper.text()).toContain('本机最高第 4 关')
    expect(wrapper.text()).toContain('本机最高 2400 分')
    expect(wrapper.text()).toContain('总战绩 1 : 0')
    expect(wrapper.text()).toContain('更多小游戏敬请期待')

    const playLink = wrapper.find('a[href="/games/ebike-parking-jam"]')
    expect(playLink.exists()).toBe(true)

    // 大厅不再把单手机分屏「同屏双人」作为入口，访客态提供跨设备挑战码或双机联机引导
    expect(wrapper.find('a[href="/games/neon-air-hockey?mode=duel-local"]').exists()).toBe(false)
    expect(wrapper.find('a[href="/games/fruit-merge?mode=duel-seed"]').exists()).toBe(true)

    // 筛选「双人对战」后只显示支持双人对战的 3 款游戏
    const tabs = wrapper.findAll('[role="tab"]')
    await tabs[1]!.trigger('click')
    expect(wrapper.findAll('[data-minigame-card]')).toHaveLength(3)
    expect(wrapper.text()).not.toContain('电驴抢车位 3D')

    // 粘贴合法挑战码点击应战后跳转到对应游戏同种子 PK 模式
    const code = encodeDuelChallenge({
      slug: 'sheep-stack',
      seed: 901234,
      challenger: '朋友',
      score: 52,
      metric: 'time',
    })
    await wrapper.find('#duel-challenge-input').setValue(code)
    const acceptBtn = wrapper.findAll('button').find((btn) => btn.text().trim() === '应战')
    expect(acceptBtn).toBeDefined()
    await acceptBtn!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('game-play')
    expect(router.currentRoute.value.params.slug).toBe('sheep-stack')
    expect(router.currentRoute.value.query.mode).toBe('duel-seed')
    expect(router.currentRoute.value.query.challenge).toBe(code)
  })

  test('预备电驴后进入同一场景，收到 ready 再揭开遮罩；重开不再依赖旧预备态，返回大厅释放原场景', async () => {
    const router = makeRouter()
    await router.push('/games')
    const wrapper = mount(ArcadeView, { global: { plugins: [router] } })
    wrapper.getComponent(GamesView).vm.$emit('prepareEbike')
    await flushPromises()
    const frame = wrapper.get('iframe')
    expect(frame.attributes('data-preparing')).toBeDefined()
    const src = frame.attributes('src')
    expect(src).toBe('/games-static/ebike-parking-jam/index.html')
    await frame.trigger('load')
    await router.push('/games/ebike-parking-jam')
    expect(wrapper.get('iframe').element).toBe(frame.element)
    expect(frame.attributes('src')).toBe(src)
    expect(frame.attributes('data-preparing')).toBeUndefined()
    expect(wrapper.find('[role="status"]').exists()).toBe(true)
    window.dispatchEvent(new MessageEvent('message', {
      origin: window.location.origin,
      source: (wrapper.get('iframe').element as HTMLIFrameElement).contentWindow,
      data: { source: 'shibei-minigame', gameId: 'ebike-parking-jam', type: 'ready' },
    }))
    await flushPromises()
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    await wrapper.find('button[aria-label="刷新重开"]').trigger('click')
    expect(wrapper.find('[role="status"]').exists()).toBe(true)
    await wrapper.get('iframe').trigger('load')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    await router.push('/games')
    expect(wrapper.find('iframe').exists()).toBe(false)
    wrapper.unmount()
  })

  test('预备阶段发生初始化错误时立即释放隐藏 iframe，点击进入不再卡死遮罩', async () => {
    const router = makeRouter()
    await router.push('/games')
    const wrapper = mount(ArcadeView, { global: { plugins: [router] } })
    wrapper.getComponent(GamesView).vm.$emit('prepareEbike')
    await flushPromises()
    expect(wrapper.find('iframe').exists()).toBe(true)
    window.dispatchEvent(new MessageEvent('message', {
      origin: window.location.origin,
      source: (wrapper.get('iframe').element as HTMLIFrameElement).contentWindow,
      data: { source: 'shibei-minigame', gameId: 'ebike-parking-jam', type: 'error' },
    }))
    await flushPromises()
    expect(wrapper.find('iframe').exists()).toBe(false)
    await router.push('/games/ebike-parking-jam')
    await flushPromises()
    const freshFrame = wrapper.get('iframe')
    await freshFrame.trigger('load')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    wrapper.unmount()
  })

  test('大厅空闲预取先取轻量游戏，无 navigator.connection（如 iOS Safari）时仍可预取 3D 静态包且不建隐藏 iframe', () => {
    vi.useFakeTimers()
    resetPrefetchCacheForTest()
    document.head.querySelectorAll('link[rel="prefetch"]').forEach((el) => el.remove())
    const origConn = Object.getOwnPropertyDescriptor(navigator, 'connection')
    Object.defineProperty(navigator, 'connection', { configurable: true, value: undefined })
    try {
      const cancel = scheduleIdleGamePrefetch()
      expect(document.head.querySelectorAll('link[rel="prefetch"]')).toHaveLength(0)
      vi.advanceTimersByTime(350)
      const hrefs = [...document.head.querySelectorAll('link[rel="prefetch"]')].map((el) =>
        el.getAttribute('href'),
      )
      expect(hrefs[0]).toBe(GAME_ASSET_MANIFEST['fruit-merge']![0])
      expect(hrefs).toContain('/games-static/ebike-parking-jam/lib/three.min.js')
      cancel?.()
    } finally {
      if (origConn) Object.defineProperty(navigator, 'connection', origConn)
      else Reflect.deleteProperty(navigator, 'connection')
      document.head.querySelectorAll('link[rel="prefetch"]').forEach((el) => el.remove())
      vi.useRealTimers()
    }
  })

  test('公开战局先显示游戏，登录后才查战局，失效后停止轮询', async () => {
    const session = useSessionStore()
    session.status = 'checking'
    const fetchDuel = vi.spyOn(useGameDuelsStore(), 'fetchDuel').mockResolvedValue(null)
    vi.spyOn(useLedgerStore(), 'ensure').mockResolvedValue(undefined)
    const router = makeRouter()
    await router.push('/games/fruit-merge?duelId=test')
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const wrapper = mount(GamePlayView, { global: { plugins: [router] } })
    try {
      expect(wrapper.get('iframe').attributes('src')).toBe('/games-static/fruit-merge/index.html')
      await vi.advanceTimersByTimeAsync(6000)
      expect(fetchDuel).not.toHaveBeenCalled()
      session.status = 'authenticated'
      await flushPromises()
      expect(fetchDuel).toHaveBeenCalledWith('test')
      session.status = 'anonymous'
      await flushPromises()
      await vi.advanceTimersByTimeAsync(6000)
      expect(fetchDuel).toHaveBeenCalledTimes(1)
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })

  test('游玩页挂载同源 iframe 并支持加载完成、重开与沉浸全屏', async () => {
    const router = makeRouter()
    await router.push('/games/ebike-parking-jam')
    await router.isReady()

    const wrapper = mount(GamePlayView, {
      global: { plugins: [router] },
    })

    const iframe = wrapper.find('iframe')
    expect(iframe.exists()).toBe(true)
    expect(iframe.attributes('src')).toBe('/games-static/ebike-parking-jam/index.html')
    expect(iframe.attributes('sandbox')).toContain('allow-scripts')
    expect(iframe.attributes('sandbox')).toContain('allow-same-origin')
    expect(wrapper.find('[role="status"]').exists()).toBe(true)

    await iframe.trigger('load')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)

    await wrapper.find('button[aria-label="刷新重开"]').trigger('click')
    expect(wrapper.find('[role="status"]').exists()).toBe(true)

    // 不支持原生 Fullscreen API（如 iOS Safari / PWA）时，全屏按钮仍可见并可切换沉浸全屏
    const enterFullscreen = wrapper.find('button[aria-label="全屏游玩"]')
    expect(enterFullscreen.exists()).toBe(true)
    await enterFullscreen.trigger('click')
    expect(wrapper.find('header').exists()).toBe(false)

    const exitFullscreen = wrapper.find('button[aria-label="退出全屏"]')
    expect(exitFullscreen.exists()).toBe(true)
    await exitFullscreen.trigger('click')
    expect(wrapper.find('header').exists()).toBe(true)
  })

  test('多人游戏游玩页支持跨设备模式并接收 duel-finish 战绩桥接事件', async () => {
    const router = makeRouter()
    await router.push('/games/fruit-merge?mode=duel-seed')
    await router.isReady()

    const wrapper = mount(GamePlayView, {
      global: { plugins: [router] },
    })

    const iframe = wrapper.find('iframe')
    expect(iframe.attributes('src')).toContain('/games-static/fruit-merge/index.html?mode=duel-seed')

    window.dispatchEvent(
      new MessageEvent('message', {
        origin: window.location.origin,
        source: (iframe.element as HTMLIFrameElement).contentWindow,
        data: {
          source: 'shibei-minigame',
          gameId: 'fruit-merge',
          type: 'duel-finish',
          payload: {
            mode: 'duel-seed',
            p1Name: '红方',
            p2Name: '蓝方',
            p1Score: 1520,
            p2Score: 1180,
            winner: 'p1',
          },
        },
      }),
    )

    const saved = loadDuelHistory()
    expect(saved).toHaveLength(1)
    expect(saved[0]?.gameId).toBe('fruit-merge')
    expect(saved[0]?.mode).toBe('duel-seed')
    expect(saved[0]?.winner).toBe('p1')
    expect(saved[0]?.p1Score).toBe(1520)

    wrapper.unmount()
  })

  test('未知游戏 slug 展示友好兜底与返回大厅入口', async () => {
    const router = makeRouter()
    await router.push('/games/unknown-game')
    await router.isReady()

    const wrapper = mount(GamePlayView, {
      global: { plugins: [router] },
    })

    expect(wrapper.find('iframe').exists()).toBe(false)
    expect(wrapper.text()).toContain('这款小游戏不存在或尚未上线')
    expect(wrapper.find('a[href="/games"]').exists()).toBe(true)
  })

  test('设置页小游戏入口点击跳转到 /games', async () => {
    const router = makeRouter()
    const pushSpy = vi.spyOn(router, 'push')

    const wrapper = mount(MinigameSection, {
      global: { plugins: [router] },
    })

    expect(wrapper.text()).toContain('拾贝游乐厅')
    expect(wrapper.text()).toContain('双人对战')
    await wrapper.find('button').trigger('click')
    expect(pushSpy).toHaveBeenCalledWith({ name: 'games' })
  })
})
