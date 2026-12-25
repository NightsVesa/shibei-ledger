import { createRouter, createWebHistory, type RouteRecordRaw, type RouterHistory } from 'vue-router'
import { returnPath, unlockLocation } from './access'
import AppShell from '@/components/AppShell.vue'
import { isChunkLoadError, recoverFromChunkError } from '@/lib/chunk-recovery'
import { localDb } from '@/lib/offline-db'
import { offlineReady, syncOffline } from '@/lib/offline'
import { useSessionStore } from '@/stores/session'
import ArcadeView from '@/views/ArcadeView.vue'
import LedgerView from '@/views/LedgerView.vue'
import OverviewView from '@/views/OverviewView.vue'
import SettingsView from '@/views/SettingsView.vue'
import StatsView from '@/views/StatsView.vue'
import SubscriptionsView from '@/views/SubscriptionsView.vue'
import UnlockView from '@/views/UnlockView.vue'

/**
 * 4 个主导航页面与外壳静态引入：PWA 预缓存本就拉取全量资源，
 * 避免后台 Service Worker 更新清理旧缓存时，已打开页面切页触发失效分包报错。
 */
const routes: RouteRecordRaw[] = [
  {
    path: '/unlock',
    name: 'unlock',
    component: UnlockView,
    meta: { public: true },
  },
  {
    path: '/games',
    name: 'games',
    component: ArcadeView,
    meta: { public: true },
  },
  {
    path: '/games/:slug',
    name: 'game-play',
    component: ArcadeView,
    meta: { public: true },
  },
  {
    path: '/',
    component: AppShell,
    children: [
      {
        path: '',
        name: 'overview',
        component: OverviewView,
      },
      {
        path: 'ledger',
        name: 'ledger',
        component: LedgerView,
      },
      {
        path: 'stats',
        name: 'stats',
        component: StatsView,
      },
      {
        path: 'settings',
        name: 'settings',
        component: SettingsView,
      },
      {
        path: 'subscriptions',
        name: 'subscriptions',
        component: SubscriptionsView,
      },
    ],
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: { name: 'overview' },
  },
]

export function createLedgerRouter(history: RouterHistory) {
  const router = createRouter({
    history,
    routes,
    scrollBehavior(_to, _from, savedPosition) {
      return savedPosition ?? { top: 0 }
    },
  })

  // 异步准备后先让 Router 取消过期导航，避免旧守卫的重定向覆盖新页面。
  router.beforeEach(async (to) => {
    if (to.meta.public && to.name !== 'unlock') return

    const session = useSessionStore()
    if (session.status === 'unknown' || session.status === 'checking') await session.refresh()
    if (to.meta.public || !session.authenticated || offlineReady.value) return

    try {
      offlineReady.value = Boolean(await localDb.meta.get('ready'))
    } catch {
      if (session.authenticated) session.storageFailed()
      return
    }
    if (offlineReady.value || !session.authenticated) return
    // 设置页展示运行状态与退出入口，不应被首次离线同步阻塞。
    if (to.name === 'settings') void syncOffline()
    else await syncOffline()
  })

  // 同步期间也可能收到 401，此时 AppShell 尚未挂载。
  router.beforeResolve((to) => {
    if (to.meta.public && to.name !== 'unlock') return
    const session = useSessionStore()
    if (to.name === 'unlock') {
      if (session.authenticated) return returnPath(router, to.query.next)
      return
    }
    if (!session.authenticated && session.status !== 'unavailable') return unlockLocation(to.fullPath)
  })

  router.onError((error, to) => {
    if (isChunkLoadError(error)) {
      recoverFromChunkError(to.fullPath)
    }
  })
  return router
}

export const router = createLedgerRouter(createWebHistory())
