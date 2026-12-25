/** 会话状态，启动时检查 Cookie 是否有效。 */
import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref } from 'vue'
import { ApiError, SESSION_EXPIRED_EVENT, api, invalidateSessionRequests } from '@/lib/api'
import { clearResourceCache } from '@/lib/resource-cache'
import { useAppearanceStore } from '@/stores/appearance'
import { useLedgerStore } from '@/stores/ledger'
import { hasOfflineSession, localDb } from '@/lib/offline-db'
import { offlineReady } from '@/lib/offline'

export type SessionStatus = 'unknown' | 'checking' | 'authenticated' | 'anonymous' | 'unavailable' | 'signing-out'

// 只用于拒绝访问。页面在 IDB 删除提交前关闭，或删除失败时，旧记录不能恢复授权。
const OFFLINE_REVOKED = 'shibei.offline-revoked'

function setOfflineRevoked(revoked: boolean): void {
  try {
    if (revoked) localStorage.setItem(OFFLINE_REVOKED, '1')
    else localStorage.removeItem(OFFLINE_REVOKED)
  } catch {
    // 浏览器禁用 localStorage 时仍须执行 IDB 撤销。
  }
}

function readAuthenticated(data: unknown): boolean {
  if (!data || typeof data !== 'object' || !('authenticated' in data) || typeof data.authenticated !== 'boolean') {
    throw new Error('Invalid authentication response')
  }
  return data.authenticated
}

export const useSessionStore = defineStore('session', () => {
  const status = ref<SessionStatus>('unknown')
  const errorMessage = ref<string | null>(null)
  const expired = ref(false)
  const authenticated = computed(() => status.value === 'authenticated')

  let inFlight: Promise<void> | null = null
  let generation = 0

  function storageFailed(): void {
    status.value = 'unavailable'
    errorMessage.value = '无法访问本机存储。请检查浏览器存储权限和剩余空间后重试。'
  }

  async function revoke(): Promise<void> {
    const mine = ++generation
    invalidateSessionRequests()
    setOfflineRevoked(true)
    status.value = 'anonymous'
    offlineReady.value = false
    useLedgerStore().reset()
    clearResourceCache()
    try {
      // 保留未同步账目，只撤销离线进入账簿的权限。
      await localDb.meta.delete('session')
    } catch {
      if (mine === generation) {
        status.value = 'unavailable'
        errorMessage.value = '无法清除本机登录状态。请检查浏览器存储权限后重试。'
      }
    }
  }

  async function check(mine: number): Promise<void> {
    let valid: boolean
    try {
      valid = readAuthenticated(await api.get<unknown>('/api/auth/session'))
    } catch (error) {
      if (mine !== generation) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) return revoke()
      if (error instanceof ApiError && error.isNetworkError) {
        const saved = !window.localStorage?.getItem(OFFLINE_REVOKED) && await hasOfflineSession()
        if (mine === generation) status.value = saved ? 'authenticated' : 'anonymous'
        return
      }
      status.value = 'unavailable'
      errorMessage.value = '暂时无法确认登录状态，请稍后重试。'
      return
    }
    if (mine !== generation) return
    if (!valid) return revoke()

    const allowed = await localDb.transaction('rw', localDb.meta, async () => {
      // 未能清除服务端 Cookie 的本机退出，在再次输入密钥前仍然有效。
      if (await localDb.meta.get('logout-pending')) return false
      if (!await hasOfflineSession() && mine === generation) {
        await localDb.meta.put({ key: 'session', value: crypto.randomUUID() })
      }
      return true
    })
    if (mine !== generation) return
    if (allowed) setOfflineRevoked(false)
    status.value = allowed ? 'authenticated' : 'anonymous'
  }

  function refresh(): Promise<void> {
    if (inFlight) return inFlight
    if (status.value === 'signing-out') return Promise.resolve()
    const mine = ++generation
    status.value = 'checking'
    expired.value = false
    errorMessage.value = null
    inFlight = check(mine).catch(() => {
      if (mine === generation) storageFailed()
    }).finally(() => { inFlight = null })
    return inFlight
  }

  async function login(key: string): Promise<boolean> {
    if (status.value !== 'anonymous') return false
    const mine = ++generation
    errorMessage.value = null
    try {
      const result = await api.post<unknown>('/api/auth/login', { key })
      if (!readAuthenticated(result)) throw new Error('Login was not confirmed')
    } catch (error) {
      if (mine !== generation) return false
      if (error instanceof ApiError && error.status === 401 && error.code === 'invalid_key') {
        errorMessage.value = error.message
      } else {
        status.value = 'unavailable'
        errorMessage.value = error instanceof ApiError ? error.message : '登录响应异常，请重新检查登录状态。'
      }
      return false
    }
    if (mine !== generation) return false
    invalidateSessionRequests()
    try {
      await localDb.transaction('rw', localDb.meta, async () => {
        await localDb.meta.delete('logout-pending')
        await localDb.meta.put({ key: 'session', value: crypto.randomUUID() })
      })
    } catch {
      if (mine === generation) storageFailed()
      return false
    }
    if (mine !== generation) return false
    setOfflineRevoked(false)
    expired.value = false
    status.value = 'authenticated'
    return true
  }

  async function logout(): Promise<void> {
    errorMessage.value = null
    // 先撤销本机访问，防止在途同步在退出后恢复私人数据。
    await localDb.transaction('rw', localDb.meta, localDb.outbox, async () => {
      if (await localDb.outbox.count() > 0) throw new ApiError(0, '还有账目未同步，请联网同步后再退出。')
      await localDb.meta.delete('session')
      await localDb.meta.put({ key: 'logout-pending', value: '1' })
    })
    generation++
    invalidateSessionRequests()
    expired.value = false
    status.value = 'signing-out'
    let signedOut = false
    try {
      signedOut = !readAuthenticated(await api.post<unknown>('/api/auth/logout'))
    } catch {
      // 仍清理本机账目，保留退出标记，避免联网时恢复旧 Cookie 会话。
    }
    offlineReady.value = false
    // 清空共享数据与个性化外观，避免重新登录后显示旧会话内容。
    useLedgerStore().reset()
    useAppearanceStore().reset()
    // 清除未加密的本地资源缓存，避免退出后泄露账目。
    clearResourceCache()
    try {
      await localDb.transaction('rw', localDb.tables, async () => {
        for (const table of localDb.tables) await table.clear()
        if (!signedOut) await localDb.meta.put({ key: 'logout-pending', value: '1' })
      })
    } catch {
      status.value = 'unavailable'
      errorMessage.value = '退出时无法清除本机账目，请检查浏览器存储权限。'
      return
    }
    status.value = 'anonymous'
    if (!signedOut) errorMessage.value = '已在本机退出。未能确认服务器退出，重新进入账簿需输入密钥。'
    try {
      localStorage.removeItem('shibei.device-member-id')
      localStorage.removeItem('shibei.recurring.checked-on')
    } catch { /* 禁用本地存储时仅清理内存与 IndexedDB。 */ }
  }

  function clearError(): void {
    errorMessage.value = null
  }

  function handleExpired(): void {
    if (status.value !== 'authenticated' && status.value !== 'checking') return
    expired.value = true
    void revoke()
  }

  window.addEventListener(SESSION_EXPIRED_EVENT, handleExpired)
  onScopeDispose(() => {
    generation++
    window.removeEventListener(SESSION_EXPIRED_EVENT, handleExpired)
  })

  return { status, expired, errorMessage, authenticated, refresh, login, logout, clearError, storageFailed }
})
