/**
 * 小游戏双人对战数据与挑战码工具：
 * 1. 管理本地 1P / 2P 昵称与对战历史（仅保存在当前浏览器 localStorage，不影响记账数据）。
 * 2. 编解码跨设备「同种子好友挑战码」，无需后端房间服务即可实现公平同局 PK。
 */
import type { MinigameConfig, MinigameMode } from '@/config/games'

export const DUEL_PLAYERS_STORAGE_KEY = 'shibei_arcade_duel_players_v1'
export const DUEL_HISTORY_STORAGE_KEY = 'shibei_arcade_duel_history_v1'

const CHALLENGE_PREFIX = 'SB1.'
const MAX_HISTORY_ITEMS = 20

export type DuelWinner = 'p1' | 'p2' | 'draw'

export interface DuelPlayers {
  p1: string
  p2: string
}

export interface DuelMatchRecord {
  readonly id: string
  readonly gameId: string
  readonly gameTitle: string
  readonly mode: 'duel-local' | 'duel-seed' | 'duel-online'
  readonly p1Name: string
  readonly p2Name: string
  readonly p1Score: number
  readonly p2Score: number
  readonly winner: DuelWinner
  readonly playedAt: string
}

export interface DuelChallengePayload {
  readonly v: 1
  readonly slug: string
  readonly seed: number
  readonly challenger: string
  readonly score: number
  readonly durationSec?: number
  readonly metric?: 'score' | 'time'
}

export interface DuelSummary {
  readonly total: number
  readonly p1Wins: number
  readonly p2Wins: number
  readonly draws: number
}

export const DEFAULT_DUEL_PLAYERS: DuelPlayers = {
  p1: '红方',
  p2: '蓝方',
}

function sanitizePlayerName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim().slice(0, 12)
  return trimmed.length > 0 ? trimmed : fallback
}

export function loadDuelPlayers(): DuelPlayers {
  try {
    const raw = window.localStorage.getItem(DUEL_PLAYERS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_DUEL_PLAYERS }
    const parsed = JSON.parse(raw) as Record<string, unknown>
    return {
      p1: sanitizePlayerName(parsed.p1, DEFAULT_DUEL_PLAYERS.p1),
      p2: sanitizePlayerName(parsed.p2, DEFAULT_DUEL_PLAYERS.p2),
    }
  } catch {
    return { ...DEFAULT_DUEL_PLAYERS }
  }
}

export function saveDuelPlayers(players: Partial<DuelPlayers>): DuelPlayers {
  const next: DuelPlayers = {
    p1: sanitizePlayerName(players.p1, DEFAULT_DUEL_PLAYERS.p1),
    p2: sanitizePlayerName(players.p2, DEFAULT_DUEL_PLAYERS.p2),
  }
  try {
    window.localStorage.setItem(DUEL_PLAYERS_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // 无痕模式或存储受限时静默忽略
  }
  return next
}

export function loadDuelHistory(): DuelMatchRecord[] {
  try {
    const raw = window.localStorage.getItem(DUEL_HISTORY_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is DuelMatchRecord => {
      if (typeof item !== 'object' || item === null) return false
      const rec = item as Record<string, unknown>
      return (
        typeof rec.id === 'string' &&
        typeof rec.gameId === 'string' &&
        typeof rec.gameTitle === 'string' &&
        (rec.mode === 'duel-local' || rec.mode === 'duel-seed' || rec.mode === 'duel-online') &&
        typeof rec.p1Name === 'string' &&
        typeof rec.p2Name === 'string' &&
        typeof rec.p1Score === 'number' &&
        typeof rec.p2Score === 'number' &&
        (rec.winner === 'p1' || rec.winner === 'p2' || rec.winner === 'draw') &&
        typeof rec.playedAt === 'string'
      )
    })
  } catch {
    return []
  }
}

export function recordDuelMatch(
  input: Omit<DuelMatchRecord, 'id' | 'playedAt'> & { id?: string; playedAt?: string },
): DuelMatchRecord[] {
  const entry: DuelMatchRecord = {
    id: input.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    gameId: input.gameId,
    gameTitle: input.gameTitle,
    mode: input.mode,
    p1Name: sanitizePlayerName(input.p1Name, DEFAULT_DUEL_PLAYERS.p1),
    p2Name: sanitizePlayerName(input.p2Name, DEFAULT_DUEL_PLAYERS.p2),
    p1Score: Number.isFinite(input.p1Score) ? Math.max(0, Math.round(input.p1Score)) : 0,
    p2Score: Number.isFinite(input.p2Score) ? Math.max(0, Math.round(input.p2Score)) : 0,
    winner: input.winner,
    playedAt: input.playedAt ?? new Date().toISOString(),
  }
  const next = [entry, ...loadDuelHistory()].slice(0, MAX_HISTORY_ITEMS)
  try {
    window.localStorage.setItem(DUEL_HISTORY_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // 忽略本地存储写入失败
  }
  return next
}

export function clearDuelHistory(): void {
  try {
    window.localStorage.removeItem(DUEL_HISTORY_STORAGE_KEY)
  } catch {
    // 忽略本地存储清除失败
  }
}

export function summarizeDuelRecord(history: readonly DuelMatchRecord[]): DuelSummary {
  let p1Wins = 0
  let p2Wins = 0
  let draws = 0
  for (const item of history) {
    if (item.winner === 'p1') p1Wins += 1
    else if (item.winner === 'p2') p2Wins += 1
    else draws += 1
  }
  return {
    total: history.length,
    p1Wins,
    p2Wins,
    draws,
  }
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function fromBase64Url(token: string): string | null {
  try {
    const padded = token.replace(/-/g, '+').replace(/_/g, '/')
    const padLength = (4 - (padded.length % 4)) % 4
    const binary = atob(padded + '='.repeat(padLength))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

export function encodeDuelChallenge(payload: Omit<DuelChallengePayload, 'v'>): string {
  const normalized: DuelChallengePayload = {
    v: 1,
    slug: payload.slug.trim(),
    seed: Math.abs(Math.floor(payload.seed)) % 2147483647 || 1337,
    challenger: sanitizePlayerName(payload.challenger, DEFAULT_DUEL_PLAYERS.p1),
    score: Math.max(0, Math.round(payload.score)),
    ...(payload.durationSec !== undefined
      ? { durationSec: Math.max(1, Math.round(payload.durationSec)) }
      : {}),
    ...(payload.metric ? { metric: payload.metric } : {}),
  }
  return CHALLENGE_PREFIX + toBase64Url(JSON.stringify(normalized))
}

/** 支持直接解析 SB1.xxx 挑战码，或包含 ?challenge=SB1.xxx 的完整分享链接/文本。 */
export function decodeDuelChallenge(raw: string): DuelChallengePayload | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  let token = trimmed
  const match = trimmed.match(/SB1\.[A-Za-z0-9_-]+/)
  if (match) {
    token = match[0]
  } else if (!token.startsWith(CHALLENGE_PREFIX)) {
    return null
  }

  const decoded = fromBase64Url(token.slice(CHALLENGE_PREFIX.length))
  if (!decoded) return null

  try {
    const parsed = JSON.parse(decoded) as Record<string, unknown>
    if (parsed.v !== 1) return null
    if (typeof parsed.slug !== 'string' || !/^[a-z0-9-]+$/.test(parsed.slug)) return null
    if (typeof parsed.seed !== 'number' || !Number.isFinite(parsed.seed)) return null
    if (typeof parsed.score !== 'number' || !Number.isFinite(parsed.score) || parsed.score < 0) return null
    if (
      parsed.metric !== undefined &&
      parsed.metric !== 'score' &&
      parsed.metric !== 'time'
    ) {
      return null
    }
    return {
      v: 1,
      slug: parsed.slug,
      seed: Math.abs(Math.floor(parsed.seed)) % 2147483647 || 1337,
      challenger: sanitizePlayerName(parsed.challenger, DEFAULT_DUEL_PLAYERS.p1),
      score: Math.round(parsed.score),
      ...(typeof parsed.durationSec === 'number' && Number.isFinite(parsed.durationSec)
        ? { durationSec: Math.max(1, Math.round(parsed.durationSec)) }
        : {}),
      ...(parsed.metric ? { metric: parsed.metric } : {}),
    }
  } catch {
    return null
  }
}

export interface MinigameEntryUrlOptions {
  mode?: MinigameMode
  players?: DuelPlayers
  challengeCode?: string | null
  seed?: number | null
  duelId?: string | null
  role?: 'challenger' | 'opponent' | null
}

/**
 * 组装游戏 iframe 入口地址。
 * 默认单人无参数时原样返回 game.entryUrl，保持静态路径简洁并兼容已有路由测试。
 */
export function buildMinigameEntryUrl(
  game: MinigameConfig,
  options: MinigameEntryUrlOptions = {},
): string {
  const mode = options.mode && game.modes.includes(options.mode) ? options.mode : 'solo'
  const challenge = options.challengeCode?.trim() || ''
  const duelId = options.duelId?.trim() || ''
  const seed = options.seed && Number.isFinite(options.seed) && options.seed > 0 ? Math.floor(options.seed) : null

  if (mode === 'solo' && !challenge && !duelId && !seed) {
    return game.entryUrl
  }

  const params = new URLSearchParams()
  params.set('mode', mode)
  if (options.players) {
    params.set('p1', sanitizePlayerName(options.players.p1, DEFAULT_DUEL_PLAYERS.p1))
    params.set('p2', sanitizePlayerName(options.players.p2, DEFAULT_DUEL_PLAYERS.p2))
  }
  if (seed) {
    params.set('seed', String(seed))
  }
  if (duelId) {
    params.set('duelId', duelId)
  }
  if (options.role) {
    params.set('role', options.role)
  }
  if (challenge) {
    params.set('challenge', challenge)
  }
  return `${game.entryUrl}?${params.toString()}`
}
