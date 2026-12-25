<script setup lang="ts">
/**
 * 全局双人对战邀请提醒弹窗：
 * 1. 当另一位记账成员向本机成员发起挑战时，在任意页面立即弹出醒目战书提醒，并播放轻提示音；点击「立即应战」直接进入开局。
 * 2. 若正在记账不便打断，可点击右上角收起为右上角悬浮角标，随时点开应战，不会误拒战书。
 * 3. 当本机成员发出的挑战被对方应战时，本机同步弹出提示并自动跳入对应游戏立即开打。
 */
import { BellRing, Swords, X } from '@lucide/vue'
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
const snoozedIds = ref<Set<string>>(new Set())
const alertedIds = new Set<string>()

const currentDuelIdInRoute = computed(() =>
  typeof route.query.duelId === 'string' ? route.query.duelId : null,
)

const candidateInvite = computed(() => {
  const invite = duels.pendingReminder
  if (!invite) return null
  if (route.name === 'game-play' && currentDuelIdInRoute.value === invite.id) return null
  return invite
})

const activeInvite = computed(() => {
  const invite = candidateInvite.value
  if (!invite || snoozedIds.value.has(invite.id)) return null
  return invite
})

const minimizedInvite = computed(() => {
  const invite = candidateInvite.value
  if (!invite || !snoozedIds.value.has(invite.id)) return null
  return invite
})

const inviteGame = computed(() =>
  candidateInvite.value ? getMinigameBySlug(candidateInvite.value.gameSlug) ?? null : null,
)

const inviteModeLabel = computed(() => {
  if (!candidateInvite.value) return ''
  if (candidateInvite.value.mode === 'duel-online') return '双机实时联机对战'
  if (candidateInvite.value.mode === 'duel-seed') return '跨设备同种子双人 PK'
  return '双人对战'
})

function playInviteChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    if (ctx.state === 'suspended') {
      void ctx.close()
      return
    }
    const now = ctx.currentTime
    const notes = [587.33, 880]
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(freq, now + idx * 0.1)
      gain.gain.setValueAtTime(0.0001, now + idx * 0.1)
      gain.gain.linearRampToValueAtTime(0.08, now + idx * 0.1 + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.1 + 0.22)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + idx * 0.1)
      osc.stop(now + idx * 0.1 + 0.24)
    })
    setTimeout(() => { void ctx.close() }, 500)
  } catch {
    // 浏览器未解锁音频或无痕受限时静默忽略
  }
}

function handleSnooze(): void {
  const invite = activeInvite.value
  if (!invite) return
  const next = new Set(snoozedIds.value)
  next.add(invite.id)
  snoozedIds.value = next
}

function handleReopen(): void {
  const invite = minimizedInvite.value
  if (!invite) return
  const next = new Set(snoozedIds.value)
  next.delete(invite.id)
  snoozedIds.value = next
}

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

// 新战书到达时轻响一次提示音
watch(
  () => activeInvite.value?.id,
  (id) => {
    if (!id || alertedIds.has(id)) return
    alertedIds.add(id)
    playInviteChime()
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
    <!-- 全屏战书提醒弹窗 -->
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
              title="稍后处理"
              aria-label="稍后处理"
              :disabled="responding"
              data-duel-snooze
              @click="handleSnooze"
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
            点击应战后将在各自手机直接开局，双方实时同步对战并记入双人账簿游乐战绩榜。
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

    <!-- 收起态战书角标：记账中途不打断，随时一键重开应战 -->
    <button
      v-else-if="minimizedInvite"
      type="button"
      class="fixed top-[calc(0.75rem+env(safe-area-inset-top))] right-3 z-[65] inline-flex items-center gap-1.5 border-2 border-ink bg-paper px-3 py-1.5 font-mono text-[0.75rem] font-medium text-ink shadow-md transition-transform active:scale-95"
      data-duel-minimized-pill
      @click="handleReopen"
    >
      <BellRing :size="13" class="animate-pulse" aria-hidden="true" />
      <span>{{ minimizedInvite.challengerName }} 的战书</span>
    </button>
  </Teleport>
</template>
