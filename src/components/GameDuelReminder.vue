<script setup lang="ts">
/**
 * 全局双人对战邀请提醒弹窗：
 * 1. 当另一位记账成员向本机成员发起挑战时，在任意页面立即弹出醒目战书提醒，点击「立即应战」直接进入开局。
 * 2. 当本机成员发出的挑战被对方应战时，本机同步弹出提示并自动跳入对应游戏立即开打。
 */
import { Swords, X } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import ReceiptPaper from '@/components/receipt/ReceiptPaper.vue'
import ReceiptRule from '@/components/receipt/ReceiptRule.vue'
import { Button } from '@/components/ui/button'
import { getMinigameBySlug } from '@/config/games'
import { useGameDuelsStore } from '@/stores/game-duels'
import { useLedgerStore } from '@/stores/ledger'
import { useSessionStore } from '@/stores/session'

const route = useRoute()
const router = useRouter()
const session = useSessionStore()
const ledger = useLedgerStore()
const duels = useGameDuelsStore()

const responding = ref(false)

const currentDuelIdInRoute = computed(() =>
  typeof route.query.duelId === 'string' ? route.query.duelId : null,
)

const activeInvite = computed(() => {
  const invite = duels.pendingReminder
  if (!invite) return null
  // 如果当前已经在这一局游戏里，则不再重复弹窗
  if (route.name === 'game-play' && currentDuelIdInRoute.value === invite.id) return null
  return invite
})

const inviteGame = computed(() =>
  activeInvite.value ? getMinigameBySlug(activeInvite.value.gameSlug) ?? null : null,
)

const inviteModeLabel = computed(() => {
  if (!activeInvite.value) return ''
  return activeInvite.value.mode === 'duel-local' ? '同屏面对面双人对战' : '跨设备同种子双人 PK'
})

async function handleAccept(): Promise<void> {
  const invite = activeInvite.value
  if (!invite || responding.value) return
  responding.value = true
  try {
    const accepted = await duels.acceptChallenge(invite.id)
    toast.success(`已接受 ${accepted.challengerName} 的挑战，马上开局！`)
    await router.push({
      name: 'game-play',
      params: { slug: accepted.gameSlug },
      query: { mode: accepted.mode, duelId: accepted.id },
    })
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '应战失败，挑战可能已过期')
    void duels.refresh(true)
  } finally {
    responding.value = false
  }
}

async function handleDecline(): Promise<void> {
  const invite = activeInvite.value
  if (!invite || responding.value) return
  responding.value = true
  try {
    await duels.declineChallenge(invite.id)
    toast.info(`已谢绝 ${invite.challengerName} 的对战邀请`)
  } finally {
    responding.value = false
  }
}

// 登录后自动开启轻量轮询，退出时清理；若直接访问公开路由且会话尚未检查，则静默刷新一次会话状态。
watch(
  () => [session.status, session.authenticated, ledger.deviceMemberId] as const,
  ([status, authed]) => {
    if (status === 'unknown') {
      void session.refresh()
      return
    }
    if (authed) {
      duels.startPolling()
      void duels.refresh(true)
    } else if (status === 'anonymous') {
      duels.reset()
    }
  },
  { immediate: true },
)

// 监听：我方发起的挑战被对方应战 -> 自动直接开局！
watch(
  () => duels.readyToLaunchDuel,
  (launched) => {
    if (!launched) return
    const target = duels.consumeReadyToLaunch()
    if (!target) return
    if (route.name === 'game-play' && currentDuelIdInRoute.value === target.id) return
    toast.success(`${target.opponentName} 已应战，正在进入对战！`)
    void router.push({
      name: 'game-play',
      params: { slug: target.gameSlug },
      query: { mode: target.mode, duelId: target.id },
    })
  },
)

onBeforeUnmount(() => {
  duels.stopPolling()
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="activeInvite"
      class="fixed inset-0 z-[70] flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="duel-reminder-title"
      data-duel-reminder
    >
      <div class="w-full max-w-[22.5rem]">
        <ReceiptPaper>
          <div class="flex items-start justify-between gap-2">
            <div class="inline-flex items-center gap-1.5 border border-ink bg-ink px-2 py-0.5 font-mono text-[0.6875rem] text-paper">
              <Swords :size="12" aria-hidden="true" />
              <span>收到双人对战战书</span>
            </div>
            <button
              type="button"
              class="inline-flex size-7 items-center justify-center text-ink-faint transition-colors hover:text-ink"
              aria-label="暂不应战"
              :disabled="responding"
              @click="handleDecline"
            >
              <X :size="16" aria-hidden="true" />
            </button>
          </div>

          <h2
            id="duel-reminder-title"
            class="mt-3 font-mono text-[1.0625rem] leading-snug font-semibold text-ink"
          >
            {{ activeInvite.challengerName }} 向你发起挑战！
          </h2>

          <p class="mt-1 text-[0.8125rem] text-ink-soft">
            对战项目：<strong class="font-medium text-ink">{{ inviteGame?.title ?? activeInvite.gameSlug }}</strong>
          </p>
          <p class="machine mt-1">
            {{ inviteModeLabel }} · 对阵 {{ activeInvite.challengerName }} VS {{ activeInvite.opponentName }}
          </p>

          <div class="mt-3">
            <ReceiptRule variant="perf" />
          </div>

          <p class="pt-3 text-[0.75rem] leading-relaxed text-ink-soft">
            点击应战后将直接进入游戏开局，双方同步计分并记入双人账簿游乐战绩榜。
          </p>

          <div class="mt-4 grid grid-cols-1 gap-2">
            <Button
              type="button"
              size="lg"
              class="w-full"
              :disabled="responding"
              data-duel-accept
              @click="handleAccept"
            >
              <Swords :size="15" :stroke-width="2" aria-hidden="true" />
              <span>{{ responding ? '正在开局…' : '立即应战 · 直接开始' }}</span>
            </Button>
            <Button
              type="button"
              size="default"
              variant="outline"
              class="w-full"
              :disabled="responding"
              data-duel-decline
              @click="handleDecline"
            >
              暂不应战
            </Button>
          </div>
        </ReceiptPaper>
      </div>
    </div>
  </Teleport>
</template>
