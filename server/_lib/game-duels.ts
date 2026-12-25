/** 双人小游戏对战查询、成员校验与胜负判定辅助模块。 */
import { desc, eq, getTableColumns, inArray, isNull, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { gameDuels, members, type GameDuel } from '../../db/schema.ts'
import type { GameDuelDto, GameDuelsResponse } from '../../shared/contracts.ts'
import { db } from './db.ts'
import { ApiError } from './http.ts'

export const DUEL_INVITE_TTL_MS = 10 * 60 * 1000

export function generateDuelSeed(): number {
  return Math.floor(100_000 + Math.random() * 899_999)
}

export function effectiveDuelStatus(row: GameDuel, now: Date): GameDuel['status'] {
  if ((row.status === 'pending' || (row.mode === 'duel-online' && row.status === 'accepted')) &&
      row.expiresAt.getTime() <= now.getTime()) {
    return 'expired'
  }
  return row.status
}

export function mapGameDuelDto(
  row: GameDuel,
  memberNames: Map<string, string>,
  now = new Date(),
): GameDuelDto {
  const status = effectiveDuelStatus(row, now)
  return {
    id: row.id,
    gameSlug: row.gameSlug,
    mode: row.mode,
    status,
    seed: row.seed,
    challengerMemberId: row.challengerMemberId,
    challengerName: memberNames.get(row.challengerMemberId) ?? '成员1',
    opponentMemberId: row.opponentMemberId,
    opponentName: memberNames.get(row.opponentMemberId) ?? '成员2',
    challengerScore: row.challengerScore,
    opponentScore: row.opponentScore,
    winnerMemberId: row.winnerMemberId,
    winnerName: row.winnerMemberId ? (memberNames.get(row.winnerMemberId) ?? null) : null,
    isDraw: row.isDraw,
    serverTime: now.getTime(),
    liveState: status === 'accepted' ? row.liveState ?? null : null,
    expiresAt: row.expiresAt.toISOString(),
    acceptedAt: row.acceptedAt ? row.acceptedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  }
}

export async function assertDistinctActiveMembers(
  challengerMemberId: string,
  opponentMemberId: string,
): Promise<Map<string, string>> {
  if (challengerMemberId === opponentMemberId) {
    throw new ApiError(400, '对战双方必须是不同的记账成员', 'same_member_duel')
  }

  const rows = await db()
    .select({ id: members.id, name: members.name })
    .from(members)
    .where(inArray(members.id, [challengerMemberId, opponentMemberId]))

  const map = new Map(rows.map((r) => [r.id, r.name]))
  if (!map.has(challengerMemberId) || !map.has(opponentMemberId)) {
    throw new ApiError(404, '未找到指定的记账成员', 'member_not_found')
  }
  return map
}

export async function loadGameDuelById(id: string, includeLiveState: boolean) {
  const challenger = alias(members, 'challenger')
  const opponent = alias(members, 'opponent')
  const [row] = await db()
    .select({
      ...getTableColumns(gameDuels),
      // 高频 sync 只需确认参与者、状态和游戏，最新快照由 UPDATE RETURNING 返回。
      liveState: includeLiveState ? gameDuels.liveState : sql<GameDuel['liveState']>`null::jsonb`,
      challengerName: challenger.name,
      opponentName: opponent.name,
    })
    .from(gameDuels)
    .innerJoin(challenger, eq(challenger.id, gameDuels.challengerMemberId))
    .innerJoin(opponent, eq(opponent.id, gameDuels.opponentMemberId))
    .where(eq(gameDuels.id, id))
    .limit(1)
  if (!row) return null
  const names = new Map([
    [row.challengerMemberId, row.challengerName],
    [row.opponentMemberId, row.opponentName],
  ])
  return { row, names }
}

export async function loadGameDuelsResponse(memberId?: string): Promise<GameDuelsResponse> {
  const [memberRows, duelRows] = await Promise.all([
    db()
      .select({ id: members.id, name: members.name, archivedAt: members.archivedAt })
      .from(members)
      .where(isNull(members.archivedAt)),
    db()
      .select({
        ...getTableColumns(gameDuels),
        // 大厅仅需要比分，不向轮询列表和战绩发送 SDP、ICE 或棋盘。
        liveState: sql<GameDuel['liveState']>`null::jsonb`,
        liveScores: sql<GameDuelDto['liveScores']>`case when ${gameDuels.status} = 'accepted' then
          jsonb_build_object(
            'challenger', ${gameDuels.liveState} #> '{challenger,score}',
            'opponent', coalesce(${gameDuels.liveState} #> '{challenger,hockey,p2Score}',
              ${gameDuels.liveState} #> '{opponent,score}')
          ) end`,
      })
      .from(gameDuels)
      .orderBy(desc(gameDuels.createdAt))
      .limit(50),
  ])

  const allMemberNames = new Map(memberRows.map((m) => [m.id, m.name]))
  const now = new Date()
  const mapped = duelRows.map((row) => ({
    ...mapGameDuelDto(row, allMemberNames, now),
    ...(row.liveScores ? { liveScores: row.liveScores } : {}),
  }))

  const incoming = memberId
    ? mapped.filter((d) => d.status === 'pending' && d.opponentMemberId === memberId)
    : mapped.filter((d) => d.status === 'pending')

  const outgoing = memberId
    ? mapped.filter((d) => d.status === 'pending' && d.challengerMemberId === memberId)
    : []

  const active = memberId
    ? mapped.filter(
        (d) =>
          d.status === 'accepted' &&
          (d.challengerMemberId === memberId || d.opponentMemberId === memberId),
      )
    : mapped.filter((d) => d.status === 'accepted')

  const completed = mapped.filter((d) => d.status === 'completed')
  const history = completed.slice(0, 20)

  const winCounts = new Map<string, number>()
  for (const m of memberRows) {
    winCounts.set(m.id, 0)
  }

  let draws = 0
  for (const d of completed) {
    if (d.isDraw || !d.winnerMemberId) {
      draws += 1
    } else {
      winCounts.set(d.winnerMemberId, (winCounts.get(d.winnerMemberId) ?? 0) + 1)
    }
  }

  const scoreboard = memberRows.map((m) => ({
    memberId: m.id,
    memberName: m.name,
    wins: winCounts.get(m.id) ?? 0,
  }))

  return {
    incoming,
    outgoing,
    active,
    history,
    scoreboard,
    draws,
  }
}

export function resolveWinner(
  challengerMemberId: string,
  opponentMemberId: string,
  challengerScore: number,
  opponentScore: number,
  explicitWinner?: 'challenger' | 'opponent' | 'draw',
): { winnerMemberId: string | null; isDraw: boolean } {
  if (explicitWinner === 'challenger') {
    return { winnerMemberId: challengerMemberId, isDraw: false }
  }
  if (explicitWinner === 'opponent') {
    return { winnerMemberId: opponentMemberId, isDraw: false }
  }
  if (explicitWinner === 'draw') {
    return { winnerMemberId: null, isDraw: true }
  }
  if (challengerScore > opponentScore) {
    return { winnerMemberId: challengerMemberId, isDraw: false }
  }
  if (opponentScore > challengerScore) {
    return { winnerMemberId: opponentMemberId, isDraw: false }
  }
  return { winnerMemberId: null, isDraw: true }
}
