import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import MinigameSection from '@/components/settings/MinigameSection.vue'
import {
  MINIGAMES,
  getAvailableMinigames,
  getMinigameBySlug,
  isMinigameBridgeEvent,
} from '@/config/games'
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
  test('注册表包含电驴抢车位 3D 且静态入口与前端路由无路径冲突', () => {
    const game = getMinigameBySlug('ebike-parking-jam')
    expect(game).toBeDefined()
    expect(game?.title).toBe('电驴抢车位 3D')
    expect(game?.entryUrl).toBe('/games-static/ebike-parking-jam/index.html')
    expect(game?.entryUrl.startsWith('/games-static/')).toBe(true)
    expect(game?.aspectRatio).toBe('9/16')
    expect(game?.status).toBe('available')
    expect(getAvailableMinigames().length).toBeGreaterThanOrEqual(1)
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
    expect(isMinigameBridgeEvent({ source: 'other', gameId: 'x', type: 'ready' })).toBe(false)
    expect(isMinigameBridgeEvent(null)).toBe(false)
  })
})

describe('小游戏大厅、游玩壳层与设置入口', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.localStorage.clear()
  })

  test('大厅页展示游戏卡片、本机进度与扩展占位，并链接到游玩页', async () => {
    window.localStorage.setItem('ebike_highest_lvl', '4')
    const router = makeRouter()
    await router.push('/games')
    await router.isReady()

    const wrapper = mount(GamesView, {
      global: { plugins: [router] },
    })

    expect(wrapper.text()).toContain('拾贝游乐厅')
    expect(wrapper.text()).toContain('电驴抢车位 3D')
    expect(wrapper.text()).toContain('本机最高第 4 关')
    expect(wrapper.text()).toContain('更多小游戏敬请期待')

    const playLink = wrapper.find('a[href="/games/ebike-parking-jam"]')
    expect(playLink.exists()).toBe(true)
  })

  test('游玩页挂载同源 iframe 并支持加载完成与重开', async () => {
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
    await wrapper.find('button').trigger('click')
    expect(pushSpy).toHaveBeenCalledWith({ name: 'games' })
  })
})
