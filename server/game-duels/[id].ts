/** 单场双人对战详情查询与状态流转（应战 / 拒绝 / 取消 / 提交比分结算）。 */
import { eq } from 'drizzle-orm'
import { gameDuels } from '../../db/schema.ts'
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

    const [existing] = await db()
      .select()
      .from(gameDuels)
      .where(eq(gameDuels.id, id))
      .limit(1)

    if (!existing) {
      throw new ApiError(404, '对战邀请不存在', 'duel_not_found')
    }

    const now = new Date()
    const currentStatus = effectiveDuelStatus(existing, now)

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
        .where(eq(gameDuels.id, id))
        .returning()

      const names = await loadMemberNameMap()
      json(res, 200, { duel: mapGameDuelDto(updated ?? existing, names, now) })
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
        .where(eq(gameDuels.id, id))
        .returning()

      const names = await loadMemberNameMap()
      json(res, 200, { duel: mapGameDuelDto(updated ?? existing, names, now) })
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
        .set({ status: 'cancelled', updatedAt: now })
        .where(eq(gameDuels.id, id))
        .returning()

      const names = await loadMemberNameMap()
      json(res, 200, { duel: mapGameDuelDto(updated ?? existing, names, now) })
      return
    }

    // action === 'submit-score'
    const isChallenger = existing.challengerMemberId === input.memberId
    const isOpponent = existing.opponentMemberId === input.memberId
    if (!isChallenger && !isOpponent) {
      throw new ApiError(403, '只有参战成员可以提交比分', 'invalid_duel_transition')
    }
    if (currentStatus !== 'accepted' && currentStatus !== 'completed') {
      throw new ApiError(409, '请等待对方应战后再提交比分', 'invalid_duel_transition')
    }
    if (currentStatus === 'completed') {
      const names = await loadMemberNameMap()
      json(res, 200, { duel: mapGameDuelDto(existing, names, now) })
      return
    }

    let nextChallengerScore = existing.challengerScore
    let nextOpponentScore = existing.opponentScore

    if (existing.mode === 'duel-local' && input.opponentScore !== undefined) {
      // 同屏对战一次上报双方比分
      if (isChallenger) {
        nextChallengerScore = input.score
        nextOpponentScore = input.opponentScore
      } else {
        nextOpponentScore = input.score
        nextChallengerScore = input.opponentScore
      }
    } else if (isChallenger) {
      nextChallengerScore = input.score
    } else {
      nextOpponentScore = input.score
    }

    const bothSubmitted = nextChallengerScore !== null && nextOpponentScore !== null
    const outcome = bothSubmitted
      ? resolveWinner(
          existing.challengerMemberId,
          existing.opponentMemberId,
          nextChallengerScore!,
          nextOpponentScore!,
          input.winner,
        )
      : { winnerMemberId: null, isDraw: false }

    const [updated] = await db()
      .update(gameDuels)
      .set({
        challengerScore: nextChallengerScore,
        opponentScore: nextOpponentScore,
        status: bothSubmitted ? 'completed' : 'accepted',
        winnerMemberId: outcome.winnerMemberId,
        isDraw: outcome.isDraw,
        completedAt: bothSubmitted ? now : null,
        updatedAt: now,
      })
      .where(eq(gameDuels.id, id))
      .returning()

    const names = await loadMemberNameMap()
    json(res, 200, { duel: mapGameDuelDto(updated ?? existing, names, now) })
  },
})
