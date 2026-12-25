// 三款游戏共用 HTTP 信令和状态中继，直连可用时优先发送 WebRTC 数据帧。
import { duelLiveAttackSchema, duelLiveHockeySchema, gameDuelLiveSideSchema } from '@shared/duel-live'
import type {
  GameDuelDto,
  GameDuelLiveAttack,
  GameDuelLiveBoardSnapshot,
  GameDuelLiveHockeyFrame,
  GameDuelLiveRtcSignal,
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
  onStart?: (startsAt: number) => void
  onEnded?: (duel: GameDuelDto) => void
  onDuelCompleted: (duel: GameDuelDto) => void
  iceServers?: RTCIceServer[]
}

export interface DuelLiveSession {
  readonly playerSession: string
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
  const playerSession = makeSessionId()
  let started = false
  const isHockey = options.gameSlug === 'neon-air-hockey'
  const host = options.role === 'challenger'
  const expectedAttack = options.gameSlug === 'sheep-stack' ? 'fog' : 'garbage'
  let stopped = false
  let inFlight = false
  let pendingFlush = false
  let urgentUpdate = false
  let hidden = false
  let dirty = true
  let failures = 0
  let pollTimer: ReturnType<typeof setTimeout> | undefined
  let watchdog: ReturnType<typeof setInterval> | undefined
  let transport: DuelTransportState = 'connecting'
  let peerOnline = false
  let lastPeer = 0
  let lastDirect = 0
  let lastHttpUpdate = -1
  let lastWrite = 0
  let retryAt = 0
  let retries = 0

  let stateSeq = 0
  let seenState = -1
  let seenHockey = -1
  let attackSeq = 0
  let attackAck = 0
  const received = new Set<number>()
  const outgoing: GameDuelLiveAttack[] = []
  let localState: GameDuelSideLiveState = {
    score: 0, progress: 0, status: 'ready', updatedAt: Date.now(),
  }
  let localHockey: GameDuelLiveHockeyFrame | undefined
  let localRtc: GameDuelLiveRtcSignal | undefined
  let pc: RTCPeerConnection | null = null
  let dc: RTCDataChannel | null = null
  let appliedCandidates = 0
  let lastOffer = ''
  let connectingSince = 0

  function connection(next: DuelTransportState, online: boolean) {
    if (stopped || (transport === next && peerOnline === online)) return
    transport = next
    peerOnline = online
    options.onConnectionChange({ transport, peerOnline })
  }

  function heardPeer(direct: boolean) {
    lastPeer = Date.now()
    if (direct) lastDirect = lastPeer
    connection(direct ? 'p2p' : transport, true)
  }

  function closeRtc() {
    if (dc) {
      dc.onclose = dc.onerror = dc.onmessage = dc.onopen = null
      dc.close()
      dc = null
    }
    if (pc) {
      pc.onicecandidate = pc.onconnectionstatechange = pc.ondatachannel = null
      pc.close()
      pc = null
    }
    localRtc = undefined
    appliedCandidates = 0
  }

  function fallback() {
    if (stopped) return
    closeRtc()
    connection('relay', peerOnline)
    retryAt = Date.now() + 5000 * 2 ** retries
    dirty = true
    void pump(true)
  }

  function send(packet: object) {
    if (hidden || transport !== 'p2p' || dc?.readyState !== 'open') return
    try {
      if (dc.bufferedAmount > 65536) return
      dc.send(JSON.stringify(packet))
    } catch {
      fallback()
    }
  }

  // 只确认连续收到的事件。缺失的事件留在对方的 HTTP 发送窗口中。
  function receiveAttack(attack: GameDuelLiveAttack) {
    if (isHockey || attack.kind !== expectedAttack || attack.seq <= attackAck ||
        attack.seq > attackAck + MAX_ATTACK_HISTORY || received.has(attack.seq)) return
    received.add(attack.seq)
    while (received.delete(attackAck + 1)) attackAck++
    dirty = true
    options.onRemoteAttack(attack)
  }

  function receiveHockey(frame: GameDuelLiveHockeyFrame) {
    if (!isHockey || frame.seq <= seenHockey || (!host && !frame.puck)) return
    seenHockey = frame.seq
    options.onRtcMessage(frame as unknown as Record<string, unknown>)
  }

  function acceptState(state: Pick<GameDuelSideLiveState, 'stateSeq' | 'board'>) {
    if (state.board && state.board.kind !== options.gameSlug) return false
    const seq = state.stateSeq ?? state.board?.seq
    if (seq !== undefined && seq <= seenState) return false
    if (seq !== undefined) seenState = seq
    return true
  }

  function attach(channel: RTCDataChannel) {
    dc = channel
    channel.onopen = () => {
      if (stopped || dc !== channel) return
      heardPeer(true)
      retries = 0
      dirty = true
      void pump(true)
    }
    channel.onclose = channel.onerror = fallback
    channel.onmessage = (event) => {
      if (stopped || hidden || channel !== dc || typeof event.data !== 'string' || event.data.length > 16384) return
      let packet: Record<string, unknown>
      try {
        packet = JSON.parse(event.data)
      } catch { return }
      if (!packet || typeof packet !== 'object') return
      if (packet._kind === 'heartbeat') {
        heardPeer(true)
      } else if (packet._kind === 'attack') {
        const attack = duelLiveAttackSchema.safeParse(packet)
        if (!attack.success) return
        heardPeer(true)
        receiveAttack(attack.data)
      } else if (packet._kind === 'live-state' && !isHockey) {
        const parsed = gameDuelLiveSideSchema.safeParse(packet)
        if (!parsed.success || parsed.data.stateSeq === undefined) return
        heardPeer(true)
        if (acceptState(parsed.data)) options.onRtcMessage({ ...parsed.data, _kind: 'live-state' })
      } else if (isHockey) {
        const frame = duelLiveHockeySchema.safeParse(packet)
        if (!frame.success) return
        heardPeer(true)
        receiveHockey(frame.data)
      }
    }
  }

  function createPeer(sessionId: string) {
    closeRtc()
    const conn = new RTCPeerConnection({ iceServers: options.iceServers ?? DEFAULT_ICE_SERVERS })
    pc = conn
    connectingSince = Date.now()
    const candidates: NonNullable<GameDuelLiveRtcSignal['candidates']> = []
    const signal: GameDuelLiveRtcSignal = { sessionId, candidates, updatedAt: Date.now() }
    localRtc = signal
    conn.onicecandidate = ({ candidate }) => {
      if (stopped || pc !== conn || !candidate || candidates.length >= MAX_ICE_CANDIDATES) return
      candidates.push({
        candidate: candidate.candidate, sdpMid: candidate.sdpMid, sdpMLineIndex: candidate.sdpMLineIndex,
      })
      signal.updatedAt = Date.now()
      dirty = true
    }
    conn.onconnectionstatechange = () => {
      if (pc === conn && ['disconnected', 'failed', 'closed'].includes(conn.connectionState)) fallback()
    }
    conn.ondatachannel = ({ channel }) => {
      if (pc === conn && !dc && !host) attach(channel)
      else channel.close()
    }
    return conn
  }

  async function offer() {
    let conn: RTCPeerConnection | undefined
    try {
      conn = createPeer(makeSessionId())
      attach(conn.createDataChannel('duel', { ordered: false, maxRetransmits: 0 }))
      const description = await conn.createOffer()
      if (conn !== pc) return
      await conn.setLocalDescription(description)
      if (conn !== pc || !localRtc) return
      Object.assign(localRtc, { sdp: description.sdp, sdpType: 'offer', updatedAt: Date.now() })
      void pump(true)
    } catch {
      if (!conn || conn === pc) fallback()
    }
  }

  // pump 串行应用远端 SDP 及其增量 ICE，过期协商不得修改新连接。
  async function applySignal(remote: GameDuelLiveRtcSignal) {
    if (typeof RTCPeerConnection === 'undefined' || !remote.sdp || transport === 'p2p') return
    let conn = pc
    try {
      if (!host && remote.sdpType === 'offer' && remote.sessionId !== lastOffer) {
        lastOffer = remote.sessionId
        conn = createPeer(remote.sessionId)
        await conn.setRemoteDescription({ type: 'offer', sdp: remote.sdp })
        if (pc !== conn) return
        const answer = await conn.createAnswer()
        if (pc !== conn) return
        await conn.setLocalDescription(answer)
        if (pc !== conn || !localRtc) return
        Object.assign(localRtc, { sdp: answer.sdp, sdpType: 'answer', updatedAt: Date.now() })
        pendingFlush = true
      }
      if (!conn || remote.sessionId !== localRtc?.sessionId) return
      if (host && remote.sdpType === 'answer' && !conn.remoteDescription) {
        await conn.setRemoteDescription({ type: 'answer', sdp: remote.sdp })
      }
      if (!conn.remoteDescription) return
      for (const candidate of (remote.candidates ?? []).slice(appliedCandidates)) {
        if (pc !== conn) return
        appliedCandidates++
        try { await conn.addIceCandidate(candidate) } catch { /* 单条 ICE 不可用时继续尝试下一条 */ }
      }
    } catch {
      if (conn === pc) fallback()
    }
  }

  function buildPayload(): GameDuelSideLiveState {
    return {
      ...localState,
      playerSession,
      stateSeq,
      attackAck,
      ...(outgoing.length ? { attacks: outgoing.slice(0, MAX_ATTACK_HISTORY) } : {}),
      ...(localRtc?.sdp && transport !== 'p2p' ? { rtc: { ...localRtc, candidates: localRtc.candidates?.slice() } } : {}),
      ...(localHockey ? { hockey: localHockey } : {}),
      updatedAt: Date.now(),
    }
  }

  async function processSnapshot(duel: GameDuelDto, sentAt: number) {
    if (stopped || duel.id !== options.duelId || duel.gameSlug !== options.gameSlug) return
    if (duel.status === 'completed') {
      stop()
      options.onDuelCompleted(duel)
      return
    }
    if (duel.status !== 'accepted') {
      stop()
      options.onEnded?.(duel)
      return
    }
    const own = host ? duel.liveState?.challenger : duel.liveState?.opponent
    if (own?.playerSession && own.playerSession !== playerSession) {
      stop()
      options.onEnded?.(duel)
      return
    }
    if (!started && duel.liveState?.startsAt && duel.serverTime) {
      started = true
      const midpoint = (Date.now() + sentAt) / 2
      options.onStart?.(Math.round(midpoint + duel.liveState.startsAt - duel.serverTime))
    }
    const remote = host ? duel.liveState?.opponent : duel.liveState?.challenger
    if (!remote) return
    if (remote.updatedAt > lastHttpUpdate) {
      lastHttpUpdate = remote.updatedAt
      heardPeer(false)
    }
    if (acceptState(remote)) options.onRemoteState(remote, duel)
    for (const attack of remote.attacks ?? []) receiveAttack(attack)
    if (remote.attackAck && remote.attackAck <= attackSeq) {
      while (outgoing.length && outgoing[0]!.seq <= remote.attackAck) outgoing.shift()
    }
    if (remote.hockey) receiveHockey(remote.hockey)
    if (remote.rtc) await applySignal(remote.rtc)
  }

  function schedule(delay: number) {
    clearTimeout(pollTimer)
    pollTimer = setTimeout(() => void pump(false), delay)
  }

  // 连消、道具和比分常在同一帧触发。合并短时间内的更新，保留最后的完整状态。
  function flushSoon() {
    if (failures || hidden) return
    if (inFlight) {
      urgentUpdate = true
      return
    }
    schedule(Math.max(0, 180 - (Date.now() - lastWrite)))
  }

  async function pump(force: boolean) {
    if (stopped || hidden) return
    if (inFlight) {
      if (force) pendingFlush = true
      return
    }
    inFlight = true
    urgentUpdate = false
    const write = force || dirty || Date.now() - lastWrite >= 3000
    if (write) dirty = false
    try {
      const sentAt = Date.now()
      const duel = write ? await options.syncState(buildPayload()) : await options.fetchDuel()
      if (!duel) {
        if (write) dirty = true
        failures++
      } else {
        failures = 0
        if (write) lastWrite = Date.now()
        await processSnapshot(duel, sentAt)
      }
    } finally {
      inFlight = false
      if (!stopped && !hidden) {
        if (failures) {
          schedule(Math.min(5000, 400 * 2 ** Math.min(4, failures - 1)))
        } else if (pendingFlush) {
          pendingFlush = false
          void pump(true)
        } else if (urgentUpdate) {
          flushSoon()
        } else {
          schedule(!started && options.onStart ? 300 : transport === 'p2p' ? 2400 : isHockey ? 220 : 520)
        }
      }
    }
  }

  function checkConnection() {
    if (hidden) return
    const now = Date.now()
    if (transport === 'p2p') {
      if (now - lastDirect > 3500) fallback()
      else send({ _kind: 'heartbeat' })
    } else if (pc && now - connectingSince > 12000) {
      fallback()
    } else if (host && !pc && retryAt && now >= retryAt && retries < 3 &&
               typeof RTCPeerConnection !== 'undefined') {
      retries++
      void offer()
    } else if (transport === 'connecting' && now - connectingSince >= RTC_RELAY_FALLBACK_MS) {
      connection('relay', peerOnline)
    }
    if (peerOnline && now - lastPeer > 8000) connection(transport, false)
  }

  function visibilityChanged() {
    hidden = document.visibilityState === 'hidden'
    if (hidden) {
      // 后台的游戏帧会被挂起。停止心跳，让对端暂停冰球并允许失联对局过期。
      clearTimeout(pollTimer)
    } else {
      checkConnection()
      if (!inFlight) void pump(true)
    }
  }

  function start() {
    if (typeof document !== 'undefined') {
      hidden = document.visibilityState === 'hidden'
      document.addEventListener('visibilitychange', visibilityChanged)
    }
    connectingSince = Date.now()
    watchdog = setInterval(checkConnection, 1000)
    options.onConnectionChange({ transport, peerOnline })
    if (typeof RTCPeerConnection === 'undefined') connection('relay', false)
    else if (host) {
      schedule(400)
      void offer()
      return
    }
    void pump(true)
  }

  function stop() {
    stopped = true
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visibilityChanged)
    clearInterval(watchdog)
    clearTimeout(pollTimer)
    closeRtc()
  }

  function updateLocalState(partial: Parameters<DuelLiveSession['updateLocalState']>[0], immediate = false) {
    if (stopped) return
    localState = { ...localState, ...partial, stateSeq: ++stateSeq, updatedAt: Date.now() }
    dirty = true
    if (!isHockey) send({ _kind: 'live-state', ...localState })
    if (partial.finishedScore !== undefined) void pump(true)
    else if (immediate && (transport !== 'p2p' || isHockey)) flushSoon()
  }

  function sendAttack(kind: 'garbage' | 'fog', power = 1) {
    if (stopped || isHockey || kind !== expectedAttack) return
    const entry = { seq: ++attackSeq, kind, power: Math.max(1, Math.min(5, Math.round(power))), at: Date.now() }
    outgoing.push(entry)
    send({ _kind: 'attack', ...entry })
    dirty = true
    if (transport !== 'p2p') flushSoon()
  }

  function sendRtcPacket(packet: Record<string, unknown>) {
    if (stopped || !isHockey) return
    localHockey = packetToHockeyFrame(packet, ++stateSeq)
    send(localHockey)
    if (transport !== 'p2p') dirty = true
  }

  return { playerSession, start, stop, updateLocalState, sendAttack, sendRtcPacket }
}
