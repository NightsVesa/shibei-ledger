<script setup lang="ts">
/** 小游戏独立游玩壳层：居中自适应 9:16 街机容器，同源 iframe 挂载静态包，支持双人记账成员实时战局同步与战绩回传。 */
import { ArrowLeft, ExternalLink, LoaderCircle, Maximize2, Minimize2, RotateCw, Swords } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import type { GameDuelDto } from '@shared/contracts'
import GameArtwork from '@/components/GameArtwork.vue'
import ReceiptPaper from '@/components/receipt/ReceiptPaper.vue'
import ReceiptRule from '@/components/receipt/ReceiptRule.vue'
import { Button } from '@/components/ui/button'
import {
  getMinigameBySlug,
  isMinigameBridgeEvent,
  isMinigameMode,
  type MinigameBridgeEvent,
  type MinigameMode,
} from '@/config/games'
import {
  buildMinigameEntryUrl,
  loadDuelPlayers,
  recordDuelMatch,
  type DuelPlayers,
  type DuelWinner,
} from '@/lib/game-duel'
import { useGameDuelsStore } from '@/stores/game-duels'
import { useLedgerStore } from '@/stores/ledger'
import { useSessionStore } from '@/stores/session'

const props = defineProps<{ preparing?: boolean }>()
const emit = defineEmits<{ prepareFailed: [] }>()
const route = useRoute()
const router = useRouter()
const session = useSessionStore()
const ledger = useLedgerStore()
const duels = useGameDuelsStore()

const slug = computed(() => props.preparing ? 'ebike-parking-jam' : String(route.params.slug ?? ''))
const game = computed(() => getMinigameBySlug(slug.value) ?? null)

const duelId = computed(() => {
  if (props.preparing) return null
  const raw = route.query.duelId
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null
})

const challengeCode = computed(() => {
  if (props.preparing) return null
  const raw = route.query.challenge
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null
})

const activeDuel = ref<GameDuelDto | null>(null)
const duelLoading = ref(false)
let duelPollTimer: ReturnType<typeof setInterval> | null = null

const activeMode = computed<MinigameMode>(() => {
  const current = game.value
  if (!current) return 'solo'
  if (activeDuel.value && current.modes.includes(activeDuel.value.mode)) {
    return activeDuel.value.mode
  }
  const rawMode = route.query.mode
  if (isMinigameMode(rawMode) && current.modes.includes(rawMode)) {
    return rawMode
  }
  if (challengeCode.value && current.modes.includes('duel-seed')) {
    return 'duel-seed'
  }
  return 'solo'
})

const resolvedPlayers = computed<DuelPlayers>(() => {
  const duel = activeDuel.value
  const me = duels.currentMember
  if (duel) {
    if (duel.mode === 'duel-seed' && me && duel.opponentMemberId === me.id) {
      return { p1: duel.opponentName, p2: duel.challengerName }
    }
    return { p1: duel.challengerName, p2: duel.opponentName }
  }
  if (session.authenticated && me && duels.defaultOpponent) {
    return { p1: me.name, p2: duels.defaultOpponent.name }
  }
  return loadDuelPlayers()
})

const duelRole = computed<'challenger' | 'opponent' | null>(() => {
  const duel = activeDuel.value
  const me = duels.currentMember
  if (!duel || !me) return null
  if (duel.challengerMemberId === me.id) return 'challenger'
  if (duel.opponentMemberId === me.id) return 'opponent'
  return null
})

const duelBannerText = computed(() => {
  const duel = activeDuel.value
  if (!duel) return ''
  if (duel.status === 'completed') {
    const verdict = duel.isDraw || !duel.winnerName ? '双方打成平手' : `${duel.winnerName} 获胜`
    return `${duel.challengerName} ${duel.challengerScore ?? 0} : ${duel.opponentScore ?? 0} ${duel.opponentName} · ${verdict}`
  }
  const cText = duel.challengerScore !== null ? `${duel.challengerScore}分` : '激战中'
  const oText = duel.opponentScore !== null ? `${duel.opponentScore}分` : '激战中'
  return `${duel.challengerName}(${cText}) VS ${duel.opponentName}(${oText})`
})

const iframeSrc = computed(() => {
  const current = game.value
  if (!current) return ''
  if (duelId.value && duelLoading.value && !activeDuel.value) return ''
  return buildMinigameEntryUrl(current, {
    mode: activeMode.value,
    players: resolvedPlayers.value,
    challengeCode: challengeCode.value,
    seed: activeDuel.value?.seed ?? null,
    duelId: activeDuel.value?.id ?? duelId.value,
    role: duelRole.value,
  })
})

const stageThemeColor = computed(() => game.value?.themeColor ?? '#9ee095')

const stageContainerEl = ref<HTMLElement | null>(null)
const iframeKey = ref(0)
const loading = ref(true)
const loadError = ref<string | null>(null)
const waitPreparedReady = ref(false)
const preparedFailed = ref(false)
const isNativeFullscreen = ref(false)
const isImmersive = ref(false)
const lastBridgeEvent = ref<MinigameBridgeEvent | null>(null)

const isFullscreen = computed(() => isNativeFullscreen.value || isImmersive.value)

let loadTimer: ReturnType<typeof setTimeout> | null = null

function clearLoadTimer(): void {
  if (loadTimer !== null) {
    clearTimeout(loadTimer)
    loadTimer = null
  }
}

function stopDuelPoll(): void {
  if (duelPollTimer !== null) {
    clearInterval(duelPollTimer)
    duelPollTimer = null
  }
}

async function syncActiveDuel(): Promise<void> {
  const id = duelId.value
  if (!id) {
    activeDuel.value = null
    stopDuelPoll()
    return
  }
  if (!session.authenticated) return
  if (ledger.activeMembers.length === 0) await ledger.ensure()
  if (!session.authenticated || id !== duelId.value) return
  const hadDuel = Boolean(activeDuel.value)
  if (!hadDuel) duelLoading.value = true
  try {
    const prevStatus = activeDuel.value?.status
    const fetched = await duels.fetchDuel(id)
    if (fetched && session.authenticated && id === duelId.value) {
      activeDuel.value = fetched
      if (prevStatus === 'accepted' && fetched.status === 'completed') {
        const verdict =
          fetched.isDraw || !fetched.winnerName ? '双方平局！' : `${fetched.winnerName} 获胜！`
        toast.success(
          `双人对战已结算：${fetched.challengerName} ${fetched.challengerScore ?? 0}:${fetched.opponentScore ?? 0} ${fetched.opponentName}（${verdict}）`,
        )
        stopDuelPoll()
      }
    }
  } finally {
    duelLoading.value = false
  }
}

function startDuelPoll(): void {
  stopDuelPoll()
  const id = duelId.value
  if (!id || !session.authenticated) return
  // 优先从 Pinia 内存缓存零等待回填对局信息，避免阻塞 iframe 首帧挂载
  const cached = duels.findCachedDuel(id)
  if (cached) {
    activeDuel.value = cached
  }
  void syncActiveDuel()
  duelPollTimer = setInterval(() => {
    if (activeDuel.value?.status === 'completed') {
      stopDuelPoll()
      return
    }
    void syncActiveDuel()
  }, 3000)
}

function startLoadGuard(): void {
  clearLoadTimer()
  loading.value = true
  loadError.value = null
  loadTimer = setTimeout(() => {
    if (loading.value) {
      loading.value = false
      loadError.value = '游戏画面加载超时，请点击重开或刷新页面重试。'
    }
  }, 15000)
}

function handleIframeLoad(): void {
  // 预备态或正复用预备页时，等待游戏确认可见首帧就绪再揭开遮罩。
  if (props.preparing || waitPreparedReady.value) return
  clearLoadTimer()
  loading.value = false
  loadError.value = null
}

function handleIframeError(): void {
  if (props.preparing) {
    preparedFailed.value = true
    emit('prepareFailed')
    return
  }
  waitPreparedReady.value = false
  clearLoadTimer()
  loading.value = false
  loadError.value = '游戏静态资源加载失败，请检查网络连接后重试。'
}

function reloadGame(): void {
  waitPreparedReady.value = false
  preparedFailed.value = false
  iframeKey.value += 1
  startLoadGuard()
}

function switchMode(nextMode: MinigameMode): void {
  if (!game.value || !game.value.modes.includes(nextMode)) return
  if (activeMode.value === nextMode && !challengeCode.value && !duelId.value) return
  void router.replace({
    name: 'game-play',
    params: { slug: game.value.slug },
    query: nextMode === 'solo' ? {} : { mode: nextMode },
  })
}

function syncFullscreenState(): void {
  const active = Boolean(document.fullscreenElement)
  isNativeFullscreen.value = active
  if (!active) {
    isImmersive.value = false
  }
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && isImmersive.value && !document.fullscreenElement) {
    isImmersive.value = false
  }
}

async function toggleFullscreen(): Promise<void> {
  if (isFullscreen.value) {
    isImmersive.value = false
    if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
      try {
        await document.exitFullscreen()
      } catch {
        // 忽略退出原生全屏时的浏览器兼容异常。
      }
    }
    return
  }

  // 优先尝试原生 Fullscreen API（桌面端 / Android）；不支持时（如 iOS Safari / PWA）降级为沉浸铺满全屏模式。
  const canUseNative = Boolean(
    document.fullscreenEnabled &&
      stageContainerEl.value &&
      typeof stageContainerEl.value.requestFullscreen === 'function',
  )
  if (canUseNative && stageContainerEl.value) {
    try {
      await stageContainerEl.value.requestFullscreen()
      return
    } catch {
      // 原生全屏被拒绝或受限时，自动回退为页面内沉浸全屏。
    }
  }
  isImmersive.value = true
}

function parseDuelWinner(raw: unknown): DuelWinner {
  if (raw === 'p1' || raw === 'p2' || raw === 'draw') return raw
  return 'draw'
}

async function copyShareUrl(url: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(url)
      return true
    }
  } catch {
    // 忽略剪贴板权限受限
  }
  return false
}

/**
 * 同源 postMessage 桥接监听：接收游戏内双人对战结算、挑战码分享与退出请求。
 */
function handleWindowMessage(event: MessageEvent): void {
  if (event.origin !== window.location.origin) return
  if (!isMinigameBridgeEvent(event.data)) return
  if (!game.value || event.data.gameId !== game.value.id) return

  if (event.data.type === 'error') {
    if (props.preparing) {
      preparedFailed.value = true
      emit('prepareFailed')
      return
    }
    waitPreparedReady.value = false
    clearLoadTimer()
    loading.value = false
    loadError.value = '游戏画面初始化失败，请点击重新加载重试。'
    return
  }

  if (props.preparing) return
  lastBridgeEvent.value = event.data

  if (event.data.type === 'ready') {
    waitPreparedReady.value = false
    clearLoadTimer()
    loading.value = false
    loadError.value = null
    return
  }

  if (event.data.type === 'request-exit') {
    void router.push({ name: 'games' })
    return
  }

  if (event.data.type === 'duel-finish' && event.data.payload) {
    const p = event.data.payload
    const fallbackPlayers = resolvedPlayers.value
    const mode = p.mode === 'duel-seed' ? 'duel-seed' : 'duel-local'
    const p1Name = typeof p.p1Name === 'string' && p.p1Name.trim() ? p.p1Name.trim() : fallbackPlayers.p1
    const p2Name = typeof p.p2Name === 'string' && p.p2Name.trim() ? p.p2Name.trim() : fallbackPlayers.p2
    const p1Score = typeof p.p1Score === 'number' ? p.p1Score : typeof p.score === 'number' ? p.score : 0
    const p2Score = typeof p.p2Score === 'number' ? p.p2Score : 0
    const winner = parseDuelWinner(p.winner)
    const activeDuelId =
      typeof p.duelId === 'string' && p.duelId.trim() ? p.duelId.trim() : duelId.value

    // 若关联了服务端双人成员对战，优先同步回服务端结算
    if (activeDuelId && session.authenticated) {
      const serverWinner =
        mode === 'duel-local'
          ? winner === 'p1'
            ? 'challenger'
            : winner === 'p2'
              ? 'opponent'
              : 'draw'
          : undefined

      void duels
        .submitScore(activeDuelId, {
          score: p1Score,
          ...(mode === 'duel-local' ? { opponentScore: p2Score, winner: serverWinner } : {}),
        })
        .then((updated) => {
          if (!updated) return
          activeDuel.value = updated
          if (updated.status === 'completed') {
            const verdict =
              updated.isDraw || !updated.winnerName ? '双方打成平手！' : `${updated.winnerName} 获胜！`
            toast.success(
              `对战结算：${updated.challengerName} ${updated.challengerScore ?? 0}:${updated.opponentScore ?? 0} ${updated.opponentName}（${verdict}）`,
            )
            stopDuelPoll()
          } else {
            toast.success(`成绩已提交（${p1Score} 分），等待对方完赛结算…`)
          }
        })
      return
    }

    recordDuelMatch({
      gameId: game.value.id,
      gameTitle: game.value.title,
      mode,
      p1Name,
      p2Name,
      p1Score,
      p2Score,
      winner,
    })

    const verdict =
      winner === 'draw' ? '双方打成平手！' : `${winner === 'p1' ? p1Name : p2Name} 获胜！`
    toast.success(`对战已记录：${verdict}`)
    return
  }

  if (event.data.type === 'duel-share' && event.data.payload) {
    const code = typeof event.data.payload.challengeCode === 'string'
      ? event.data.payload.challengeCode.trim()
      : ''
    if (!code) return
    const shareUrl = `${window.location.origin}/games/${game.value.slug}?mode=duel-seed&challenge=${encodeURIComponent(code)}`
    void copyShareUrl(shareUrl).then((ok) => {
      if (ok) {
        toast.success('好友同局挑战链接已复制，发给好友即可应战！')
      } else {
        toast.info(`挑战码：${code}`)
      }
    })
  }
}

watch(
  [duelId, () => session.authenticated],
  () => {
    activeDuel.value = null
    duelLoading.value = false
    startDuelPoll()
  },
  { immediate: true },
)

watch(
  () => props.preparing,
  (isPreparing, wasPreparing) => {
    if (isPreparing) {
      waitPreparedReady.value = true
      preparedFailed.value = false
      return
    }
    if (wasPreparing && preparedFailed.value) {
      preparedFailed.value = false
      waitPreparedReady.value = false
      iframeKey.value += 1
    }
    if (session.authenticated && ledger.activeMembers.length === 0) {
      void ledger.ensure()
    }
  },
  { immediate: true },
)

watch(
  [iframeSrc, () => props.preparing],
  ([src, preparing]) => {
    if (src && !preparing) startLoadGuard()
    else clearLoadTimer()
  },
  { immediate: true },
)

onMounted(() => {
  if (!props.preparing && session.authenticated && ledger.activeMembers.length === 0) {
    void ledger.ensure()
  }
  document.addEventListener('fullscreenchange', syncFullscreenState)
  window.addEventListener('keydown', handleKeydown)
  window.addEventListener('message', handleWindowMessage)
})

onBeforeUnmount(() => {
  clearLoadTimer()
  stopDuelPoll()
  document.removeEventListener('fullscreenchange', syncFullscreenState)
  window.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('message', handleWindowMessage)
})
</script>

<template>
  <div
    class="flex h-dvh flex-col overflow-hidden"
    :class="isImmersive ? 'fixed inset-0 z-50' : ''"
    :style="isImmersive ? { backgroundColor: stageThemeColor } : undefined"
  >
    <!-- 顶部轻量操作栏：合并状态栏安全区，避免露出主站底纹；沉浸全屏时自动隐藏 -->
    <header
      v-if="!isImmersive"
      class="shrink-0 border-b border-rule bg-paper pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]"
    >
      <div class="mx-auto flex h-12 max-w-[54rem] items-center justify-between gap-1 px-2 sm:px-4">
        <RouterLink
          :to="{ name: 'games' }"
          class="inline-flex min-h-9 min-w-8 shrink-0 items-center gap-1 text-[0.8125rem] text-ink-soft transition-colors hover:text-ink active:text-ink"
        >
          <ArrowLeft :size="15" :stroke-width="2" aria-hidden="true" />
          <span class="max-[370px]:sr-only">大厅</span>
        </RouterLink>

        <h1
          class="min-w-0 truncate text-sm font-semibold text-ink max-[370px]:text-xs sm:text-base"
        >
          {{ game ? game.title : '未找到小游戏' }}
        </h1>

        <div class="flex shrink-0 items-center gap-1">
          <!-- 多人游戏快捷单人 / 双人切换（非指定双人战局时展示） -->
          <div
            v-if="game && game.supportsMultiplayer && !duelId"
            class="mr-0.5 flex items-center overflow-hidden rounded-md border border-rule bg-paper-sunk"
            role="group"
            aria-label="切换单人或双人对战模式"
          >
            <button
              type="button"
              class="min-h-8 px-2 text-xs transition-colors max-[370px]:px-1"
              :aria-pressed="activeMode === 'solo'"
              :class="activeMode === 'solo' ? 'bg-ink text-paper' : 'text-ink-soft hover:text-ink'"
              @click="switchMode('solo')"
            >
              单人
            </button>
            <button
              type="button"
              class="inline-flex min-h-8 items-center gap-0.5 px-2 text-xs transition-colors max-[370px]:px-1"
              :aria-pressed="activeMode !== 'solo'"
              :class="activeMode !== 'solo' ? 'bg-ink text-paper' : 'text-ink-soft hover:text-ink'"
              @click="switchMode('duel-local')"
            >
              <Swords :size="10" aria-hidden="true" />
              双人
            </button>
          </div>

          <button
            v-if="game"
            type="button"
            class="inline-flex size-9 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-paper-sunk hover:text-ink active:bg-rule-soft"
            title="刷新重开"
            aria-label="刷新重开"
            @click="reloadGame"
          >
            <RotateCw :size="15" :stroke-width="2" aria-hidden="true" />
          </button>

          <button
            v-if="game"
            type="button"
            class="inline-flex size-9 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-paper-sunk hover:text-ink active:bg-rule-soft"
            :title="isFullscreen ? '退出全屏' : '全屏游玩'"
            :aria-label="isFullscreen ? '退出全屏' : '全屏游玩'"
            @click="toggleFullscreen"
          >
            <Minimize2 v-if="isFullscreen" :size="15" :stroke-width="2" aria-hidden="true" />
            <Maximize2 v-else :size="15" :stroke-width="2" aria-hidden="true" />
          </button>
        </div>
      </div>

      <!-- 双人记账成员战局实时状态条 -->
      <div
        v-if="activeDuel"
        class="flex items-center justify-between gap-2 border-t border-rule-soft bg-paper-sunk px-3 py-1 font-mono text-[0.6875rem] text-ink"
        data-live-duel-bar
      >
        <span class="inline-flex min-w-0 items-center gap-1 truncate">
          <Swords :size="11" class="shrink-0" aria-hidden="true" />
          <span class="truncate">{{ duelBannerText }}</span>
        </span>
        <span class="shrink-0 text-ink-soft">种子 #{{ activeDuel.seed }}</span>
      </div>
    </header>

    <!-- 未匹配到注册表中的游戏 -->
    <main v-if="!game" class="flex flex-1 items-center justify-center p-4">
      <div class="w-full max-w-[25rem]">
        <ReceiptPaper>
          <h2 class="font-mono text-[1rem] font-medium text-ink">这款小游戏不存在或尚未上线</h2>
          <div class="mt-3">
            <ReceiptRule variant="perf" />
          </div>
          <p class="pt-3 text-[0.8125rem] leading-relaxed text-ink-soft">
            请返回小游戏大厅选择已上线的游戏体验。
          </p>
          <Button as-child size="lg" class="mt-5 w-full">
            <RouterLink :to="{ name: 'games' }">返回小游戏大厅</RouterLink>
          </Button>
        </ReceiptPaper>
      </div>
    </main>

    <!-- 居中自适应 9:16 街机容器：移动端直抵底部边缘无底纹缝隙，支持沉浸全屏与桌面端原生全屏 -->
    <main
      v-else
      class="flex min-h-0 flex-1 items-center justify-center overflow-hidden"
      :class="
        isImmersive
          ? 'pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]'
          : 'sm:p-3'
      "
      :data-bridge-ready="lastBridgeEvent?.type ?? ''"
    >
      <div
        ref="stageContainerEl"
        class="relative h-full w-full overflow-hidden"
        :class="
          isFullscreen
            ? 'h-full w-full'
            : 'sm:h-full sm:max-h-[868px] sm:w-auto sm:max-w-full sm:aspect-[9/16] sm:rounded-2xl sm:ring-1 sm:ring-ink/20 sm:shadow-xl'
        "
        :style="{ backgroundColor: stageThemeColor }"
        data-game-stage
      >
        <!-- 全屏态悬浮退出按钮：贴靠右侧边缘空白区，不叠加模糊滤镜以保持 WebGL 帧率稳定 -->
        <button
          v-if="isFullscreen"
          type="button"
          class="absolute top-[22%] right-0 z-30 flex h-10 items-center gap-1 rounded-l-full bg-ink/80 pr-2 pl-2.5 text-[0.75rem] font-medium text-paper transition-colors hover:bg-ink active:bg-ink"
          title="退出全屏"
          aria-label="退出全屏"
          @click="toggleFullscreen"
        >
          <Minimize2 :size="14" :stroke-width="2" aria-hidden="true" />
        </button>
        <!-- 加载骨架遮罩 -->
        <div
          v-if="(loading || !iframeSrc) && !loadError"
          class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-paper p-6 text-center"
          role="status"
          aria-live="polite"
        >
          <GameArtwork :slug="game.slug" class="size-24 rounded-3xl" />
          <p class="text-lg font-semibold text-ink">{{ game.title }}</p>
          <p class="max-w-[18rem] text-sm leading-relaxed text-ink-soft">{{ game.subtitle }}</p>
          <span class="mt-3 inline-flex items-center gap-2 text-xs text-ink-soft">
            <LoaderCircle :size="16" class="motion-safe:animate-spin" aria-hidden="true" />
            {{ iframeSrc ? '正在载入游戏' : '正在同步对局' }}
          </span>
        </div>

        <!-- 失败兜底提示 -->
        <div
          v-if="loadError"
          class="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-paper p-6 text-center"
          role="alert"
        >
          <p class="alert text-[0.875rem]">{{ loadError }}</p>
          <div class="flex w-full max-w-[16rem] flex-col gap-2">
            <Button size="default" class="w-full" @click="reloadGame">
              <RotateCw :size="14" aria-hidden="true" />
              重新加载
            </Button>
            <Button as-child variant="outline" size="default" class="w-full">
              <a :href="iframeSrc || game.entryUrl" target="_blank" rel="noopener noreferrer">
                <ExternalLink :size="14" aria-hidden="true" />
                新窗口打开
              </a>
            </Button>
          </div>
        </div>

        <!-- 同源沙箱 iframe：保留脚本、同源本地存档、WebGL 与音频解锁 -->
        <iframe
          v-if="iframeSrc"
          :key="`${game.id}-${activeMode}-${duelId ?? ''}-${challengeCode ?? ''}-${iframeKey}`"
          :src="iframeSrc"
          :data-preparing="preparing ? '' : undefined"
          :title="game.title"
          class="block h-full w-full border-0 bg-transparent"
          sandbox="allow-scripts allow-same-origin"
          allow="autoplay; fullscreen"
          @load="handleIframeLoad"
          @error="handleIframeError"
        />
      </div>
    </main>
  </div>
</template>
