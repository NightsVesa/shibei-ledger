/**
 * 双机联机实时同步会话：
 * 1. 所有双机对战（fruit-merge / sheep-stack / neon-air-hockey）通过 /api/game-duels/:id 的 liveState 双向同步分数、进度与干扰攻击。
 * 2. 霓虹冰球（neon-air-hockey）额外通过 liveState.rtc 交换 SDP 与 ICE，建立低延迟 WebRTC DataChannel 直连；
 *    若网络环境受限无法直连，自动降级为 HTTP 中继同步，保证两台手机始终可顺利开打。
 */
import type {
  GameDuelDto,
  GameDuelLiveAttack,
  GameDuelLiveBoardSnapshot,
  GameDuelLiveHockeyFrame,
  GameDuelLiveRtcSignal,
  GameDuelRtcCandidate,
  GameDuelSideLiveState,
  GameDuelSideStatus,
} from '@shared/contracts'
import type { MultiplayerGameSlug } from '@shared/domain'

export type DuelTransportState = 'connecting' | 'p2p' | 'relay'

export interface DuelConnectionInfo {
  transport: DuelTransportState
  peerOnline: boolean
}

export interface DuelLiveSessionOptions {
  duelId: string
  gameSlug: MultiplayerGameSlug
  role: 'challenger' | 'opponent'
  syncState: (state: GameDuelSideLiveState) => Promise<GameDuelDto | null>
  fetchDuel: () => Promise<GameDuelDto | null>
  onRemoteState: (remote: GameDuelSideLiveState, duel: GameDuelDto) => void
  onRemoteAttack: (attack: GameDuelLiveAttack) => void
  onRtcMessage: (packet: Record<string, unknown>) => void
  onConnectionChange: (info: DuelConnectionInfo) => void
  onDuelCompleted: (duel: GameDuelDto) => void
  iceServers?: RTCIceServer[]
}

export interface DuelLiveSession {
  start: () => void
  stop: () => void
  updateLocalState: (
    partial: {
      score?: number
      progress?: number
      remaining?: number
      status?: GameDuelSideStatus
      finishedScore?: number
      board?: GameDuelLiveBoardSnapshot
    },
    immediate?: boolean,
  ) => void
  sendAttack: (kind: 'garbage' | 'fog', power?: number) => void
  sendRtcPacket: (packet: Record<string, unknown>) => void
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
]

const MAX_ATTACK_HISTORY = 16
const MAX_ICE_CANDIDATES = 32
const RTC_RELAY_FALLBACK_MS = 3500

function makeSessionId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function asFiniteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function packetToHockeyFrame(
  packet: Record<string, unknown>,
  seq: number,
): GameDuelLiveHockeyFrame {
  const puckRaw = packet.puck as Record<string, unknown> | undefined
  const puRaw = packet.powerup as Record<string, unknown> | null | undefined
  const lastHit =
    puckRaw?.lastHit === 'p1' || puckRaw?.lastHit === 'p2' || puckRaw?.lastHit === 'none'
      ? puckRaw.lastHit
      : 'none'

  return {
    seq,
    mx: asFiniteNumber(packet.mx, 0.5),
    my: asFiniteNumber(packet.my, 0.5),
    ...(puckRaw
      ? {
          puck: {
            x: asFiniteNumber(puckRaw.x, 0.5),
            y: asFiniteNumber(puckRaw.y, 0.5),
            vx: asFiniteNumber(puckRaw.vx, 0),
            vy: asFiniteNumber(puckRaw.vy, 0),
            lastHit,
            turbo: Math.max(0, asFiniteNumber(puckRaw.turbo, 0)),
          },
        }
      : {}),
    ...(typeof packet.p1Score === 'number' ? { p1Score: Math.max(0, Math.round(packet.p1Score)) } : {}),
    ...(typeof packet.p2Score === 'number' ? { p2Score: Math.max(0, Math.round(packet.p2Score)) } : {}),
    ...(typeof packet.p1Big === 'number' ? { p1Big: Math.max(0, packet.p1Big) } : {}),
    ...(typeof packet.p2Big === 'number' ? { p2Big: Math.max(0, packet.p2Big) } : {}),
    ...(typeof packet.p1Wide === 'number' ? { p1Wide: Math.max(0, packet.p1Wide) } : {}),
    ...(typeof packet.p2Wide === 'number' ? { p2Wide: Math.max(0, packet.p2Wide) } : {}),
    ...(puRaw === null
      ? { powerup: null }
      : puRaw && typeof puRaw.id === 'string'
        ? {
            powerup: {
              id: puRaw.id,
              x: asFiniteNumber(puRaw.x, 0.5),
              y: asFiniteNumber(puRaw.y, 0.5),
            },
          }
        : {}),
    ...(typeof packet.paused === 'boolean' ? { paused: packet.paused } : {}),
    ...(typeof packet.matchOver === 'boolean' ? { matchOver: packet.matchOver } : {}),
    ...(packet.winner === 'p1' || packet.winner === 'p2' || packet.winner === null
      ? { winner: packet.winner }
      : {}),
    at: Date.now(),
  }
}

export function createDuelLiveSession(options: DuelLiveSessionOptions): DuelLiveSession {
  const isHockey = options.gameSlug === 'neon-air-hockey'
  const enableRtc =
    options.gameSlug === 'neon-air-hockey' ||
    options.gameSlug === 'fruit-merge' ||
    options.gameSlug === 'sheep-stack'
  const mySessionId = makeSessionId()

  let stopped = false
  let completedNotified = false
  let inFlight = false
  let pendingFlush = false
  let dirty = true
  let pollTimer: ReturnType<typeof setTimeout> | null = null
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null
  let iceFlushTimer: ReturnType<typeof setTimeout> | null = null

  let attackSeq = 0
  let hockeySeq = 0
  let seenRemoteAttackSeq = 0
  let seenRemoteHockeySeq = 0
  let transport: DuelTransportState = isHockey ? 'connecting' : 'relay'
  let peerOnline = false

  const outgoingAttacks: GameDuelLiveAttack[] = []
  let localRtc: GameDuelLiveRtcSignal | undefined
  let localHockey: GameDuelLiveHockeyFrame | undefined
  let localBoard: GameDuelLiveBoardSnapshot | undefined
  let localState: GameDuelSideLiveState = {
    score: 0,
    progress: 0,
    status: 'ready',
    updatedAt: Date.now(),
  }

  // WebRTC 状态（仅冰球实时物理直连使用）
  let pc: RTCPeerConnection | null = null
  let dc: RTCDataChannel | null = null
  let remoteRtcSessionId = ''
  let remoteSdpApplied = false
  let appliedRemoteCandidateCount = 0
  let pendingRemoteCandidates: GameDuelRtcCandidate[] = []

  function emitConnection(): void {
    if (stopped) return
    options.onConnectionChange({ transport, peerOnline })
  }

  function setTransport(next: DuelTransportState): void {
    if (transport === next) return
    transport = next
    emitConnection()
  }

  function markPeerOnline(): void {
    if (peerOnline) return
    peerOnline = true
    emitConnection()
  }

  function buildPayload(): GameDuelSideLiveState {
    return {
      ...localState,
      ...(outgoingAttacks.length > 0 ? { attacks: outgoingAttacks.slice(-MAX_ATTACK_HISTORY) } : {}),
      ...(localRtc ? { rtc: { ...localRtc, candidates: localRtc.candidates?.slice(0, MAX_ICE_CANDIDATES) } } : {}),
      ...(localHockey ? { hockey: localHockey } : {}),
      ...(localBoard ? { board: localBoard } : {}),
      updatedAt: Date.now(),
    }
  }

  function closeRtc(): void {
    if (iceFlushTimer !== null) {
      clearTimeout(iceFlushTimer)
      iceFlushTimer = null
    }
    if (dc) {
      dc.onopen = null
      dc.onclose = null
      dc.onerror = null
      dc.onmessage = null
      try {
        dc.close()
      } catch {
        // 忽略关闭异常
      }
      dc = null
    }
    if (pc) {
      pc.onicecandidate = null
      pc.onconnectionstatechange = null
      pc.ondatachannel = null
      try {
        pc.close()
      } catch {
        // 忽略关闭异常
      }
      pc = null
    }
    remoteSdpApplied = false
    appliedRemoteCandidateCount = 0
    pendingRemoteCandidates = []
  }

  function attachDataChannel(channel: RTCDataChannel): void {
    dc = channel
    channel.onopen = () => {
      if (stopped) return
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer)
        fallbackTimer = null
      }
      peerOnline = true
      transport = 'p2p'
      emitConnection()
    }
    channel.onclose = () => {
      if (stopped) return
      if (transport === 'p2p') {
        setTransport('relay')
        scheduleNextPoll(150)
      }
    }
    channel.onerror = () => {
      if (stopped) return
      if (transport === 'p2p') {
        setTransport('relay')
      }
    }
    channel.onmessage = (event) => {
      if (stopped || typeof event.data !== 'string') return
      try {
        const packet = JSON.parse(event.data) as Record<string, unknown>
        markPeerOnline()
        if (packet._kind === 'attack' && typeof packet.seq === 'number') {
          if (packet.seq > seenRemoteAttackSeq) {
            seenRemoteAttackSeq = packet.seq
            options.onRemoteAttack({
              seq: packet.seq,
              kind: packet.kind === 'fog' ? 'fog' : 'garbage',
              power: typeof packet.power === 'number' ? packet.power : 1,
              at: typeof packet.at === 'number' ? packet.at : Date.now(),
            })
          }
          return
        }
        options.onRtcMessage(packet)
      } catch {
        // 忽略异常数据包
      }
    }
  }

  function createPeerConnection(sessionIdForRtc: string): RTCPeerConnection | null {
    if (typeof RTCPeerConnection === 'undefined') return null
    closeRtc()
    const conn = new RTCPeerConnection({
      iceServers: options.iceServers ?? DEFAULT_ICE_SERVERS,
    })
    pc = conn
    const localCandidates: GameDuelRtcCandidate[] = []
    localRtc = {
      sessionId: sessionIdForRtc,
      candidates: localCandidates,
      updatedAt: Date.now(),
    }

    conn.onicecandidate = (event) => {
      if (stopped || !event.candidate || !localRtc) return
      if (localCandidates.length >= MAX_ICE_CANDIDATES) return
      localCandidates.push({
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid,
        sdpMLineIndex: event.candidate.sdpMLineIndex,
      })
      localRtc.updatedAt = Date.now()
      dirty = true
      if (iceFlushTimer === null) {
        iceFlushTimer = setTimeout(() => {
          iceFlushTimer = null
          void pump(true)
        }, 160)
      }
    }

    conn.onconnectionstatechange = () => {
      if (stopped || !pc) return
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        if (transport !== 'relay') {
          setTransport('relay')
          scheduleNextPoll(150)
        }
      }
    }

    return conn
  }

  async function flushPendingRemoteCandidates(): Promise<void> {
    if (!pc || !remoteSdpApplied || pendingRemoteCandidates.length === 0) return
    const queued = pendingRemoteCandidates.splice(0, pendingRemoteCandidates.length)
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(cand)
      } catch {
        // 忽略过期或不兼容的 ICE 候选
      }
    }
  }

  async function startHostOffer(): Promise<void> {
    const conn = createPeerConnection(mySessionId)
    if (!conn) {
      setTransport('relay')
      void pump(true)
      return
    }
    const channel = conn.createDataChannel('hockey', {
      ordered: false,
      maxRetransmits: 0,
    })
    attachDataChannel(channel)
    try {
      const offer = await conn.createOffer()
      await conn.setLocalDescription(offer)
      if (stopped || !localRtc) return
      localRtc.sdp = offer.sdp ?? ''
      localRtc.sdpType = 'offer'
      localRtc.updatedAt = Date.now()
      dirty = true
      void pump(true)
    } catch {
      setTransport('relay')
      void pump(true)
    }
  }

  async function handleRemoteRtcSignal(remoteRtc: GameDuelLiveRtcSignal): Promise<void> {
    if (!enableRtc || stopped) return

    if (options.role === 'opponent') {
      // Guest 等待房主的 Offer；若房主刷新重开（sessionId 变化），自动重建连接
      if (remoteRtc.sdpType === 'offer' && remoteRtc.sdp && remoteRtc.sessionId !== remoteRtcSessionId) {
        remoteRtcSessionId = remoteRtc.sessionId
        const conn = createPeerConnection(remoteRtc.sessionId)
        if (!conn) {
          setTransport('relay')
          return
        }
        conn.ondatachannel = (event) => {
          if (stopped) return
          attachDataChannel(event.channel)
        }
        try {
          await conn.setRemoteDescription({ type: 'offer', sdp: remoteRtc.sdp })
          remoteSdpApplied = true
          const answer = await conn.createAnswer()
          await conn.setLocalDescription(answer)
          if (stopped || !localRtc) return
          localRtc.sdp = answer.sdp ?? ''
          localRtc.sdpType = 'answer'
          localRtc.updatedAt = Date.now()
          dirty = true
          void pump(true)
        } catch {
          setTransport('relay')
          return
        }
      }
    } else {
      // Host 等待对手对当前 sessionId 的 Answer
      if (
        pc &&
        !remoteSdpApplied &&
        remoteRtc.sdpType === 'answer' &&
        remoteRtc.sdp &&
        remoteRtc.sessionId === mySessionId
      ) {
        remoteRtcSessionId = remoteRtc.sessionId
        try {
          await pc.setRemoteDescription({ type: 'answer', sdp: remoteRtc.sdp })
          remoteSdpApplied = true
        } catch {
          setTransport('relay')
          return
        }
      }
    }

    // 吸收新增的远端 ICE 候选
    const cands = remoteRtc.candidates ?? []
    if (cands.length > appliedRemoteCandidateCount && remoteRtc.sessionId === remoteRtcSessionId) {
      const fresh = cands.slice(appliedRemoteCandidateCount)
      appliedRemoteCandidateCount = cands.length
      pendingRemoteCandidates.push(...fresh)
      await flushPendingRemoteCandidates()
    }
  }

  function processDuelSnapshot(duel: GameDuelDto): void {
    if (stopped) return

    const remote =
      options.role === 'challenger'
        ? (duel.liveState?.opponent ?? null)
        : (duel.liveState?.challenger ?? null)

    if (remote) {
      markPeerOnline()
      options.onRemoteState(remote, duel)

      if (Array.isArray(remote.attacks)) {
        for (const attack of remote.attacks) {
          if (attack.seq > seenRemoteAttackSeq) {
            seenRemoteAttackSeq = attack.seq
            options.onRemoteAttack(attack)
          }
        }
      }

      if (enableRtc && remote.rtc) {
        void handleRemoteRtcSignal(remote.rtc)
      }

      // 冰球 HTTP 中继帧（仅在 P2P 未连通时采用）
      if (isHockey && transport !== 'p2p' && remote.hockey && remote.hockey.seq > seenRemoteHockeySeq) {
        seenRemoteHockeySeq = remote.hockey.seq
        options.onRtcMessage(remote.hockey as unknown as Record<string, unknown>)
      }
    }

    if (duel.status === 'completed' && !completedNotified) {
      completedNotified = true
      options.onDuelCompleted(duel)
      stop()
    }
  }

  function nextPollDelayMs(): number {
    if (isHockey) {
      if (transport === 'p2p') return 3500
      if (transport === 'relay') return 220
      return 420
    }
    return transport === 'p2p' ? 2400 : 520
  }

  function scheduleNextPoll(delayOverride?: number): void {
    if (stopped) return
    if (pollTimer !== null) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
    pollTimer = setTimeout(() => {
      pollTimer = null
      void pump(false)
    }, delayOverride ?? nextPollDelayMs())
  }

  async function pump(forceWrite: boolean): Promise<void> {
    if (stopped) return
    if (inFlight) {
      if (forceWrite) pendingFlush = true
      return
    }
    inFlight = true
    const shouldWrite = forceWrite || dirty
    if (shouldWrite) dirty = false

    try {
      const duel = shouldWrite
        ? await options.syncState(buildPayload())
        : await options.fetchDuel()
      if (duel) {
        processDuelSnapshot(duel)
      }
    } finally {
      inFlight = false
      if (!stopped) {
        if (pendingFlush) {
          pendingFlush = false
          void pump(true)
        } else {
          scheduleNextPoll()
        }
      }
    }
  }

  function start(): void {
    stopped = false
    emitConnection()

    if (enableRtc) {
      if (isHockey) {
        fallbackTimer = setTimeout(() => {
          fallbackTimer = null
          if (!stopped && transport === 'connecting') {
            setTransport('relay')
            scheduleNextPoll(80)
          }
        }, RTC_RELAY_FALLBACK_MS)
      }

      if (options.role === 'challenger') {
        void startHostOffer()
        return
      }
    }

    void pump(true)
  }

  function stop(): void {
    stopped = true
    if (pollTimer !== null) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer)
      fallbackTimer = null
    }
    closeRtc()
  }

  function updateLocalState(
    partial: {
      score?: number
      progress?: number
      remaining?: number
      status?: GameDuelSideStatus
      finishedScore?: number
      board?: GameDuelLiveBoardSnapshot
    },
    immediate = false,
  ): void {
    localState = {
      ...localState,
      ...(partial.score !== undefined ? { score: Math.max(0, Math.round(partial.score)) } : {}),
      ...(partial.progress !== undefined
        ? { progress: Math.max(0, Math.min(100, Math.round(partial.progress))) }
        : {}),
      ...(partial.remaining !== undefined ? { remaining: Math.max(0, Math.round(partial.remaining)) } : {}),
      ...(partial.status !== undefined ? { status: partial.status } : {}),
      ...(partial.finishedScore !== undefined
        ? { finishedScore: Math.max(0, Math.round(partial.finishedScore)) }
        : {}),
      updatedAt: Date.now(),
    }
    if (partial.board) {
      localBoard = partial.board
    }
    dirty = true
    if (dc && dc.readyState === 'open' && !isHockey) {
      try {
        dc.send(
          JSON.stringify({
            _kind: 'live-state',
            score: localState.score,
            progress: localState.progress,
            remaining: localState.remaining,
            status: localState.status,
            finishedScore: localState.finishedScore,
            ...(localBoard ? { board: localBoard } : {}),
          }),
        )
      } catch {
        // 忽略 DataChannel 发送异常，HTTP 轮询兜底
      }
    }
    if (immediate && !stopped) {
      void pump(true)
    }
  }

  function sendAttack(kind: 'garbage' | 'fog', power = 1): void {
    attackSeq += 1
    const entry: GameDuelLiveAttack = {
      seq: attackSeq,
      kind,
      power: Math.max(1, Math.min(5, Math.round(power))),
      at: Date.now(),
    }
    outgoingAttacks.push(entry)
    if (outgoingAttacks.length > MAX_ATTACK_HISTORY) {
      outgoingAttacks.splice(0, outgoingAttacks.length - MAX_ATTACK_HISTORY)
    }
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify({ _kind: 'attack', ...entry }))
      } catch {
        // 忽略 DataChannel 发送异常，HTTP 同步保证送达
      }
    }
    dirty = true
    if (!stopped) {
      void pump(true)
    }
  }

  function sendRtcPacket(packet: Record<string, unknown>): void {
    if (stopped) return
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify(packet))
        return
      } catch {
        // DataChannel 发送失败时降级走中继
        setTransport('relay')
      }
    }
    if (isHockey) {
      hockeySeq += 1
      localHockey = packetToHockeyFrame(packet, hockeySeq)
      dirty = true
    }
  }

  return {
    start,
    stop,
    updateLocalState,
    sendAttack,
    sendRtcPacket,
  }
}
