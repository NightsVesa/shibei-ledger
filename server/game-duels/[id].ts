/** 单场双人对战详情查询与状态流转（应战 / 拒绝 / 取消 / 双机实时状态同步 / 提交比分结算）。 */
import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import { gameDuels } from '../../db/schema.ts'
import type { GameDuelSideLiveState } from '../../shared/contracts.ts'
import { db } from '../_lib/db.ts'
import {
  effectiveDuelStatus,
  loadGameDuelById,
  loadMemberNameMap,
  mapGameDuelDto,
  resolveWinner,
} from '../_lib/game-duels.ts'
import { ApiError, json, parseBody, route } from '../_lib/route.ts'
import { gameDuelActionSchema, pathId } from '../_lib/validators.ts'

export default route({
  GET: async (req, res) => {
    const id = pathId(req)
    const duel = await loadGameDuelById(id)
    if (!duel) {
      throw new ApiError(404, '对战邀请不存在', 'duel_not_found')
    }
    json(res, 200, { duel })
  },

  PATCH: async (req, res) => {
    const id = pathId(req)
    const input = parseBody(req, gameDuelActionSchema)

    const loadRow = () => db()
      .select()
      .from(gameDuels)
      .where(eq(gameDuels.id, id))
      .limit(1)

    let [existing] = await loadRow()
    if (!existing) {
      throw new ApiError(404, '对战邀请不存在', 'duel_not_found')
    }

    const now = new Date()
    const currentStatus = effectiveDuelStatus(existing, now)

    const pending = and(eq(gameDuels.id, id), eq(gameDuels.status, 'pending'), gt(gameDuels.expiresAt, now))
    const accepted = and(eq(gameDuels.id, id), eq(gameDuels.status, 'accepted'))
    const conflict = () => new ApiError(409, '对战状态已变化，请刷新后重试', 'invalid_duel_transition')

    if (input.action === 'accept') {
      if (existing.opponentMemberId !== input.memberId) {
        throw new ApiError(403, '只有被挑战的成员可以应战', 'invalid_duel_transition')
      }
      if (currentStatus !== 'pending') {
        throw new ApiError(409, '该挑战已失效或已处理', 'invalid_duel_transition')
      }

      const [updated] = await db()
        .update(gameDuels)
        .set({ status: 'accepted', acceptedAt: now, updatedAt: now })
        .where(pending)
        .returning()
      if (!updated) throw conflict()

      const names = await loadMemberNameMap()
      json(res, 200, { duel: mapGameDuelDto(updated, names, now) })
      return
    }

    if (input.action === 'decline') {
      if (existing.opponentMemberId !== input.memberId) {
        throw new ApiError(403, '只有被挑战的成员可以拒绝', 'invalid_duel_transition')
      }
      if (currentStatus !== 'pending') {
        throw new ApiError(409, '该挑战已失效或已处理', 'invalid_duel_transition')
      }

      const [updated] = await db()
        .update(gameDuels)
        .set({ status: 'declined', updatedAt: now })
        .where(pending)
        .returning()
      if (!updated) throw conflict()

      const names = await loadMemberNameMap()
      json(res, 200, { duel: mapGameDuelDto(updated, names, now) })
      return
    }

    if (input.action === 'cancel') {
      if (existing.challengerMemberId !== input.memberId) {
        throw new ApiError(403, '只有发起挑战的成员可以取消', 'invalid_duel_transition')
      }
      if (currentStatus !== 'pending' && currentStatus !== 'accepted') {
        throw new ApiError(409, '该对战已结束，无法取消', 'invalid_duel_transition')
      }

      const [updated] = await db()
        .update(gameDuels)
        .set({ status: 'cancelled', liveState: null, updatedAt: now })
        .where(currentStatus === 'pending' ? pending : accepted)
        .returning()
      if (!updated) throw conflict()

      const names = await loadMemberNameMap()
      json(res, 200, { duel: mapGameDuelDto(updated, names, now) })
      return
    }

    if (input.action === 'sync') {
      const isChallenger = existing.challengerMemberId === input.memberId
      const isOpponent = existing.opponentMemberId === input.memberId
      if (!isChallenger && !isOpponent) {
        throw new ApiError(403, '只有参战成员可以同步对局状态', 'invalid_duel_transition')
      }
      if (currentStatus === 'completed') {
        const names = await loadMemberNameMap()
        json(res, 200, { duel: mapGameDuelDto(existing, names, now) })
        return
      }
      if (currentStatus !== 'accepted') {
        throw new ApiError(409, '请等待对方应战后再同步对局状态', 'invalid_duel_transition')
      }

      const sideKey = isChallenger ? 'challenger' : 'opponent'
      const sidePayload: GameDuelSideLiveState = {
        ...input.state,
        updatedAt: now.getTime(),
      }
      const sideJson = JSON.stringify(sidePayload)

      // 仅原子更新调用方自己的一侧 JSONB 键，避免两台手机并发写互相覆盖。
      const [updated] = await db()
        .update(gameDuels)
        .set({
          liveState: sql`jsonb_set(coalesce(${gameDuels.liveState}, '{"challenger":null,"opponent":null}'::jsonb), ${`{${sideKey}}`}::text[], ${sideJson}::jsonb, true)`,
          updatedAt: now,
        })
        .where(accepted)
        .returning()
      if (!updated) throw conflict()

      const names = await loadMemberNameMap()
      json(res, 200, { duel: mapGameDuelDto(updated, names, now) })
      return
    }

    // action === 'submit-score'
    const isChallenger = existing.challengerMemberId === input.memberId
    const isOpponent = existing.opponentMemberId === input.memberId
    if (!isChallenger && !isOpponent) {
      throw new ApiError(403, '只有参战成员可以提交比分', 'invalid_duel_transition')
    }
    const hockey = existing.mode === 'duel-online' && existing.gameSlug === 'neon-air-hockey'
    if (hockey && (!isChallenger || input.opponentScore === undefined ||
      Math.max(input.score, input.opponentScore) !== 7 || input.score === input.opponentScore)) {
      throw new ApiError(409, '冰球必须由房主提交完整的先得 7 分比分', 'invalid_duel_transition')
    }

    // 比分只允许从空值变为已提交。并发时至多有一个对方交分需要合并。
    const scoreMatches = (column: typeof gameDuels.challengerScore | typeof gameDuels.opponentScore, score: number | null) =>
      score === null ? isNull(column) : eq(column, score)
    for (let attempt = 0; ; attempt++) {
      if (existing.status === 'completed') break
      if (existing.status !== 'accepted') throw conflict()
      const mine = isChallenger ? existing.challengerScore : existing.opponentScore
      if (mine !== null) {
        if (mine === input.score) break
        throw conflict()
      }
      if (attempt >= 2) throw conflict()
      const other = hockey || existing.mode === 'duel-local' ? input.opponentScore : undefined
      const challengerScore = isChallenger ? input.score : existing.challengerScore ?? other ?? null
      const opponentScore = isOpponent ? input.score : existing.opponentScore ?? other ?? null
      const outcome = challengerScore !== null && opponentScore !== null
        ? resolveWinner(existing.challengerMemberId, existing.opponentMemberId,
            challengerScore, opponentScore, existing.mode === 'duel-local' ? input.winner : undefined)
        : null
      const [updated] = await db()
        .update(gameDuels)
        .set({
          challengerScore, opponentScore, updatedAt: now,
          ...(outcome ? { ...outcome, status: 'completed' as const, completedAt: now, liveState: null } : {}),
        })
        .where(and(accepted,
          scoreMatches(gameDuels.challengerScore, existing.challengerScore),
          scoreMatches(gameDuels.opponentScore, existing.opponentScore),
        ))
        .returning()
      if (updated) {
        existing = updated
        break
      }
      const [latest] = await loadRow()
      if (!latest) throw conflict()
      existing = latest
    }
    const names = await loadMemberNameMap()
    json(res, 200, { duel: mapGameDuelDto(existing, names, now) })
  },
})
