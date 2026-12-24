<script setup lang="ts">
import { liveQuery } from 'dexie'
import { computed, onMounted, onScopeDispose, watch } from 'vue'
import { localDb } from '@/lib/offline-db'
import { offlineReady, online, pendingCount, syncError, syncing, syncOffline } from '@/lib/offline'
import { useLedgerStore } from '@/stores/ledger'
import { useSessionStore } from '@/stores/session'
import { useRouter } from 'vue-router'

const ledger = useLedgerStore()
const session = useSessionStore()
const router = useRouter()
watch(() => session.status, (status) => {
  if (status === 'anonymous') void router.replace({ name: 'unlock' })
})
const label = computed(() => syncing.value ? '正在同步' : !online.value
  ? !offlineReady.value ? '离线 · 请先联网同步' : pendingCount.value ? `离线 · ${pendingCount.value} 笔待同步` : '离线 · 可查看和记账'
  : syncError.value ? pendingCount.value ? `${pendingCount.value} 笔待同步` : '同步未完成'
    : pendingCount.value ? `${pendingCount.value} 笔待同步` : '')
let initialized = false
let prevPending = -1
let prevReady: string | undefined

const subscription = liveQuery(async () => ({
  pending: new Set((await localDb.outbox.toArray()).map((change) => change.id)).size,
  ready: (await localDb.meta.get('ready'))?.value,
})).subscribe({ next: (state) => {
  const changed = state.pending !== prevPending || state.ready !== prevReady
  prevPending = state.pending
  prevReady = state.ready
  pendingCount.value = state.pending
  offlineReady.value = Boolean(state.ready)
  // 忽略 sync-lock 等无关 meta 变更引起的重复广播，避免无意义的全页重载风暴。
  if (!initialized) {
    initialized = true
    void ledger.ensure()
    return
  }
  if (!changed) return
  ledger.touch()
  void ledger.refresh()
}, error: () => { syncError.value = '无法访问本机存储。' } })

let lastPull = 0
async function refresh() {
  online.value = navigator.onLine
  if (online.value && session.authenticated) {
    await syncOffline()
    lastPull = Date.now()
  }
}
const visible = () => { if (document.visibilityState === 'visible') void refresh() }
window.addEventListener('online', refresh)
window.addEventListener('offline', refresh)
document.addEventListener('visibilitychange', visible)
const timer = window.setInterval(() => {
  if (document.visibilityState === 'visible' && (pendingCount.value > 0 || syncError.value || Date.now() - lastPull >= 300_000)) void refresh()
}, 30_000)
onMounted(() => { void refresh(); void navigator.storage?.persist?.() })
onScopeDispose(() => {
  subscription.unsubscribe()
  window.removeEventListener('online', refresh)
  window.removeEventListener('offline', refresh)
  document.removeEventListener('visibilitychange', visible)
  window.clearInterval(timer)
})
</script>

<template>
  <aside v-if="label" class="counter-ink-soft mx-auto flex max-w-[25rem] flex-wrap items-center justify-between gap-3 px-5 pt-3 text-xs text-ink-soft" role="status" aria-live="polite">
    <span :title="syncError ?? undefined">{{ label }}</span>
    <button v-if="online && !syncing" type="button" class="shrink-0 underline underline-offset-4" @click="refresh">重试同步</button>
    <details v-if="syncError && online && !syncing" class="w-full">
      <summary class="cursor-pointer">查看原因</summary>
      <p class="pt-2 leading-relaxed">{{ syncError }}</p>
    </details>
  </aside>
</template>
