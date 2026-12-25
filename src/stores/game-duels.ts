/** 双人记账成员小游戏对战状态管理：负责轮询挑战提醒、同浏览器即时广播、发起/应战/比分上报与自动开局。 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type {
  GameDuelDto,
  GameDuelResponse,
  GameDuelScoreboardItemDto,
  GameDuelSideLiveState,
  GameDuelsResponse,
} from '@shared/contracts'
import type { GameDuelMode, MultiplayerGameSlug } from '@shared/domain'
import { api, ApiError } from '@/lib/api'
import { useLedgerStore } from '@/stores/ledger'
import { useSessionStore } from '@/stores/session'

const CHANNEL_NAME = 'shibei-game-duels'
const POLL_INTERVAL_MS = 4000

export const useGameDuelsStore = defineStore('game-duels', () => {
  const session = useSessionStore()
  const ledger = useLedgerStore()

  const incoming = ref<GameDuelDto[]>([])
  const outgoing = ref<GameDuelDto[]>([])
  const active = ref<GameDuelDto[]>([])
  const history = ref<GameDuelDto[]>([])
  const scoreboard = ref<GameDuelScoreboardItemDto[]>([])
  const draws = ref(0)
  const loading = ref(false)
  const serverAvailable = ref(true)

  /** 已被用户手动忽略或正在处理中的挑战 ID，防止重复弹窗打扰 */
  const dismissedIds = ref<Set<string>>(new Set())
  /** 发起方曾追踪的 pending 邀请 ID，用于感知对方刚应战并自动拉起开局 */
  const trackedOutgoingIds = ref<Set<string>>(new Set())
  /** 已触发过自动跳转开局的对局 ID，防止重复导航 */
  const autoLaunchedIds = ref<Set<string>>(new Set())
  /** 等待发起方自动拉起的新近已应战对局 */
  const readyToLaunchDuel = ref<GameDuelDto | null>(null)

  const currentMember = computed(() => {
    const list = ledger.activeMembers
    if (list.length === 0) return null
    return list.find((m) => m.id === ledger.deviceMemberId) ?? list[0] ?? null
  })

  const opponentMembers = computed(() => {
    const me = currentMember.value
    if (!me) return []
    return ledger.activeMembers.filter((m) => m.id !== me.id)
  })

  const defaultOpponent = computed(() => opponentMembers.value[0] ?? null)

  /** 当前需要弹窗提醒的待应战邀请 */
  const pendingReminder = computed(() => {
    const me = currentMember.value
    if (!me) return null
    return (
      incoming.value.find(
        (duel) =>
          duel.status === 'pending' &&
          duel.opponentMemberId === me.id &&
          !dismissedIds.value.has(duel.id),
      ) ?? null
    )
  })

  let pollTimer: ReturnType<typeof setInterval> | null = null
  let channel: BroadcastChannel | null = null
  let inFlight: Promise<void> | null = null
  let generation = 0

  function broadcastSync(): void {
    try {
      channel?.postMessage({ type: 'sync', at: Date.now() })
    } catch {
      // 忽略 BroadcastChannel 不可用
    }
  }

  function applyResponse(data: GameDuelsResponse): void {
    const me = currentMember.value
    const previouslyOutgoing = trackedOutgoingIds.value

    incoming.value = data.incoming
    outgoing.value = data.outgoing
    active.value = data.active
    history.value = data.history
    scoreboard.value = data.scoreboard
    draws.value = data.draws
    serverAvailable.value = true

    // 记录当前发出的待应战 ID
    const nextTracked = new Set(previouslyOutgoing)
    for (const item of data.outgoing) {
      nextTracked.add(item.id)
    }
    trackedOutgoingIds.value = nextTracked

    // 检测是否有我方发起的挑战刚刚被对方应战 -> 触发发起方直接开始！
    if (me) {
      const newlyAccepted = data.active.find(
        (duel) =>
          duel.status === 'accepted' &&
          duel.challengerMemberId === me.id &&
          previouslyOutgoing.has(duel.id) &&
          !autoLaunchedIds.value.has(duel.id),
      )
      if (newlyAccepted) {
        autoLaunchedIds.value.add(newlyAccepted.id)
        readyToLaunchDuel.value = newlyAccepted
      }
    }
  }

  async function refresh(silent = true): Promise<void> {
    if (!session.authenticated) return
    const mine = generation
    if (ledger.activeMembers.length === 0) {
      await ledger.ensure()
    }
    const me = currentMember.value
    if (mine !== generation || !session.authenticated || !me) return
    if (inFlight) return inFlight

    if (!silent) loading.value = true
    inFlight = (async () => {
      try {
        const data = await api.get<GameDuelsResponse>(
          `/api/game-duels?memberId=${encodeURIComponent(me.id)}`,
        )
        if (mine === generation && session.authenticated && me.id === currentMember.value?.id) applyResponse(data)
      } catch {
        // 离线或数据库尚未迁移时静默降级，不影响主站与单机游玩
        if (mine === generation) serverAvailable.value = false
      } finally {
        if (mine === generation) {
          loading.value = false
          inFlight = null
        }
      }
    })()

    return inFlight
  }

  async function createChallenge(input: {
    gameSlug: MultiplayerGameSlug
    mode: GameDuelMode
    opponentMemberId: string
    seed?: number
  }): Promise<GameDuelDto> {
    const me = currentMember.value
    if (!me) throw new Error('尚未加载当前记账成员')

    const { duel } = await api.post<GameDuelResponse>('/api/game-duels', {
      gameSlug: input.gameSlug,
      mode: input.mode,
      challengerMemberId: me.id,
      opponentMemberId: input.opponentMemberId,
      ...(input.seed !== undefined ? { seed: input.seed } : {}),
    })

    trackedOutgoingIds.value.add(duel.id)
    outgoing.value = [duel, ...outgoing.value.filter((d) => d.id !== duel.id)]
    serverAvailable.value = true
    broadcastSync()
    return duel
  }

  async function acceptChallenge(duelId: string): Promise<GameDuelDto> {
    const me = currentMember.value
    if (!me) throw new Error('尚未加载当前记账成员')

    dismissedIds.value.add(duelId)
    const { duel } = await api.patch<GameDuelResponse>(`/api/game-duels/${encodeURIComponent(duelId)}`, {
      action: 'accept',
      memberId: me.id,
    })
    incoming.value = incoming.value.filter((d) => d.id !== duelId)
    active.value = [duel, ...active.value.filter((d) => d.id !== duelId)]
    broadcastSync()
    return duel
  }

  async function declineChallenge(duelId: string): Promise<void> {
    const me = currentMember.value
    if (!me) return
    dismissedIds.value.add(duelId)
    incoming.value = incoming.value.filter((d) => d.id !== duelId)
    try {
      await api.patch<GameDuelResponse>(`/api/game-duels/${encodeURIComponent(duelId)}`, {
        action: 'decline',
        memberId: me.id,
      })
      broadcastSync()
    } catch {
      // 忽略已过期或已被取消的拒绝响应
    }
  }

  async function cancelChallenge(duelId: string): Promise<void> {
    const me = currentMember.value
    if (!me) return
    outgoing.value = outgoing.value.filter((d) => d.id !== duelId)
    trackedOutgoingIds.value.delete(duelId)
    try {
      await api.patch<GameDuelResponse>(`/api/game-duels/${encodeURIComponent(duelId)}`, {
        action: 'cancel',
        memberId: me.id,
      })
      broadcastSync()
    } catch {
      // 忽略已处理邀请
    }
  }

  function findCachedDuel(duelId: string): GameDuelDto | null {
    return (
      active.value.find((d) => d.id === duelId) ??
      incoming.value.find((d) => d.id === duelId) ??
      outgoing.value.find((d) => d.id === duelId) ??
      history.value.find((d) => d.id === duelId) ??
      null
    )
  }

  async function fetchDuel(duelId: string): Promise<GameDuelDto | null> {
    try {
      const { duel } = await api.get<GameDuelResponse>(`/api/game-duels/${encodeURIComponent(duelId)}`)
      return duel
    } catch {
      return null
    }
  }

  async function syncLiveState(
    duelId: string,
    state: GameDuelSideLiveState,
  ): Promise<GameDuelDto | null> {
    const me = currentMember.value
    if (!me) return null
    try {
      const { duel } = await api.patch<GameDuelResponse>(
        `/api/game-duels/${encodeURIComponent(duelId)}`,
        {
          action: 'sync',
          memberId: me.id,
          state,
        },
      )
      if (duel.status === 'completed') {
        active.value = active.value.filter((d) => d.id !== duel.id)
        history.value = [duel, ...history.value.filter((d) => d.id !== duel.id)].slice(0, 20)
      } else {
        active.value = active.value.map((d) => (d.id === duel.id ? duel : d))
      }
      return duel
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) return fetchDuel(duelId)
      return null
    }
  }

  async function submitScore(
    duelId: string,
    payload: {
      score: number
      playerSession?: string
      opponentScore?: number
      winner?: 'challenger' | 'opponent' | 'draw'
    },
  ): Promise<GameDuelDto | null> {
    const me = currentMember.value
    if (!me) return null
    try {
      const { duel } = await api.patch<GameDuelResponse>(
        `/api/game-duels/${encodeURIComponent(duelId)}`,
        {
          action: 'submit-score',
          playerSession: payload.playerSession,
          memberId: me.id,
          score: Math.max(0, Math.round(payload.score)),
          ...(payload.opponentScore !== undefined
            ? { opponentScore: Math.max(0, Math.round(payload.opponentScore)) }
            : {}),
          ...(payload.winner ? { winner: payload.winner } : {}),
        },
      )
      if (duel.status === 'completed') {
        active.value = active.value.filter((d) => d.id !== duel.id)
        history.value = [duel, ...history.value.filter((d) => d.id !== duel.id)].slice(0, 20)
      } else {
        active.value = active.value.map((d) => (d.id === duel.id ? duel : d))
      }
      broadcastSync()
      void refresh(true)
      return duel
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        const current = await fetchDuel(duelId)
        if (current && current.status !== 'accepted') return current
      }
      throw error
    }
  }

  function consumeReadyToLaunch(): GameDuelDto | null {
    const next = readyToLaunchDuel.value
    readyToLaunchDuel.value = null
    return next
  }

  function handleVisibilityOrFocus(): void {
    if (document.visibilityState === 'visible' && session.authenticated) {
      void refresh(true)
    }
  }

  function startPolling(): void {
    if (pollTimer !== null) return
    if (typeof BroadcastChannel !== 'undefined' && !channel) {
      try {
        channel = new BroadcastChannel(CHANNEL_NAME)
        channel.onmessage = () => {
          if (session.authenticated) void refresh(true)
        }
      } catch {
        channel = null
      }
    }
    window.addEventListener('focus', handleVisibilityOrFocus)
    document.addEventListener('visibilitychange', handleVisibilityOrFocus)
    void refresh(true)
    pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && session.authenticated) {
        void refresh(true)
      }
    }, POLL_INTERVAL_MS)
  }

  function stopPolling(): void {
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (channel) {
      channel.close()
      channel = null
    }
    window.removeEventListener('focus', handleVisibilityOrFocus)
    document.removeEventListener('visibilitychange', handleVisibilityOrFocus)
  }

  function reset(): void {
    stopPolling()
    generation++
    inFlight = null
    loading.value = false
    incoming.value = []
    outgoing.value = []
    active.value = []
    history.value = []
    scoreboard.value = []
    draws.value = 0
    dismissedIds.value = new Set()
    trackedOutgoingIds.value = new Set()
    autoLaunchedIds.value = new Set()
    readyToLaunchDuel.value = null
  }

  return {
    incoming,
    outgoing,
    active,
    history,
    scoreboard,
    draws,
    loading,
    serverAvailable,
    currentMember,
    opponentMembers,
    defaultOpponent,
    pendingReminder,
    readyToLaunchDuel,
    refresh,
    createChallenge,
    acceptChallenge,
    declineChallenge,
    cancelChallenge,
    findCachedDuel,
    fetchDuel,
    syncLiveState,
    submitScore,
    consumeReadyToLaunch,
    startPolling,
    stopPolling,
    reset,
  }
})
