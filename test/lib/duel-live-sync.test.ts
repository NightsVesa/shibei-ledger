import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { GameDuelDto, GameDuelSideLiveState } from '@shared/contracts'
import { createDuelLiveSession } from '@/lib/duel-live-sync'

const MEMBER_A = '11111111-1111-4111-8111-111111111111'
const MEMBER_B = '22222222-2222-4222-8222-222222222222'
const DUEL_ID = '33333333-3333-4333-8333-333333333333'

function makeDuel(overrides: Partial<GameDuelDto> = {}): GameDuelDto {
  return {
    id: DUEL_ID,
    gameSlug: 'fruit-merge',
    mode: 'duel-online',
    status: 'accepted',
    seed: 123456,
    challengerMemberId: MEMBER_A,
    challengerName: '阿明',
    opponentMemberId: MEMBER_B,
    opponentName: '小红',
    challengerScore: null,
    opponentScore: null,
    winnerMemberId: null,
    winnerName: null,
    isDraw: false,
    liveState: { challenger: null, opponent: null },
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    acceptedAt: new Date().toISOString(),
    completedAt: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

describe('双机实时联机同步会话 (duel-live-sync)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  test('双机对战实时同步双方分数、去重派发攻击事件，并在结算时通知完成', async () => {
    let remoteSide: GameDuelSideLiveState = {
      score: 180,
      progress: 40,
      status: 'playing',
      attacks: [{ seq: 1, kind: 'garbage', power: 1, at: 1000 }],
      updatedAt: 1000,
    }
    let currentStatus: GameDuelDto['status'] = 'accepted'

    const syncedPayloads: GameDuelSideLiveState[] = []
    const remoteStates: GameDuelSideLiveState[] = []
    const receivedAttacks: Array<{ seq: number; kind: string }> = []
    const completed: GameDuelDto[] = []

    const snapshot = () => makeDuel({
      status: currentStatus,
      challengerScore: currentStatus === 'completed' ? 520 : null,
      opponentScore: currentStatus === 'completed' ? 410 : null,
      winnerMemberId: currentStatus === 'completed' ? MEMBER_A : null,
      winnerName: currentStatus === 'completed' ? '阿明' : null,
      liveState: currentStatus === 'completed' ? null : { challenger: syncedPayloads.at(-1) ?? null, opponent: remoteSide },
    })
    const session = createDuelLiveSession({
      duelId: DUEL_ID,
      gameSlug: 'fruit-merge',
      role: 'challenger',
      syncState: async (state) => {
        syncedPayloads.push(state)
        return snapshot()
      },
      fetchDuel: async () => snapshot(),
      onRemoteState: (remote) => remoteStates.push(remote),
      onRemoteAttack: (attack) => receivedAttacks.push({ seq: attack.seq, kind: attack.kind }),
      onRtcMessage: () => {},
      onConnectionChange: () => {},
      onDuelCompleted: (duel) => completed.push(duel),
    })

    session.start()
    await vi.advanceTimersByTimeAsync(10)

    expect(syncedPayloads).toHaveLength(1)
    expect(remoteStates).toHaveLength(1)
    expect(remoteStates[0]?.score).toBe(180)
    expect(receivedAttacks).toEqual([{ seq: 1, kind: 'garbage' }])

    // 再次轮询到同一 seq=1 攻击不得重复触发，仅 seq=2 触发
    remoteSide = {
      ...remoteSide,
      score: 260,
      attacks: [
        { seq: 1, kind: 'garbage', power: 1, at: 1000 },
        { seq: 2, kind: 'garbage', power: 2, at: 2000 },
      ],
    }
    session.sendAttack('garbage', NaN)
    session.sendAttack('garbage', 1)
    session.updateLocalState(
      {
        score: 210,
        board: {
          kind: 'fruit-merge',
          seq: 1,
          balls: [{ x: 0.5, y: 0.88, t: 2 }],
          aimX: 0.45,
          curTier: 1,
        },
      },
      true,
    )
    await vi.advanceTimersByTimeAsync(200)
    expect(syncedPayloads).toHaveLength(2)
    expect(syncedPayloads.at(-1)?.attacks).toHaveLength(1)
    expect(syncedPayloads.at(-1)?.attacks?.[0]?.seq).toBe(1)
    expect(syncedPayloads.at(-1)?.board?.balls?.[0]?.t).toBe(2)
    expect(receivedAttacks).toEqual([
      { seq: 1, kind: 'garbage' },
      { seq: 2, kind: 'garbage' },
    ])

    // 对局完成时触发 onDuelCompleted 并停止继续轮询
    currentStatus = 'completed'
    await vi.advanceTimersByTimeAsync(850)
    expect(completed).toHaveLength(1)
    expect(completed[0]?.winnerName).toBe('阿明')

    session.stop()
  })

  test('霓虹冰球在无 WebRTC 环境下自动降级为 HTTP 中继同步并收发实时帧', async () => {
    const origRtc = (globalThis as Record<string, unknown>).RTCPeerConnection
    ;(globalThis as Record<string, unknown>).RTCPeerConnection = undefined

    const connections: Array<{ transport: string; peerOnline: boolean }> = []
    const rtcPackets: Array<Record<string, unknown>> = []
    const synced: GameDuelSideLiveState[] = []

    try {
      const session = createDuelLiveSession({
        duelId: DUEL_ID,
        gameSlug: 'neon-air-hockey',
        role: 'challenger',
        syncState: async (state) => {
          synced.push(state)
          return makeDuel({
            gameSlug: 'neon-air-hockey',
            liveState: {
              challenger: state,
              opponent: {
                score: 2,
                progress: 28,
                status: 'playing',
                hockey: { seq: 1, mx: 0.62, my: 0.22, at: 1000 },
                updatedAt: 1000,
              },
            },
          })
        },
        fetchDuel: async () =>
          makeDuel({
            gameSlug: 'neon-air-hockey',
            liveState: {
              challenger: synced.at(-1) ?? null,
              opponent: {
                score: 2,
                progress: 28,
                status: 'playing',
                hockey: { seq: 1, mx: 0.62, my: 0.22, at: 1000 },
                updatedAt: 1000,
              },
            },
          }),
        onRemoteState: () => {},
        onRemoteAttack: () => {},
        onRtcMessage: (packet) => rtcPackets.push(packet),
        onConnectionChange: (info) => connections.push(info),
        onDuelCompleted: () => {},
      })

      session.start()
      await vi.advanceTimersByTimeAsync(10)

      expect(connections.some((c) => c.transport === 'relay')).toBe(true)
      expect(rtcPackets).toHaveLength(1)
      expect(rtcPackets[0]?.mx).toBe(0.62)

      // 发送本地冰球帧在无 P2P 时进入 hockey 中继字段
      session.sendRtcPacket({
        mx: 0.48,
        my: 0.81,
        puck: { x: 0.5, y: 0.4, vx: 0.1, vy: -0.2, lastHit: 'p1', turbo: 0 },
        p1Score: 3,
        p2Score: 2,
      })
      await vi.advanceTimersByTimeAsync(250)
      expect(synced.at(-1)?.hockey?.p1Score).toBe(3)
      expect(synced.at(-1)?.hockey?.mx).toBe(0.48)

      session.stop()
    } finally {
      ;(globalThis as Record<string, unknown>).RTCPeerConnection = origRtc
    }
  })

  function direct(gameSlug: GameDuelDto['gameSlug']) {
    const channel = {
      readyState: 'open', bufferedAmount: 0, send: vi.fn(), close: vi.fn(),
      onopen: () => {}, onmessage: (_event: { data: string }) => {},
    }
    const peer = {
      createDataChannel: () => channel,
      createOffer: async () => ({ sdp: 'offer' }),
      setLocalDescription: async () => {},
      close: vi.fn(), connectionState: 'connected', onconnectionstatechange: () => {},
    }
    vi.stubGlobal('RTCPeerConnection', class { constructor() { return peer } })
    const writes: GameDuelSideLiveState[] = []
    const attacks: number[] = []
    const scores: number[] = []
    const duel = makeDuel({ gameSlug })
    const session = createDuelLiveSession({
      duelId: DUEL_ID, gameSlug, role: 'challenger',
      syncState: async state => { writes.push(state); return writes.length === 1 ? null : duel },
      fetchDuel: async () => duel,
      onConnectionChange: vi.fn(), onDuelCompleted: vi.fn(),
      onRemoteAttack: attack => attacks.push(attack.seq),
      onRtcMessage: packet => scores.push(Number(packet.score)),
      onRemoteState: remote => scores.push(remote.score),
    })
    session.start()
    return { session, peer, channel, writes, attacks, scores, duel }
  }

  test('丢失的 offer 重发，直连断开时立即中继缓存的最新帧', async () => {
    const { session, peer, channel, writes } = direct('neon-air-hockey')
    await vi.advanceTimersByTimeAsync(500)
    expect(writes.map(s => s.rtc?.sdp)).toEqual(['offer', 'offer'])
    channel.onopen()
    session.sendRtcPacket({ mx: 0.77, my: 0.8 })
    expect(session.sendRtcPacket({ mx: NaN, my: 0.4 })).toBeUndefined()
    expect(session.sendRtcPacket({ mx: 0.2, my: 0.4, p2Score: Infinity })).toBeUndefined()
    peer.connectionState = 'disconnected'
    peer.onconnectionstatechange()
    await vi.advanceTimersByTimeAsync(20)
    expect(writes.at(-1)?.hockey?.mx).toBe(0.77)
    expect(channel.close).toHaveBeenCalledOnce()
    session.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  test('切到后台后不发送心跳或续期，回到前台立即重新同步', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const { session, channel, writes } = direct('neon-air-hockey')
    await vi.advanceTimersByTimeAsync(500)
    channel.onopen()
    await vi.advanceTimersByTimeAsync(10)
    const count = writes.length
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(10000)
    expect(channel.send).not.toHaveBeenCalled()
    expect(writes).toHaveLength(count)
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(10)
    expect(writes.length).toBeGreaterThan(count)
    session.stop()
    document.dispatchEvent(new Event('visibilitychange'))
    expect(vi.getTimerCount()).toBe(0)
  })

  test('直连静默失效时切回中继，即使原通道仍为 open', async () => {
    const { session, channel, writes } = direct('neon-air-hockey')
    await vi.advanceTimersByTimeAsync(500)
    channel.onopen()
    session.sendRtcPacket({ mx: 0.31, my: 0.55 })
    await vi.advanceTimersByTimeAsync(5000)
    expect(channel.close).toHaveBeenCalledOnce()
    expect(writes.at(-1)?.hockey?.mx).toBe(0.31)
    session.stop()
  })

  test('跨通道旧帧不回退，乱序攻击可补齐且不会重复执行', async () => {
    const { session, channel, attacks, scores, duel, writes } = direct('fruit-merge')
    await vi.advanceTimersByTimeAsync(500)
    channel.onopen()
    for (const seq of [2, 1, 2]) {
      channel.onmessage({ data: JSON.stringify({ _kind: 'attack', kind: 'garbage', seq, at: 100 }) })
    }
    channel.onmessage({ data: JSON.stringify({ _kind: 'live-state', score: 120, stateSeq: 12 }) })
    duel.liveState!.opponent = {
      score: 70, progress: 0, updatedAt: 100, status: 'playing', stateSeq: 7,
      attacks: [{ seq: 1, kind: 'garbage', power: 1, at: 100 }],
    }
    await vi.advanceTimersByTimeAsync(2500)
    expect(scores).toEqual([120])
    expect(attacks).toEqual([2, 1])
    expect(writes.at(-1)?.attackAck).toBe(2)
    session.stop()
  })
})
