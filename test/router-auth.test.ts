// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api } from '@/lib/api'
import { localDb } from '@/lib/offline-db'
import { offlineReady } from '@/lib/offline'
import { router } from '@/router'
import { useSessionStore } from '@/stores/session'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    api: {
      get: vi.fn(),
      post: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    },
  }
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('路由守卫与并发会话检查竞态', () => {
  beforeEach(async () => {
    vi.stubGlobal('__APP_VERSION__', '0.1.0-test')
    setActivePinia(createPinia())
    vi.clearAllMocks()
    offlineReady.value = true
    await localDb.transaction('rw', localDb.tables, async () => {
      for (const table of localDb.tables) await table.clear()
      await localDb.meta.put({ key: 'ready', value: '2026-12-25T00:00:00Z' })
    })
    await router.push('/games')
    await router.isReady()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  test('会话检查进行中（checking）进入首页时等待检查完成，已登录不得被踢到密钥页', async () => {
    const req = deferred<{ authenticated: boolean }>()
    vi.mocked(api.get).mockReturnValueOnce(req.promise)

    const session = useSessionStore()
    // 复现 App.vue -> GameDuelReminder 在路由守卫之前同步触发 session.refresh() 的时序
    const refreshPromise = session.refresh()
    expect(session.status).toBe('checking')

    const navPromise = router.push('/')
    await flushPromises()

    req.resolve({ authenticated: true })
    await Promise.all([refreshPromise, navPromise])

    expect(session.status).toBe('authenticated')
    expect(router.currentRoute.value.name).toBe('overview')
    expect(api.get).toHaveBeenCalledTimes(1)
    expect(api.get).toHaveBeenCalledWith('/api/auth/session')
  })

  test('会话检查进行中直接访问流水页时等待检查完成并留在流水页', async () => {
    const req = deferred<{ authenticated: boolean }>()
    vi.mocked(api.get).mockReturnValueOnce(req.promise)

    const session = useSessionStore()
    const refreshPromise = session.refresh()
    expect(session.status).toBe('checking')

    const navPromise = router.push('/ledger')
    await flushPromises()

    req.resolve({ authenticated: true })
    await Promise.all([refreshPromise, navPromise])

    expect(router.currentRoute.value.name).toBe('ledger')
    expect(api.get).toHaveBeenCalledTimes(1)
  })

  test('从公开小游戏页跳转密钥页时若会话正在检查且已登录，应直接进入账簿首页', async () => {
    const req = deferred<{ authenticated: boolean }>()
    vi.mocked(api.get).mockReturnValueOnce(req.promise)

    const session = useSessionStore()
    const refreshPromise = session.refresh()
    expect(session.status).toBe('checking')

    const navPromise = router.push('/unlock')
    await flushPromises()

    req.resolve({ authenticated: true })
    await Promise.all([refreshPromise, navPromise])

    expect(router.currentRoute.value.name).toBe('overview')
    expect(api.get).toHaveBeenCalledTimes(1)
  })

  test('会话检查进行中且服务端确认未登录时，正确跳转密钥页并保留 next 参数', async () => {
    const req = deferred<{ authenticated: boolean }>()
    vi.mocked(api.get).mockReturnValueOnce(req.promise)

    const session = useSessionStore()
    const refreshPromise = session.refresh()
    expect(session.status).toBe('checking')

    const navPromise = router.push('/ledger')
    await flushPromises()

    req.resolve({ authenticated: false })
    await Promise.all([refreshPromise, navPromise])

    expect(session.status).toBe('anonymous')
    expect(router.currentRoute.value.name).toBe('unlock')
    expect(router.currentRoute.value.query.next).toBe('/ledger')
    expect(api.get).toHaveBeenCalledTimes(1)
  })
})
