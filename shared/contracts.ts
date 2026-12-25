/** 前后端共用的接口类型，仅包含类型定义。 */
import type {
  AccountKind,
  AccountOwnerKind,
  AiProtocol,
  CategoryKind,
  FontPreset,
  GameDuelMode,
  GameDuelStatus,
  MultiplayerGameSlug,
  RecurrenceFrequency,
  SubscriptionCycle,
  SubscriptionStatus,
  ThemeId,
  TransactionKind,
} from './domain.ts'
export type { ThemeCatalogResponse, ThemeDefinition } from './themes.ts'

export interface MemberDto {
  id: string
  name: string
  sortOrder: number
  archived: boolean
  transactionCount: number
  theme?: ThemeId
  font?: FontPreset
  hasBackgroundImage?: boolean
  backgroundImageVersion?: string | null
}

export interface MemberBackgroundResponse {
  backgroundImage: string | null
  version: string | null
}

export interface MembersResponse {
  primaryMemberId: string
  members: MemberDto[]
}

export interface OwnerBreakdownItemDto extends MonthTotalsDto {
  ownerKey: 'shared' | string
  label: string
  expenseShare: number
  incomeShare: number
}

export interface AccountDto {
  ownerKind: AccountOwnerKind
  memberId: string | null
  memberName: string | null
  id: string
  name: string
  kind: AccountKind
  icon: string
  /** 启用账簿时该账户已有的余额 */
  initialBalanceCents: number
  /** 由流水推导的当前余额 */
  balanceCents: number
  includeInNetWorth: boolean
  sortOrder: number
  archived: boolean
  transactionCount: number
}

export interface CategoryDto {
  id: string
  name: string
  kind: CategoryKind
  /** null 表示一级分类 */
  parentId: string | null
  /** 只有一级分类带图标 */
  icon: string | null
  sortOrder: number
  /** 预置分类：可改名可归档，但界面上会标注「内置」 */
  isSystem: boolean
  defaultShared: boolean
  archived: boolean
}

export interface CategoryTreeDto {
  expense: CategoryNodeDto[]
  income: CategoryNodeDto[]
}

export interface CategoryNodeDto {
  id: string
  name: string
  icon: string | null
  isSystem: boolean
  defaultShared: boolean
  children: CategoryChildDto[]
}

export interface CategoryChildDto {
  id: string
  name: string
  isSystem: boolean
  defaultShared: boolean
}

export interface TransactionRefundDto {
  id: string
  transactionId: string
  amountCents: number
  occurredOn: string
  accountId: string | null
  accountName: string | null
  note: string
  createdAt: string
}

/** 退款日流水条目：在退款发生当天的小票中展示，不计入当日收支合计。 */
export interface DayRefundDto extends TransactionRefundDto {
  transactionOccurredOn: string
  transactionAmountCents: number
  transactionKind: 'expense'
  memberId: string | null
  memberName: string | null
  categoryId: string | null
  categoryName: string | null
  parentCategoryId: string | null
  parentCategoryName: string | null
  categoryIcon: string | null
  transactionNote: string
}

export interface TransactionDto {
  memberId: string | null
  memberName: string | null
  id: string
  kind: TransactionKind
  amountCents: number
  /** 已退款总额（分），仅支出可能大于 0 */
  refundedCents?: number
  /** 退款明细列表 */
  refunds?: TransactionRefundDto[]
  occurredOn: string
  note: string
  categoryId: string | null
  categoryName: string | null
  /** 分类的父级名，用于在详情里显示「餐饮 › 午餐」 */
  parentCategoryId: string | null
  parentCategoryName: string | null
  /** 一级分类的图标名，流水行左侧取它 */
  categoryIcon: string | null
  accountId: string | null
  accountName: string | null
  toAccountId: string | null
  toAccountName: string | null
  recurringRuleId: string | null
  /** 记录时间。同日内排序与「最近加入」展示用得上。 */
  createdAt: string
}

/** 按日分组 —— 账簿的「日结」结构 */
export interface DayGroupDto {
  date: string
  expenseCents: number
  incomeCents: number
  items: TransactionDto[]
  /** 当日到账的退款记录（仅作流水核对，已抵扣原账单支出，不计入当日收支合计） */
  refundItems?: DayRefundDto[]
  /** 当天记录未加载完整时为 true，界面不得展示全天合计。 */
  partial: boolean
}

export interface MonthTotalsDto {
  expenseCents: number
  incomeCents: number
  /** 收入 − 支出 */
  balanceCents: number
  count: number
}

export interface TransactionListResponse {
  from: string
  to: string
  /** 本次返回的条数上限 */
  limit: number
  /** 区间仍有未加载记录，界面须注明当前范围。 */
  hasMore: boolean
  /** 该区间内的总条数（不受 limit 影响），可用于判断是否有遗漏 */
  totalCount: number
  /** 仅返回记录的合计，区间全量合计使用 summary 接口。 */
  totals: MonthTotalsDto
  days: DayGroupDto[]
}

export interface SummaryResponse {
  ownerBreakdown?: OwnerBreakdownItemDto[]
  month: string
  from: string
  to: string
  totals: MonthTotalsDto
  /** 日均支出（按当月已过天数算） */
  averageDailyExpenseCents: number
  /** 本月最近几笔，供概览页使用 */
  recent: TransactionDto[]
}

export interface AccountsResponse {
  accounts: AccountDto[]
  /** 计入净资产的余额合计 */
  netWorthCents: number
}

export interface CategoriesResponse {
  tree: CategoryTreeDto
  /** 平铺列表，便于前端按 id 查名字 */
  all: CategoryDto[]
}

// 统计

/** 分类占比使用 0 至 1 的小数。 */
export interface CategoryShareDto {
  /** 一级分类的 id；无分类的流水归入 categoryId = null 那一项 */
  categoryId: string | null
  name: string
  icon: string | null
  amountCents: number
  share: number
  count: number
}

/** 月度趋势的一个点 */
export interface TrendPointDto {
  month: string
  expenseCents: number
  incomeCents: number
  balanceCents: number
}

/** 一天的收支，用于柱状趋势 */
export interface DailyPointDto {
  date: string
  expenseCents: number
  incomeCents: number
}

export interface CategoryChangeDto {
  categoryId: string | null
  name: string
  currentCents: number
  previousCents: number
}

export interface StatsComparisonDto {
  mode: 'same-period' | 'full-month'
  currentFrom: string
  currentTo: string
  previousFrom: string
  previousTo: string
  current: MonthTotalsDto
  previous: MonthTotalsDto
  expenseChanges: CategoryChangeDto[]
  incomeChanges: CategoryChangeDto[]
}

export interface StatsResponse {
  ownerBreakdown?: OwnerBreakdownItemDto[]
  month: string
  from: string
  to: string
  totals: MonthTotalsDto
  /** 应用时区日期，消费习惯与同期比较使用此日期。 */
  today: string
  counts: { expense: number; income: number; transfer: number }
  largestExpenseCents: number
  largestIncomeCents: number
  /** 单笔不超过 20 元（2000 分）的支出合计，用于「拿铁因子」。 */
  smallExpenseCents: number
  futureRecordCount: number
  /** 当前月按相同天数比较，历史月份按整月比较。 */
  comparison: StatsComparisonDto | null
  /** 与 summary 共用日均分母：本月按已过天数，历史月按整月天数。 */
  averageDailyExpenseCents: number
  /** 上月无收支记录时为 null，金额为零时不可计算百分比环比。 */
  previous: TrendPointDto | null
  expenseByCategory: CategoryShareDto[]
  incomeByCategory: CategoryShareDto[]
  /** 所选月份的每日收支，无记录日期补零。 */
  daily: DailyPointDto[]
  /** 以 month 结尾的最近 N 个月（含当月），按时间正序 */
  monthlyTrend: TrendPointDto[]
}

// 预算

export interface BudgetDto {
  id: string
  /** 该月 1 号 */
  periodMonth: string
  /** null 表示总预算 */
  categoryId: string | null
  categoryName: string | null
  categoryIcon: string | null
  amountCents: number
  /** 该月这项已经花掉多少（只算支出） */
  spentCents: number
  /** 剩余 = 预算 − 已花。可以为负 —— 超支就是负数，不需要另一个字段。 */
  remainingCents: number
  txnCount: number
}

export interface BudgetsResponse {
  month: string
  /** 总预算，没设则为 null */
  overall: BudgetDto | null
  categories: BudgetDto[]
}

// 周期记账

export interface RecurringRuleDto {
  memberId: string | null
  memberName: string | null
  id: string
  kind: TransactionKind
  amountCents: number
  categoryId: string | null
  categoryName: string | null
  categoryIcon: string | null
  accountId: string | null
  accountName: string | null
  toAccountId: string | null
  toAccountName: string | null
  note: string
  frequency: RecurrenceFrequency
  intervalCount: number
  dayOfMonth: number | null
  dayOfWeek: number | null
  startsOn: string
  endsOn: string | null
  lastGeneratedOn: string | null
  isActive: boolean
  /** 服务端计算的下次发生日期，停用或无后续日期时为 null。 */
  nextOccurrence: string | null
  /** 已生成的账目数 */
  generatedCount: number
  /** 由订阅管理自动维护的规则附带关联订阅信息 */
  subscriptionId?: string | null
  subscriptionName?: string | null
}

export interface RecurringRulesResponse {
  rules: RecurringRuleDto[]
}

// 订阅管理

export interface SubscriptionDto {
  id: string
  name: string
  icon: string
  memberId: string | null
  memberName: string | null
  amountCents: number
  billingCycle: SubscriptionCycle
  status: SubscriptionStatus
  startedOn: string
  trialEndsOn: string | null
  cancelledOn: string | null
  remindDaysBefore: number | null
  categoryId: string | null
  categoryName: string | null
  parentCategoryName: string | null
  categoryIcon: string | null
  accountId: string | null
  accountName: string | null
  autoRecord: boolean
  recurringRuleId: string | null
  url: string | null
  note: string
  /** 折合每月开销（分） */
  monthlyCents: number
  /** 折合每年开销（分） */
  annualCents: number
  /** 下次扣费日或试用到期日；暂停与取消时为 null */
  nextBillingOn: string | null
  /** 距下次扣费/试用到期的天数（0 表示今天；负数仅表示试用已到期） */
  daysUntilBilling: number | null
  /** 是否进入提醒窗口（含试用过期） */
  isUpcoming: boolean
  /** 试用期已到期但尚未转正或取消 */
  isOverdueTrial: boolean
  createdAt: string
  updatedAt: string
}

export interface SubscriptionCycleBreakdownDto {
  cycle: SubscriptionCycle
  count: number
  monthlyCents: number
  annualCents: number
}

export interface SubscriptionOwnerBreakdownDto {
  ownerKey: 'shared' | string
  label: string
  count: number
  monthlyCents: number
  annualCents: number
  share: number
}

export interface SubscriptionSummaryDto {
  activeCount: number
  trialCount: number
  pausedCount: number
  cancelledCount: number
  /** 生效中订阅折合月均总开销（分） */
  monthlyTotalCents: number
  /** 生效中订阅年化总开销（分） */
  annualTotalCents: number
  /** 试用中订阅转正后预计月均开销（分） */
  trialMonthlyCents: number
  /** 命中提醒窗口的订阅数（含已过期试用） */
  upcomingCount: number
  /** 未来 7 天内（含今天）预计扣费总额（分） */
  upcoming7dCents: number
  /** 未来 30 天内（含今天）预计扣费总额（分） */
  upcoming30dCents: number
  cycleBreakdown: SubscriptionCycleBreakdownDto[]
  ownerBreakdown: SubscriptionOwnerBreakdownDto[]
}

export interface SubscriptionsResponse {
  today: string
  subscriptions: SubscriptionDto[]
  summary: SubscriptionSummaryDto
}

/** POST /api/recurring/run 的结果 */
export interface RecurringRunResponse {
  /** 本轮处理了几条规则 */
  rules: number
  /** 本**轮**新生成了几笔流水 */
  created: number
  /** 仍有待补记账目，调用方可继续请求。 */
  pending: boolean
}

/** GET /api/cron 中单个任务的执行结果 */
export interface CronJobResult {
  /** 任务名，与 server/_lib/cron-jobs.ts 中的清单对应 */
  name: string
  ok: boolean
  /** 本次耗时，便于看哪个任务拖慢整轮 */
  durationMs: number
  /** 任务返回的字段，失败时不返回 */
  result?: Record<string, unknown>
  /** 失败原因，成功时不返回 */
  error?: string
}

/** GET /api/cron 的结果：一次调用按顺序跑完的任务清单 */
export interface CronRunResponse {
  jobs: CronJobResult[]
}

/** POST /api/transactions/ocr 的解析明细 */
export interface OcrTransactionParsedDto {
  memberId?: string | null
  ownerLabel?: string
  ownerSource?: 'explicit' | 'shared_account' | 'shared_category' | 'member_account' | 'default_member' | 'primary_member'
  kind: TransactionKind
  amountCents: number
  occurredOn: string
  /** OCR 文本缺少日期、回退到当天时为 true */
  dateFallback: boolean
  merchant: string | null
  item: string | null
  paymentMethod: string | null
  categoryId: string | null
  categoryName: string | null
  accountId: string | null
  accountName: string | null
  toAccountId: string | null
  toAccountName: string | null
  note: string
  /** 模型自评置信度（0–1） */
  confidence: number
}

/** POST /api/transactions/ocr 的成功响应，供 iOS 快捷指令直接弹出通知或回显 */
export interface OcrTransactionResponse {
  saved: boolean
  transaction: TransactionDto | null
  parsed: OcrTransactionParsedDto
  summary: string
}

// AI 渠道

export interface AiChannelDto {
  id: string
  name: string
  protocol: AiProtocol
  baseUrl: string
  /** 脱敏展示，避免在接口响应中回传明文 API Key */
  apiKeyPreview: string
  model: string
  isActive: boolean
  createdAt: string
  updatedAt: string
}

export interface AiChannelsResponse {
  channels: AiChannelDto[]
}

export interface AiChannelTestResponse {
  ok: true
  parsed: OcrTransactionParsedDto
  summary: string
  durationMs: number
}

/** 非成功响应的错误码使用穷举联合，防止客户端拼写错误。 */
export type ApiErrorCode =
  // 鉴权与请求形状
  | 'unauthorized'
  | 'invalid_key'
  | 'bad_origin'
  | 'method_not_allowed'
  | 'rate_limited'
  | 'network_error'
  | 'not_found'
  | 'invalid_id'
  | 'invalid_input'
  | 'invalid_date'
  | 'invalid_month'
  | 'invalid_range'
  // 数据冲突与引用
  | 'conflict'
  | 'in_use'
  | 'member_not_found'
  | 'member_in_use'
  | 'last_active_member'
  | 'duplicate_member'
  | 'invalid_owner'
  | 'member_limit_reached'
  | 'account_in_use'
  | 'category_in_use'
  | 'system_category'
  | 'duplicate_category'
  | 'too_deep'
  | 'kind_mismatch'
  // 找不到
  | 'account_not_found'
  | 'category_not_found'
  | 'transaction_not_found'
  | 'refund_not_found'
  | 'parent_not_found'
  | 'budget_not_found'
  | 'recurring_not_found'
  | 'subscription_not_found'
  | 'ai_channel_not_found'
  | 'duel_not_found'
  | 'export_too_large'
  // 双人对战
  | 'same_member_duel'
  | 'invalid_duel_transition'
  // 金额、退款与转账形态
  | 'amount_invalid'
  | 'amount_overflow'
  | 'missing_to_account'
  | 'same_account'
  | 'invalid_refund_target'
  | 'refund_exceeds_amount'
  | 'has_refunds'
  // 周期规则与订阅
  | 'invalid_schedule'
  | 'invalid_frequency'
  | 'invalid_subscription'
  // OCR 自动记账
  | 'ocr_parse_failed'
  | 'ai_service_error'
  | 'ai_not_configured'
  // 服务端自身
  | 'insert_failed'
  | 'internal_error'
  | 'missing_env'
  | 'bad_key_hash'
  | 'weak_session_secret'
  | 'weak_cron_secret'

export interface ApiErrorBody {
  error: string
  code: ApiErrorCode
}

export interface GameDuelLiveAttack {
  seq: number
  kind: 'garbage' | 'fog'
  power: number
  at: number
}

export interface GameDuelRtcCandidate {
  candidate: string
  sdpMid?: string | null
  sdpMLineIndex?: number | null
}

export interface GameDuelLiveRtcSignal {
  sessionId: string
  sdp?: string
  sdpType?: 'offer' | 'answer'
  candidates?: GameDuelRtcCandidate[]
  updatedAt: number
}

export interface GameDuelLiveHockeyFrame {
  seq: number
  mx: number
  my: number
  puck?: {
    x: number
    y: number
    vx: number
    vy: number
    lastHit: 'p1' | 'p2' | 'none'
    turbo: number
  }
  p1Score?: number
  p2Score?: number
  p1Big?: number
  p2Big?: number
  p1Wide?: number
  p2Wide?: number
  powerup?: { id: string; x: number; y: number } | null
  paused?: boolean
  matchOver?: boolean
  winner?: 'p1' | 'p2' | null
  at: number
}

export interface GameDuelLiveFruitBall {
  x: number
  y: number
  t: number
  g?: boolean
}

export interface GameDuelLiveBoardSnapshot {
  kind: 'fruit-merge' | 'sheep-stack'
  seq: number
  jar?: { width: number; height: number }
  balls?: GameDuelLiveFruitBall[]
  aimX?: number
  curTier?: number
  danger?: boolean
  removedIds?: number[]
  fogIds?: number[]
  faces?: string[]
  dock?: string[]
}

export type GameDuelSideStatus = 'ready' | 'playing' | 'danger' | 'finished' | 'overflow'

export interface GameDuelSideLiveState {
  playerSession?: string
  stateSeq?: number
  attackAck?: number
  score: number
  progress: number
  remaining?: number
  status: GameDuelSideStatus
  finishedScore?: number
  attacks?: GameDuelLiveAttack[]
  rtc?: GameDuelLiveRtcSignal
  hockey?: GameDuelLiveHockeyFrame
  board?: GameDuelLiveBoardSnapshot
  updatedAt: number
}

export interface GameDuelLiveState {
  startsAt?: number
  challenger: GameDuelSideLiveState | null
  opponent: GameDuelSideLiveState | null
}

export interface GameDuelDto {
  serverTime?: number
  liveScores?: { challenger: number | null; opponent: number | null }
  id: string
  gameSlug: MultiplayerGameSlug
  mode: GameDuelMode
  status: GameDuelStatus
  seed: number
  challengerMemberId: string
  challengerName: string
  opponentMemberId: string
  opponentName: string
  challengerScore: number | null
  opponentScore: number | null
  winnerMemberId: string | null
  winnerName: string | null
  isDraw: boolean
  liveState: GameDuelLiveState | null
  expiresAt: string
  acceptedAt: string | null
  completedAt: string | null
  createdAt: string
}

export interface GameDuelScoreboardItemDto {
  memberId: string
  memberName: string
  wins: number
}

export interface GameDuelsResponse {
  incoming: GameDuelDto[]
  outgoing: GameDuelDto[]
  active: GameDuelDto[]
  history: GameDuelDto[]
  scoreboard: GameDuelScoreboardItemDto[]
  draws: number
}

export interface GameDuelResponse {
  duel: GameDuelDto
}
