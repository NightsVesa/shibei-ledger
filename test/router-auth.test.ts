// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryHistory, type Router } from 'vue-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api, ApiError, SESSION_EXPIRED_EVENT } from '@/lib/api'
import { localDb } from '@/lib/offline-db'
import { offlineReady } from '@/lib/offline'
import { createLedgerRouter } from '@/router'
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
  let pinia: Pinia
  let router: Router

  beforeEach(async () => {
    vi.stubGlobal('__APP_VERSION__', '0.1.0-test')
    pinia = createPinia()
    setActivePinia(pinia)
    router = createLedgerRouter(createMemoryHistory())
    vi.resetAllMocks()
    offlineReady.value = true
    await localDb.transaction('rw', localDb.tables, async () => {
      for (const table of localDb.tables) await table.clear()
      await localDb.meta.put({ key: 'ready', value: '2026-12-25T00:00:00Z' })
    })
    await router.push('/games')
    await router.isReady()
  })

  afterEach(() => {
    disposePinia(pinia)
    offlineReady.value = false
    localStorage.removeItem('shibei.offline-revoked')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  test('会话检查进行中（checking）进入首页时等待检查完成，已登录不得被踢到密钥页', async () => {
    const req = deferred<{ authenticated: boolean }>()
    vi.mocked(api.get).mockReturnValueOnce(req.promise)

    const session = useSessionStore()
    // 模拟守卫运行前已存在的检查，真实挂载另由浏览器测试覆盖。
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

  test.each(['/games', '/games/fruit-merge'])('公开路由 %s 不等待会话结果', async path => {
    const req = deferred<{ authenticated: boolean }>()
    vi.mocked(api.get).mockReturnValueOnce(req.promise)
    const check = useSessionStore().refresh()
    await router.push('/games/sheep-stack')
    await router.push(path)
    expect(router.currentRoute.value.fullPath).toBe(path)
    expect(useSessionStore().status).toBe('checking')
    req.resolve({ authenticated: false })
    await check
  })

  test.each([['/ledger', false], ['/unlock', true]] as const)('等待中的 %s 不得覆盖后来进入的游戏', async (path, authenticated) => {
    const req = deferred<{ authenticated: boolean }>()
    vi.mocked(api.get).mockReturnValueOnce(req.promise)
    const pending = router.push(path)
    await flushPromises()
    expect(useSessionStore().status).toBe('checking')
    await router.push('/games/fruit-merge')
    req.resolve({ authenticated })
    await pending
    expect(router.currentRoute.value.fullPath).toBe('/games/fruit-merge')
  })

  test.each([
    ['/ledger?month=2026-12#day', '/ledger?month=2026-12#day'],
    ['/unlock?next=/ledger', '/'],
    ['//example.org', '/'],
    ['/\\example.org', '/'],
  ])('已登录访问密钥页时校验 next %s', async (next, expected) => {
    vi.mocked(api.get).mockResolvedValue({ authenticated: true })
    await router.push({ name: 'unlock', query: { next } })
    expect(router.currentRoute.value.fullPath).toBe(expected)
  })

  test('首次同步失效时拦截，保留原路径、查询和片段', async () => {
    offlineReady.value = false
    await localDb.meta.delete('ready')
    vi.mocked(api.get).mockImplementation(async path => {
      if (path === '/api/auth/session') return { authenticated: true }
      if (path === '/api/offline') {
        window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT))
        throw new ApiError(401, '会话失效', 'unauthorized')
      }
      return {}
    })
    const next = '/ledger?month=2026-12#day'
    await router.push(next)
    expect(api.get).toHaveBeenCalledWith('/api/offline')
    expect(router.currentRoute.value.name).toBe('unlock')
    expect(router.currentRoute.value.query.next).toBe(next)
    expect(await localDb.meta.get('session')).toBeUndefined()
  })

  test.each([401, 403])('会话接口返回 %i 后断网重开也不得放行', async status => {
    await localDb.meta.put({ key: 'session', value: 'old' })
    vi.mocked(api.get).mockRejectedValueOnce(new ApiError(status, '拒绝访问'))
    await router.push('/ledger')
    expect(router.currentRoute.value.name).toBe('unlock')
    expect(await localDb.meta.get('session')).toBeUndefined()
    vi.mocked(api.get).mockRejectedValueOnce(new ApiError(0, '断网'))
    await useSessionStore().refresh()
    expect(useSessionStore().authenticated).toBe(false)
  })

  test('在途检查不能覆盖已经收到的失效通知', async () => {
    const req = deferred<{ authenticated: boolean }>()
    vi.mocked(api.get).mockReturnValueOnce(req.promise)
    const session = useSessionStore()
    const check = session.refresh()
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT))
    req.resolve({ authenticated: true })
    await check
    expect(session.status).toBe('anonymous')
    expect(await localDb.meta.get('session')).toBeUndefined()
  })

  test('服务器拒绝后即使删除离线标记失败，断网重开也不能复用旧授权', async () => {
    await localDb.meta.put({ key: 'session', value: 'old' })
    vi.spyOn(localDb.meta, 'delete').mockRejectedValueOnce(new Error('Storage unavailable'))
    vi.mocked(api.get).mockRejectedValueOnce(new ApiError(403, '拒绝访问'))
      .mockRejectedValueOnce(new ApiError(0, '断网'))
    await useSessionStore().refresh()
    expect(useSessionStore().status).toBe('unavailable')
    expect(await localDb.meta.get('session')).toBeDefined()
    disposePinia(pinia)
    pinia = createPinia()
    setActivePinia(pinia)
    const reopened = useSessionStore()
    await reopened.refresh()
    expect(reopened.authenticated).toBe(false)
    vi.mocked(api.post).mockResolvedValue({ authenticated: true })
    expect(await reopened.login('test')).toBe(true)
    vi.mocked(api.get).mockRejectedValueOnce(new ApiError(0, '断网'))
    await reopened.refresh()
    expect(reopened.authenticated).toBe(true)
  })

  test('检查和登录成功后本机写入失败均应提示存储故障', async () => {
    const session = useSessionStore()
    vi.spyOn(localDb.meta, 'put').mockRejectedValue(new Error('QuotaExceededError'))
    vi.mocked(api.get).mockResolvedValue({ authenticated: true })
    await router.push('/ledger')
    expect(session.status).toBe('unavailable')
    expect(session.errorMessage).toContain('本机存储')
    expect(router.currentRoute.value.name).not.toBe('unlock')
    session.status = 'anonymous'
    vi.mocked(api.post).mockResolvedValue({ authenticated: true })
    expect(await session.login('test')).toBe(false)
    expect(session.status).toBe('unavailable')
    expect(session.errorMessage).toContain('本机存储')
  })

  test('服务异常和非布尔响应不能授予访问权，也不能冒充密钥错误', async () => {
    const session = useSessionStore()
    await localDb.meta.put({ key: 'session', value: 'old' })
    vi.mocked(api.get).mockRejectedValueOnce(new ApiError(503, '服务异常'))
      .mockResolvedValueOnce({ authenticated: 'false' })
    await session.refresh()
    expect(session.status).toBe('unavailable')
    await session.refresh()
    expect(session.status).toBe('unavailable')
    await localDb.meta.delete('session')
    session.status = 'anonymous'
    vi.mocked(api.post).mockResolvedValueOnce(undefined)
    expect(await session.login('test')).toBe(false)
    expect(await localDb.meta.get('session')).toBeUndefined()
  })

  test('本机退出时若服务器不可达，旧 Cookie 不得自动恢复登录', async () => {
    const session = useSessionStore()
    vi.mocked(api.get).mockResolvedValue({ authenticated: true })
    await session.refresh()
    vi.mocked(api.post).mockRejectedValueOnce(new ApiError(0, '断网'))
    await session.logout()
    await session.refresh()
    expect(session.authenticated).toBe(false)
    expect(await localDb.meta.get('session')).toBeUndefined()
    vi.mocked(api.post).mockResolvedValue({ authenticated: true })
    expect(await session.login('test')).toBe(true)
    expect(await localDb.meta.get('logout-pending')).toBeUndefined()
  })
})
