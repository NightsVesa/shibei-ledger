/** 双人小游戏对战邀请列表与发起挑战接口。 */
import { and, eq, lt } from 'drizzle-orm'
import { gameDuels } from '../../db/schema.ts'
import { db } from '../_lib/db.ts'
import {
  DUEL_INVITE_TTL_MS,
  assertDistinctActiveMembers,
  generateDuelSeed,
  loadGameDuelsResponse,
  mapGameDuelDto,
} from '../_lib/game-duels.ts'
import { ApiError, json, parseBody, parseQuery, route } from '../_lib/route.ts'
import { gameDuelCreateSchema, gameDuelQuerySchema } from '../_lib/validators.ts'

export default route({
  GET: async (req, res) => {
    const query = parseQuery(req, gameDuelQuerySchema)
    const payload = await loadGameDuelsResponse(query.memberId)
    json(res, 200, payload)
  },

  POST: async (req, res) => {
    const input = parseBody(req, gameDuelCreateSchema)
    const memberNames = await assertDistinctActiveMembers(
      input.challengerMemberId,
      input.opponentMemberId,
    )

    // 霓虹冰球不支持异步种子挑战码，统一归一化为双机实时联机模式（duel-online）。
    const effectiveMode =
      input.gameSlug === 'neon-air-hockey' && input.mode !== 'duel-local'
        ? 'duel-online'
        : input.mode
    const seed = input.seed ?? generateDuelSeed()
    const now = new Date()
    const expiresAt = new Date(now.getTime() + DUEL_INVITE_TTL_MS)

    // 两端都被系统杀掉时没有退出请求，下一次发起邀请时回收已过期的信令。
    await db().update(gameDuels).set({ status: 'expired', liveState: null, updatedAt: now })
      .where(and(eq(gameDuels.mode, 'duel-online'), eq(gameDuels.status, 'accepted'), lt(gameDuels.expiresAt, now)))

    // 取消同一发起人对该对手的旧待应战邀请，保持提醒清爽不堆叠。
    await db()
      .update(gameDuels)
      .set({ status: 'cancelled', updatedAt: now })
      .where(
        and(
          eq(gameDuels.challengerMemberId, input.challengerMemberId),
          eq(gameDuels.opponentMemberId, input.opponentMemberId),
          eq(gameDuels.status, 'pending'),
        ),
      )

    const [created] = await db()
      .insert(gameDuels)
      .values({
        gameSlug: input.gameSlug,
        mode: effectiveMode,
        status: 'pending',
        seed,
        challengerMemberId: input.challengerMemberId,
        opponentMemberId: input.opponentMemberId,
        expiresAt,
      })
      .returning()

    if (!created) {
      throw new ApiError(500, '发起挑战失败，请重试', 'insert_failed')
    }

    json(res, 201, { duel: mapGameDuelDto(created, memberNames, now) })
  },
})
