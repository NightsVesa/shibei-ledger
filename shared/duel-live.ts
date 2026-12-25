import { z } from 'zod'

export const duelScore = z.number().int('分数必须是整数').min(0, '分数不能为负').max(10_000_000, '分数超出上限')
const finiteCoord = z.number().finite().min(-2).max(3)
const finiteVel = z.number().finite().min(-10).max(10)

export const duelLiveAttackSchema = z.object({
  seq: z.number().int().min(1).max(1_000_000),
  kind: z.enum(['garbage', 'fog']),
  power: z.number().int().min(1).max(5).default(1),
  at: z.number().int().min(0),
})

const duelRtcCandidateSchema = z.object({
  candidate: z.string().max(1024),
  sdpMid: z.string().max(64).nullish(),
  sdpMLineIndex: z.number().int().min(0).max(32).nullish(),
})

const duelLiveRtcSchema = z.object({
  sessionId: z.string().trim().min(1).max(64),
  sdp: z.string().max(16_384).optional(),
  sdpType: z.enum(['offer', 'answer']).optional(),
  candidates: z.array(duelRtcCandidateSchema).max(32).optional(),
  updatedAt: z.number().int().min(0),
})

export const duelLiveHockeySchema = z.object({
  seq: z.number().int().min(0).max(10_000_000),
  mx: finiteCoord,
  my: finiteCoord,
  puck: z
    .object({
      x: finiteCoord,
      y: finiteCoord,
      vx: finiteVel,
      vy: finiteVel,
      lastHit: z.enum(['p1', 'p2', 'none']),
      turbo: z.number().finite().min(0).max(30),
    })
    .optional(),
  p1Score: z.number().int().min(0).max(99).optional(),
  p2Score: z.number().int().min(0).max(99).optional(),
  p1Big: z.number().finite().min(0).max(30).optional(),
  p2Big: z.number().finite().min(0).max(30).optional(),
  p1Wide: z.number().finite().min(0).max(30).optional(),
  p2Wide: z.number().finite().min(0).max(30).optional(),
  powerup: z
    .object({
      id: z.string().min(1).max(16),
      x: finiteCoord,
      y: finiteCoord,
    })
    .nullish(),
  paused: z.boolean().optional(),
  matchOver: z.boolean().optional(),
  winner: z.enum(['p1', 'p2']).nullish(),
  at: z.number().int().min(0),
})

const duelLiveFruitBallSchema = z.object({
  x: finiteCoord,
  y: finiteCoord,
  t: z.number().int().min(0).max(12),
  g: z.boolean().optional(),
})

export const duelLiveBoardSchema = z.object({
  kind: z.enum(['fruit-merge', 'sheep-stack']),
  seq: z.number().int().min(0).max(10_000_000),
  jar: z.object({
    width: z.number().min(10).max(8192),
    height: z.number().min(10).max(8192),
  }).optional(),
  balls: z.array(duelLiveFruitBallSchema).max(80).optional(),
  aimX: finiteCoord.optional(),
  curTier: z.number().int().min(0).max(12).optional(),
  danger: z.boolean().optional(),
  removedIds: z.array(z.number().int().min(1).max(500)).max(120).optional(),
  fogIds: z.array(z.number().int().min(1).max(500)).max(24).optional(),
  faces: z.array(z.enum(['cabbage', 'carrot', 'yarn', 'bell', 'corn', 'milk'])).length(36).optional(),
  dock: z.array(z.string().min(1).max(24)).max(10).optional(),
})

export const gameDuelLiveSideSchema = z.object({
  playerSession: z.string().min(1).max(64).optional(),
  stateSeq: z.number().int().nonnegative().optional(),
  attackAck: z.number().int().min(0).max(1_000_000).optional(),
  score: duelScore.default(0),
  progress: z.number().finite().min(0).max(100).default(0),
  remaining: z.number().finite().min(0).max(10_000).optional(),
  status: z.enum(['ready', 'playing', 'danger', 'finished', 'overflow']).default('playing'),
  finishedScore: duelScore.optional(),
  attacks: z.array(duelLiveAttackSchema).max(16).optional(),
  rtc: duelLiveRtcSchema.optional(),
  hockey: duelLiveHockeySchema.optional(),
  board: duelLiveBoardSchema.optional(),
  updatedAt: z.number().int().min(0).optional(),
})
