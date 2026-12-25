// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { ApiRequest, ApiResponse, Handler } from '../../server/_lib/http.ts'
import listCreateHandler from '../../server/game-duels/index.ts'
import itemHandler from '../../server/game-duels/[id].ts'

const { mockSelect, mockInsert, mockUpdate, mockRequireAuth } = vi.hoisted(() => ({
  mockSelect: vi.fn(),
  mockInsert: vi.fn(),
  mockUpdate: vi.fn(),
  mockRequireAuth: vi.fn(),
}))

vi.mock('../../server/_lib/db.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../server/_lib/db.ts')>(),
  db: () => ({
    select: mockSelect,
    insert: mockInsert,
    update: mockUpdate,
  }),
}))

vi.mock('../../server/_lib/auth.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../server/_lib/auth.ts')>(),
  requireSession: mockRequireAuth,
}))

const MEMBER_A = '11111111-1111-4111-8111-111111111111'
const MEMBER_B = '22222222-2222-4222-8222-222222222222'
const DUEL_ID = '33333333-3333-4333-8333-333333333333'

const BASE_DUEL = {
  id: DUEL_ID,
  gameSlug: 'fruit-merge' as const,
  mode: 'duel-online' as const,
  status: 'pending' as const,
  seed: 456789,
  challengerMemberId: MEMBER_A,
  opponentMemberId: MEMBER_B,
  challengerScore: null as number | null,
  opponentScore: null as number | null,
  winnerMemberId: null as string | null,
  isDraw: false,
  liveState: null as Record<string, unknown> | null,
  expiresAt: new Date(Date.now() + 600_000),
  acceptedAt: null as Date | null,
  completedAt: null as Date | null,
  createdAt: new Date('2026-12-24T03:00:00.000Z'),
  updatedAt: new Date('2026-12-24T03:00:00.000Z'),
}

const RUNNING = {
  ...BASE_DUEL,
  status: 'accepted' as const,
  liveState: {
    startsAt: Date.now() - 5000,
    challenger: { playerSession: 'a', stateSeq: 1 },
    opponent: { playerSession: 'b', stateSeq: 1 },
  },
}

async function invoke(
  handler: Handler,
  opts: { method: string; body?: unknown; query?: Record<string, string>; params?: Record<string, string> },
) {
  let raw = ''
  const req = {
    method: opts.method,
    body: opts.body,
    query: opts.query ?? {},
    params: opts.params ?? {},
    headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
  } as unknown as ApiRequest
  const resState = {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    setHeader() {},
    end(chunk = '') {
      raw = String(chunk)
      resState.writableEnded = true
    },
  }
  await handler(req, resState as unknown as ApiResponse)
  return {
    status: resState.statusCode,
    body: raw ? (JSON.parse(raw) as Record<string, any>) : null,
  }
}

describe('/api/game-duels 双人记账成员对战接口', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRequireAuth.mockResolvedValue(undefined)
  })

  test('GET /api/game-duels 返回待应战提醒、进行中对局与双人成员战绩统计', async () => {
    const completedDuel = {
      ...BASE_DUEL,
      id: '44444444-4444-4444-8444-444444444444',
      status: 'completed' as const,
      challengerScore: 1500,
      opponentScore: 1200,
      winnerMemberId: MEMBER_A,
      completedAt: new Date('2026-12-24T02:55:00.000Z'),
    }

    mockSelect
      .mockReturnValueOnce({
        from: () => ({
          where: async () => [
            { id: MEMBER_A, name: '阿明', archivedAt: null },
            { id: MEMBER_B, name: '小红', archivedAt: null },
          ],
        }),
      })
      .mockReturnValueOnce({
        from: () => ({
          orderBy: () => ({
            limit: async () => [BASE_DUEL, completedDuel],
          }),
        }),
      })

    const res = await invoke(listCreateHandler, { method: 'GET', query: { memberId: MEMBER_B } })
    expect(res.status).toBe(200)
    expect(res.body?.incoming).toHaveLength(1)
    expect(res.body?.incoming[0].challengerName).toBe('阿明')
    expect(res.body?.incoming[0].opponentName).toBe('小红')
    expect(res.body?.history).toHaveLength(1)
    expect(res.body?.scoreboard).toEqual([
      { memberId: MEMBER_A, memberName: '阿明', wins: 1 },
      { memberId: MEMBER_B, memberName: '小红', wins: 0 },
    ])
  })

  test('POST /api/game-duels 校验双方成员不同并创建待应战邀请', async () => {
    // 同一成员不能挑战自己
    const sameRes = await invoke(listCreateHandler, {
      method: 'POST',
      body: {
        gameSlug: 'fruit-merge',
        mode: 'duel-seed',
        challengerMemberId: MEMBER_A,
        opponentMemberId: MEMBER_A,
      },
    })
    expect(sameRes.status).toBe(400)

    // 正常发起挑战（霓虹冰球自动归一化为 duel-online 双机实时联机模式）
    mockSelect.mockReturnValueOnce({
      from: () => ({
        where: async () => [
          { id: MEMBER_A, name: '阿明' },
          { id: MEMBER_B, name: '小红' },
        ],
      }),
    })
    mockUpdate.mockReturnValue({
      set: () => ({
        where: async () => [],
      }),
    })
    mockInsert.mockReturnValueOnce({
      values: (vals: Record<string, unknown>) => ({
        returning: async () => [{ ...BASE_DUEL, ...vals, id: DUEL_ID }],
      }),
    })

    const okRes = await invoke(listCreateHandler, {
      method: 'POST',
      body: {
        gameSlug: 'neon-air-hockey',
        mode: 'duel-seed',
        challengerMemberId: MEMBER_A,
        opponentMemberId: MEMBER_B,
        seed: 888888,
      },
    })

    expect(okRes.status).toBe(201)
    expect(okRes.body?.duel.mode).toBe('duel-online')
    expect(okRes.body?.duel.challengerName).toBe('阿明')
    expect(okRes.body?.duel.opponentName).toBe('小红')
    expect(okRes.body?.duel.status).toBe('pending')
  })

  test('PATCH /api/game-duels/:id 支持 sync 双机实时状态/信令同步及冰球房主权威结算', async () => {
    const acceptedHockey = {
      ...RUNNING,
      gameSlug: 'neon-air-hockey' as const,
      mode: 'duel-online' as const,
      status: 'accepted' as const,
      acceptedAt: new Date('2026-12-24T03:01:00.000Z'),
    }

    // 1. 参战方同步实时状态（含 WebRTC 信令与干扰事件）
    mockSelect
      .mockReturnValueOnce({
        from: () => ({
          where: () => ({
            limit: async () => [acceptedHockey],
          }),
        }),
      })
      .mockReturnValueOnce({
        from: async () => [
          { id: MEMBER_A, name: '阿明' },
          { id: MEMBER_B, name: '小红' },
        ],
      })
    mockUpdate.mockReturnValueOnce({
      set: () => ({
        where: () => ({
          returning: async () => [
            {
              ...acceptedHockey,
              liveState: {
                challenger: {
                  score: 3,
                  progress: 42,
                  status: 'playing',
                  rtc: { sessionId: 'sess-1', sdp: 'v=0', sdpType: 'offer', updatedAt: 1000 },
                  updatedAt: 1000,
                },
                opponent: null,
              },
            },
          ],
        }),
      }),
    })

    const syncRes = await invoke(itemHandler, {
      method: 'PATCH',
      params: { id: DUEL_ID },
      body: {
        action: 'sync',
        memberId: MEMBER_A,
        state: {
          playerSession: 'a', stateSeq: 2,
          score: 3,
          progress: 42,
          status: 'playing',
          rtc: { sessionId: 'sess-1', sdp: 'v=0', sdpType: 'offer', updatedAt: 1000 },
        },
      },
    })
    expect(syncRes.status).toBe(200)
    expect(syncRes.body?.duel.liveState?.challenger?.score).toBe(3)
    expect(syncRes.body?.duel.liveState?.challenger?.rtc?.sdpType).toBe('offer')

    // 2. 双机霓虹冰球房主（发起方）一次上报权威双方比分并立即结算
    mockSelect
      .mockReturnValueOnce({
        from: () => ({
          where: () => ({
            limit: async () => [acceptedHockey],
          }),
        }),
      })
      .mockReturnValueOnce({
        from: async () => [
          { id: MEMBER_A, name: '阿明' },
          { id: MEMBER_B, name: '小红' },
        ],
      })
    mockUpdate.mockReturnValueOnce({
      set: (vals: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => [{ ...acceptedHockey, ...vals }],
        }),
      }),
    })

    const hockeyFinish = await invoke(itemHandler, {
      method: 'PATCH',
      params: { id: DUEL_ID },
      body: {
        action: 'submit-score', playerSession: 'a',
        memberId: MEMBER_A,
        score: 7,
        opponentScore: 4,
        winner: 'challenger',
      },
    })
    expect(hockeyFinish.status).toBe(200)
    expect(hockeyFinish.body?.duel.status).toBe('completed')
    expect(hockeyFinish.body?.duel.challengerScore).toBe(7)
    expect(hockeyFinish.body?.duel.opponentScore).toBe(4)
    expect(hockeyFinish.body?.duel.winnerMemberId).toBe(MEMBER_A)
  })

  test('PATCH /api/game-duels/:id 仅允许被挑战成员应战，并支持双人比分结算判定胜者', async () => {
    // 1. 发起人自己不能代替对手应战
    mockSelect.mockReturnValueOnce({
      from: () => ({
        where: () => ({
          limit: async () => [BASE_DUEL],
        }),
      }),
    })
    const forbiddenAccept = await invoke(itemHandler, {
      method: 'PATCH',
      params: { id: DUEL_ID },
      body: { action: 'accept', memberId: MEMBER_A },
    })
    expect(forbiddenAccept.status).toBe(403)

    // 2. 被挑战成员应战成功 -> status 变为 accepted
    mockSelect
      .mockReturnValueOnce({
        from: () => ({
          where: () => ({
            limit: async () => [BASE_DUEL],
          }),
        }),
      })
      .mockReturnValueOnce({
        from: async () => [
          { id: MEMBER_A, name: '阿明' },
          { id: MEMBER_B, name: '小红' },
        ],
      })
    mockUpdate.mockReturnValueOnce({
      set: (vals: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => [{ ...BASE_DUEL, ...vals }],
        }),
      }),
    })

    const acceptedRes = await invoke(itemHandler, {
      method: 'PATCH',
      params: { id: DUEL_ID },
      body: { action: 'accept', memberId: MEMBER_B },
    })
    expect(acceptedRes.status).toBe(200)
    expect(acceptedRes.body?.duel.status).toBe('accepted')

    // 3. 双方成绩都提交后自动结算胜负
    const acceptedWithP1Score = {
      ...RUNNING,
      status: 'accepted' as const,
      challengerScore: 980,
      opponentScore: null,
    }
    mockSelect
      .mockReturnValueOnce({
        from: () => ({
          where: () => ({
            limit: async () => [acceptedWithP1Score],
          }),
        }),
      })
      .mockReturnValueOnce({
        from: async () => [
          { id: MEMBER_A, name: '阿明' },
          { id: MEMBER_B, name: '小红' },
        ],
      })
    mockUpdate.mockReturnValueOnce({
      set: (vals: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => [{ ...acceptedWithP1Score, ...vals }],
        }),
      }),
    })

    const finishRes = await invoke(itemHandler, {
      method: 'PATCH',
      params: { id: DUEL_ID },
      body: { action: 'submit-score', playerSession: 'b', memberId: MEMBER_B, score: 1340 },
    })
    expect(finishRes.status).toBe(200)
    expect(finishRes.body?.duel.status).toBe('completed')
    expect(finishRes.body?.duel.winnerMemberId).toBe(MEMBER_B)
    expect(finishRes.body?.duel.winnerName).toBe('小红')
    expect(finishRes.body?.duel.isDraw).toBe(false)
  })

  test('对方先写入时重新合并，不接受客户端指定的胜者', async () => {
    const row = { ...RUNNING }
    const selectRow = (duel: typeof row) => ({ from: () => ({ where: () => ({ limit: async () => [duel] }) }) })
    mockSelect.mockReturnValueOnce(selectRow(row))
      .mockReturnValueOnce(selectRow({ ...row, challengerScore: 100 }))
      .mockReturnValueOnce({ from: async () => [] })
    // 第一次条件更新未命中，模拟对方在读取后抢先交分。
    mockUpdate.mockReturnValueOnce({ set: () => ({ where: () => ({ returning: async () => [] }) }) })
      .mockReturnValueOnce({ set: (values: object) => ({
        where: () => ({ returning: async () => [{ ...row, ...values }] }),
      }) })
    const result = await invoke(itemHandler, {
      method: 'PATCH', params: { id: DUEL_ID },
      body: { action: 'submit-score', playerSession: 'b', memberId: MEMBER_B, score: 50, winner: 'opponent' },
    })
    expect(result.body?.duel).toMatchObject({
      challengerScore: 100, opponentScore: 50, winnerMemberId: MEMBER_A, status: 'completed', liveState: null,
    })
  })

  test('拒绝冰球客机交分和未到赛点的结算', async () => {
    for (const memberId of [MEMBER_A, MEMBER_B]) {
      mockSelect.mockReturnValueOnce({ from: () => ({ where: () => ({ limit: async () =>
        [{ ...RUNNING, gameSlug: 'neon-air-hockey' }] }) }) })
      const result = await invoke(itemHandler, {
        method: 'PATCH', params: { id: DUEL_ID },
        body: { action: 'submit-score', playerSession: memberId === MEMBER_A ? 'a' : 'b', memberId, score: memberId === MEMBER_B ? 7 : 6, opponentScore: 4 },
      })
      expect(result.status).toBe(409)
    }
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  test('拦截旧窗口交分，过期对局不再返回信令', async () => {
    for (const expired of [false, true]) {
      const row = { ...RUNNING, expiresAt: new Date(Date.now() + (expired ? -1000 : 60000)) }
      mockSelect.mockReturnValueOnce({ from: () => ({ where: () => ({ limit: async () => [row] }) }) })
      if (expired) mockSelect.mockReturnValueOnce({ from: async () => [] })
      const result = await invoke(itemHandler, {
        method: 'PATCH', params: { id: DUEL_ID },
        body: expired
          ? { action: 'sync', memberId: MEMBER_A, state: { playerSession: 'a', stateSeq: 2 } }
          : { action: 'submit-score', memberId: MEMBER_A, playerSession: 'other', score: 100 },
      })
      if (expired) expect(result.body?.duel).toMatchObject({ status: 'expired', liveState: null })
      else expect(result.status).toBe(409)
    }
    expect(mockUpdate).not.toHaveBeenCalled()
  })
})
