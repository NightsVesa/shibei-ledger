/** 前后端共用的业务类型与枚举，数据库使用 text 与 CHECK 约束。 */

export const ACCOUNT_KINDS = ['cash', 'debit', 'credit', 'ewallet', 'investment', 'other'] as const
export type AccountKind = (typeof ACCOUNT_KINDS)[number]

export const ACCOUNT_OWNER_KINDS = ['unassigned', 'member', 'shared'] as const
export type AccountOwnerKind = (typeof ACCOUNT_OWNER_KINDS)[number]
export const ACCOUNT_OWNER_KIND_LABELS: Record<AccountOwnerKind, string> = {
  unassigned: '不限',
  member: '成员',
  shared: '共同',
}

export const LEDGER_ALL_SCOPE = 'all'
export const LEDGER_SHARED_SCOPE = 'shared'
export type LedgerScope = typeof LEDGER_ALL_SCOPE | typeof LEDGER_SHARED_SCOPE | (string & {})

export const TRANSACTION_KINDS = ['expense', 'income', 'transfer'] as const
export type TransactionKind = (typeof TRANSACTION_KINDS)[number]

export const CATEGORY_KINDS = ['expense', 'income'] as const
export type CategoryKind = (typeof CATEGORY_KINDS)[number]

export const RECURRENCE_FREQUENCIES = ['daily', 'weekly', 'monthly', 'yearly'] as const
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number]

export const SUBSCRIPTION_CYCLES = ['weekly', 'monthly', 'quarterly', 'semiannual', 'yearly'] as const
export type SubscriptionCycle = (typeof SUBSCRIPTION_CYCLES)[number]

export const SUBSCRIPTION_STATUSES = ['active', 'trial', 'paused', 'cancelled'] as const
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number]

export const AI_PROTOCOLS = ['openai-compatible', 'openai', 'anthropic'] as const
export type AiProtocol = (typeof AI_PROTOCOLS)[number]

export const FONT_PRESETS = ['pixel', 'sans', 'serif', 'kaiti', 'mono'] as const
export type FontPreset = (typeof FONT_PRESETS)[number]

export const THEME_PRESETS = [
  'classic',
  'charcoal',
  'linen',
  'sage',
  'slate',
  'blush',
  'snow',
  'spring',
  'sakura',
  'starry',
] as const
export type ThemePreset = (typeof THEME_PRESETS)[number]
/** 支持内置主题预设与远程推送的主题标识 */
export type ThemeId = ThemePreset | (string & {})

/** 账户类型的中文名，界面直接取用 */
export const ACCOUNT_KIND_LABELS: Record<AccountKind, string> = {
  cash: '现金',
  debit: '储蓄卡',
  credit: '信用卡',
  ewallet: '电子钱包',
  investment: '投资账户',
  other: '其它',
}

export const TRANSACTION_KIND_LABELS: Record<TransactionKind, string> = {
  expense: '支出',
  income: '收入',
  transfer: '转账',
}

export const AI_PROTOCOL_LABELS: Record<AiProtocol, string> = {
  'openai-compatible': 'OpenAI 兼容',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
}

export const FONT_PRESET_LABELS: Record<FontPreset, string> = {
  pixel: '点阵像素',
  sans: '现代黑体',
  serif: '人文宋体',
  kaiti: '手写楷体',
  mono: '等宽打字机',
}

export const THEME_PRESET_LABELS: Record<ThemePreset, string> = {
  classic: '经典灰台面',
  charcoal: '炭黑桌面',
  linen: '原木暖沙',
  sage: '青苔淡绿',
  slate: '雾蓝晴空',
  blush: '柔雾淡粉',
  snow: '冬日飘雪',
  spring: '新春红韵',
  sakura: '春日落樱',
  starry: '星夜静谧',
}

export const SUBSCRIPTION_CYCLE_LABELS: Record<SubscriptionCycle, string> = {
  weekly: '每周',
  monthly: '每月',
  quarterly: '每季',
  semiannual: '每半年',
  yearly: '每年',
}

export const SUBSCRIPTION_CYCLE_SHORT_LABELS: Record<SubscriptionCycle, string> = {
  weekly: '周付',
  monthly: '月付',
  quarterly: '季付',
  semiannual: '半年付',
  yearly: '年付',
}

export const SUBSCRIPTION_STATUS_LABELS: Record<SubscriptionStatus, string> = {
  active: '生效中',
  trial: '试用中',
  paused: '已暂停',
  cancelled: '已取消',
}

export const GAME_DUEL_STATUSES = [
  'pending',
  'accepted',
  'declined',
  'cancelled',
  'completed',
  'expired',
] as const
export type GameDuelStatus = (typeof GAME_DUEL_STATUSES)[number]

export const GAME_DUEL_MODES = ['duel-local', 'duel-seed', 'duel-online'] as const
export type GameDuelMode = (typeof GAME_DUEL_MODES)[number]

export const MULTIPLAYER_GAME_SLUGS = ['fruit-merge', 'sheep-stack', 'neon-air-hockey'] as const
export type MultiplayerGameSlug = (typeof MULTIPLAYER_GAME_SLUGS)[number]
