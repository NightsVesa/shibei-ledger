<script setup lang="ts">
/** 小游戏独立游玩壳层：居中自适应 9:16 街机容器，同源 iframe 挂载静态包，支持双人记账成员实时战局同步与战绩回传。 */
import { ArrowLeft, ExternalLink, LoaderCircle, Maximize2, Minimize2, RotateCw, Swords } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import type {
  GameDuelDto,
  GameDuelLiveBoardSnapshot,
  GameDuelSideLiveState,
  GameDuelSideStatus,
} from '@shared/contracts'
import type { MultiplayerGameSlug } from '@shared/domain'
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
  createDuelLiveSession,
  type DuelConnectionInfo,
  type DuelLiveSession,
} from '@/lib/duel-live-sync'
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
const sendingChallenge = ref(false)
const duelConnection = ref<DuelConnectionInfo>({ transport: 'connecting', peerOnline: false })
const lastRemoteLiveState = ref<GameDuelSideLiveState | null>(null)
const liveLocalScore = ref<number | null>(null)
const liveRemoteScore = ref<number | null>(null)
let duelPollTimer: ReturnType<typeof setInterval> | null = null
let liveSession: DuelLiveSession | null = null

const isDualMemberReady = computed(
  () => session.authenticated && Boolean(duels.currentMember) && Boolean(duels.defaultOpponent),
)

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
    if (
      (duel.mode === 'duel-online' || duel.mode === 'duel-seed') &&
      me &&
      duel.opponentMemberId === me.id
    ) {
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

const duelConnectionLabel = computed(() => {
  if (activeMode.value !== 'duel-online') return ''
  if (activeDuel.value?.status === 'completed') return '已结算'
  if (duelConnection.value.transport === 'p2p') return '⚡ 直连'
  if (duelConnection.value.peerOnline) return '🌐 联机'
  return '📡 等待对手'
})

const duelBannerText = computed(() => {
  const duel = activeDuel.value
  if (!duel) return ''
  if (duel.status === 'completed') {
    const verdict = duel.isDraw || !duel.winnerName ? '双方打成平手' : `${duel.winnerName} 获胜`
    return `${duel.challengerName} ${duel.challengerScore ?? 0} : ${duel.opponentScore ?? 0} ${duel.opponentName} · ${verdict}`
  }
  const isOpp = duelRole.value === 'opponent'
  const cLive = isOpp ? liveRemoteScore.value : liveLocalScore.value
  const oLive = isOpp ? liveLocalScore.value : liveRemoteScore.value
  const cVal = duel.challengerScore ?? cLive ?? duel.liveState?.challenger?.score ?? null
  const oVal = duel.opponentScore ?? oLive ?? duel.liveState?.opponent?.score ?? null
  const cText = cVal !== null ? `${cVal}分` : '激战中'
  const oText = oVal !== null ? `${oVal}分` : '激战中'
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
const iframeEl = ref<HTMLIFrameElement | null>(null)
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

function stopLiveSession(): void {
  if (liveSession) {
    liveSession.stop()
    liveSession = null
  }
  lastRemoteLiveState.value = null
  liveLocalScore.value = null
  liveRemoteScore.value = null
  duelConnection.value = { transport: 'connecting', peerOnline: false }
}

function postToGame(type: string, payload: Record<string, unknown>): void {
  const win = iframeEl.value?.contentWindow
  const current = game.value
  if (!win || !current) return
  try {
    win.postMessage(
      {
        source: 'shibei-host',
        gameId: current.id,
        type,
        payload,
      },
      window.location.origin,
    )
  } catch {
    // 忽略 iframe 尚未挂载或切换过程中的消息异常
  }
}

function buildResolvedPayload(duel: GameDuelDto): Record<string, unknown> {
  const role = duelRole.value
  const myScore = role === 'opponent' ? (duel.opponentScore ?? 0) : (duel.challengerScore ?? 0)
  const rivalScore = role === 'opponent' ? (duel.challengerScore ?? 0) : (duel.opponentScore ?? 0)
  const myName = role === 'opponent' ? duel.opponentName : duel.challengerName
  const rivalName = role === 'opponent' ? duel.challengerName : duel.opponentName
  const meId = duels.currentMember?.id ?? null
  const outcome =
    duel.isDraw || !duel.winnerMemberId
      ? 'draw'
      : meId && duel.winnerMemberId === meId
        ? 'win'
        : 'lose'
  return {
    duelId: duel.id,
    myName,
    rivalName,
    myScore,
    rivalScore,
    winnerName: duel.winnerName,
    isDraw: duel.isDraw,
    outcome,
  }
}

function handleDuelCompleted(duel: GameDuelDto): void {
  const prevStatus = activeDuel.value?.status
  activeDuel.value = duel
  stopDuelPoll()
  postToGame('duel-resolved', buildResolvedPayload(duel))
  if (prevStatus !== 'completed') {
    const verdict =
      duel.isDraw || !duel.winnerName ? '双方打成平手！' : `${duel.winnerName} 获胜！`
    toast.success(
      `双机对战已结算：${duel.challengerName} ${duel.challengerScore ?? 0}:${duel.opponentScore ?? 0} ${duel.opponentName}（${verdict}）`,
    )
  }
}

function startLiveSessionIfNeeded(): void {
  stopLiveSession()
  const duel = activeDuel.value
  const role = duelRole.value
  const current = game.value
  if (
    props.preparing ||
    !duel ||
    !role ||
    !current ||
    !current.supportsMultiplayer ||
    activeMode.value !== 'duel-online' ||
    duel.status === 'completed'
  ) {
    return
  }

  stopDuelPoll()
  liveSession = createDuelLiveSession({
    duelId: duel.id,
    gameSlug: current.slug as MultiplayerGameSlug,
    role,
    syncState: (state) => duels.syncLiveState(duel.id, state),
    fetchDuel: () => duels.fetchDuel(duel.id),
    onRemoteState: (remote, latestDuel) => {
      activeDuel.value = latestDuel
      lastRemoteLiveState.value = remote
      liveRemoteScore.value = remote.score
      postToGame('duel-remote-state', {
        score: remote.score,
        progress: remote.progress,
        remaining: remote.remaining,
        status: remote.status,
        finishedScore: remote.finishedScore,
        ...(remote.board ? { board: remote.board } : {}),
        updatedAt: remote.updatedAt,
      })
    },
    onRemoteAttack: (attack) => {
      postToGame('duel-remote-attack', {
        seq: attack.seq,
        kind: attack.kind,
        power: attack.power,
      })
    },
    onRtcMessage: (packet) => {
      if (packet._kind === 'live-state') {
        if (typeof packet.score === 'number') {
          liveRemoteScore.value = packet.score
        }
        postToGame('duel-remote-state', packet)
        return
      }
      postToGame('duel-rtc-msg', packet)
    },
    onConnectionChange: (info) => {
      duelConnection.value = info
      postToGame('duel-connection', {
        transport: info.transport,
        peerOnline: info.peerOnline,
      })
    },
    onDuelCompleted: (completed) => {
      handleDuelCompleted(completed)
    },
  })
  liveSession.start()
}

async function handleQuickChallenge(): Promise<void> {
  const current = game.value
  if (!current || !current.supportsMultiplayer || sendingChallenge.value) return
  if (!isDualMemberReady.value || !duels.defaultOpponent) {
    if (current.modes.includes('duel-seed')) {
      switchMode('duel-seed')
      toast.info('当前为单人/访客模式，已进入跨设备挑战码 PK；登录双人账簿即可双机实时联机！')
    } else {
      toast.info('双机实时联机需要双人账簿：请先在两台手机登录同一账簿并分别选择成员身份。')
    }
    return
  }
  sendingChallenge.value = true
  try {
    await duels.createChallenge({
      gameSlug: current.slug as MultiplayerGameSlug,
      mode: 'duel-online',
      opponentMemberId: duels.defaultOpponent.id,
    })
    toast.success(`已向 ${duels.defaultOpponent.name} 发出《${current.title}》双机对战邀请，对方应战后将自动开局！`)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '发起双机对战失败，请稍后重试')
  } finally {
    sendingChallenge.value = false
  }
}

async function syncActiveDuel(): Promise<void> {
  const id = duelId.value
  if (!id) {
    activeDuel.value = null
    stopDuelPoll()
    return
  }
  if (session.authenticated && ledger.activeMembers.length === 0) {
    await ledger.ensure()
  }
  const hadDuel = Boolean(activeDuel.value)
  if (!hadDuel) duelLoading.value = true
  try {
    const fetched = await duels.fetchDuel(id)
    if (fetched) {
      activeDuel.value = fetched
      if (fetched.status === 'completed') {
        handleDuelCompleted(fetched)
      }
    }
  } finally {
    duelLoading.value = false
  }
}

function startDuelPoll(): void {
  stopDuelPoll()
  const id = duelId.value
  if (!id) return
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
    if (activeMode.value === 'duel-online' && activeDuel.value) {
      postToGame('duel-connection', {
        transport: duelConnection.value.transport,
        peerOnline: duelConnection.value.peerOnline,
      })
      if (lastRemoteLiveState.value) {
        postToGame('duel-remote-state', {
          score: lastRemoteLiveState.value.score,
          progress: lastRemoteLiveState.value.progress,
          remaining: lastRemoteLiveState.value.remaining,
          status: lastRemoteLiveState.value.status,
          finishedScore: lastRemoteLiveState.value.finishedScore,
          ...(lastRemoteLiveState.value.board ? { board: lastRemoteLiveState.value.board } : {}),
          updatedAt: lastRemoteLiveState.value.updatedAt,
        })
      }
      if (activeDuel.value.status === 'completed') {
        postToGame('duel-resolved', buildResolvedPayload(activeDuel.value))
      }
    }
    return
  }

  if (event.data.type === 'request-exit') {
    void router.push({ name: 'games' })
    return
  }

  if (event.data.type === 'request-duel') {
    void handleQuickChallenge()
    return
  }

  if (event.data.type === 'duel-live-state' && event.data.payload && liveSession) {
    const p = event.data.payload
    const statusRaw = p.status
    const status: GameDuelSideStatus | undefined =
      statusRaw === 'ready' ||
      statusRaw === 'playing' ||
      statusRaw === 'danger' ||
      statusRaw === 'finished' ||
      statusRaw === 'overflow'
        ? statusRaw
        : undefined
    if (typeof p.score === 'number') {
      liveLocalScore.value = p.score
    }
    const board =
      p.board && typeof p.board === 'object'
        ? (p.board as GameDuelLiveBoardSnapshot)
        : undefined
    liveSession.updateLocalState(
      {
        ...(typeof p.score === 'number' ? { score: p.score } : {}),
        ...(typeof p.progress === 'number' ? { progress: p.progress } : {}),
        ...(typeof p.remaining === 'number' ? { remaining: p.remaining } : {}),
        ...(status ? { status } : {}),
        ...(typeof p.finishedScore === 'number' ? { finishedScore: p.finishedScore } : {}),
        ...(board ? { board } : {}),
      },
      Boolean(p.immediate),
    )
    return
  }

  if (event.data.type === 'duel-attack' && event.data.payload && liveSession) {
    const p = event.data.payload
    const kind = p.kind === 'fog' ? 'fog' : 'garbage'
    const power = typeof p.power === 'number' ? p.power : 1
    liveSession.sendAttack(kind, power)
    return
  }

  if (event.data.type === 'duel-rtc-send' && event.data.payload && liveSession) {
    liveSession.sendRtcPacket(event.data.payload)
    return
  }

  if (event.data.type === 'duel-finish' && event.data.payload) {
    const p = event.data.payload
    const fallbackPlayers = resolvedPlayers.value
    const mode =
      p.mode === 'duel-online'
        ? 'duel-online'
        : p.mode === 'duel-seed'
          ? 'duel-seed'
          : 'duel-local'
    const p1Name = typeof p.p1Name === 'string' && p.p1Name.trim() ? p.p1Name.trim() : fallbackPlayers.p1
    const p2Name = typeof p.p2Name === 'string' && p.p2Name.trim() ? p.p2Name.trim() : fallbackPlayers.p2
    const p1Score = typeof p.p1Score === 'number' ? p.p1Score : typeof p.score === 'number' ? p.score : 0
    const p2Score = typeof p.p2Score === 'number' ? p.p2Score : 0
    const winner = parseDuelWinner(p.winner)
    const activeDuelId =
      typeof p.duelId === 'string' && p.duelId.trim() ? p.duelId.trim() : duelId.value

    // 若关联了服务端双人成员对战，优先同步回服务端结算
    if (activeDuelId && session.authenticated) {
      const isAuthoritativeHockeyHost =
        mode === 'duel-online' &&
        game.value.slug === 'neon-air-hockey' &&
        duelRole.value === 'challenger'
      const isHockeyGuest =
        mode === 'duel-online' &&
        game.value.slug === 'neon-air-hockey' &&
        duelRole.value === 'opponent'

      if (isHockeyGuest) {
        // 冰球双机由房主提交权威比分，客机仅拉取最新结算结果
        void syncActiveDuel()
        return
      }

      const submitBoth = mode === 'duel-local' || isAuthoritativeHockeyHost
      const serverWinner = submitBoth
        ? winner === 'p1'
          ? 'challenger'
          : winner === 'p2'
            ? 'opponent'
            : 'draw'
        : undefined

      if (liveSession && !submitBoth) {
        liveSession.updateLocalState(
          { score: p1Score, status: 'finished', finishedScore: p1Score },
          true,
        )
      }

      void duels
        .submitScore(activeDuelId, {
          score: p1Score,
          ...(submitBoth ? { opponentScore: p2Score, winner: serverWinner } : {}),
        })
        .then((updated) => {
          if (!updated) return
          activeDuel.value = updated
          if (updated.status === 'completed') {
            handleDuelCompleted(updated)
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
  duelId,
  () => {
    stopLiveSession()
    activeDuel.value = null
    startDuelPoll()
  },
  { immediate: true },
)

watch(
  () => [activeDuel.value?.id, activeDuel.value?.status, activeMode.value, duelRole.value, props.preparing] as const,
  ([id, status, mode, role, preparing]) => {
    if (!preparing && id && status === 'accepted' && mode === 'duel-online' && role) {
      if (!liveSession) startLiveSessionIfNeeded()
    } else {
      stopLiveSession()
    }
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
  stopLiveSession()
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
          <!-- 多人游戏双机对战入口（非指定战局时展示） -->
          <button
            v-if="game && game.supportsMultiplayer && !duelId && isDualMemberReady && duels.defaultOpponent"
            type="button"
            class="mr-0.5 inline-flex min-h-8 items-center gap-1 rounded-md border border-rule bg-paper-sunk px-2 text-xs text-ink transition-colors hover:bg-ink hover:text-paper disabled:opacity-50 max-[370px]:px-1.5"
            :disabled="sendingChallenge"
            data-header-challenge-btn
            @click="handleQuickChallenge"
          >
            <Swords :size="11" aria-hidden="true" />
            <span>{{ sendingChallenge ? '邀请中' : `约${duels.defaultOpponent.name}` }}</span>
          </button>

          <div
            v-else-if="game && game.supportsMultiplayer && !duelId && game.modes.includes('duel-seed')"
            class="mr-0.5 flex items-center overflow-hidden rounded-md border border-rule bg-paper-sunk"
            role="group"
            aria-label="切换单人或挑战码对战模式"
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
              :aria-pressed="activeMode === 'duel-seed'"
              :class="activeMode === 'duel-seed' ? 'bg-ink text-paper' : 'text-ink-soft hover:text-ink'"
              @click="switchMode('duel-seed')"
            >
              <Swords :size="10" aria-hidden="true" />
              挑战码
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
        <span class="shrink-0 text-ink-soft">
          {{ duelConnectionLabel || `种子 #${activeDuel.seed}` }}
        </span>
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
        <!-- 全屏态悬浮退出按钮：贴靠右侧边缘空白区，不遮挡顶部 HUD、棋盘与底部道具键 -->
        <button
          v-if="isFullscreen"
          type="button"
          class="absolute top-[22%] right-0 z-30 flex h-10 items-center gap-1 rounded-l-full bg-ink/55 pr-2 pl-2.5 text-[0.75rem] font-medium text-paper backdrop-blur-xs transition-colors hover:bg-ink/75 active:bg-ink/85"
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
          ref="iframeEl"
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
