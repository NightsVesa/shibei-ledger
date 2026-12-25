/** 金额为 bigint 整数分，记账日为 date，余额由流水推导，周期账目由唯一索引防重。 */
import { sql, type SQL } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'

import type { GameDuelLiveState } from '../shared/contracts.ts'
import {
  ACCOUNT_KINDS,
  ACCOUNT_OWNER_KINDS,
  AI_PROTOCOLS,
  CATEGORY_KINDS,
  FONT_PRESETS,
  GAME_DUEL_MODES,
  GAME_DUEL_STATUSES,
  MULTIPLAYER_GAME_SLUGS,
  RECURRENCE_FREQUENCIES,
  SUBSCRIPTION_CYCLES,
  SUBSCRIPTION_STATUSES,
  THEME_PRESETS,
  TRANSACTION_KINDS,
  type AccountKind,
  type AccountOwnerKind,
  type AiProtocol,
  type CategoryKind,
  type FontPreset,
  type GameDuelMode,
  type GameDuelStatus,
  type MultiplayerGameSlug,
  type RecurrenceFrequency,
  type SubscriptionCycle,
  type SubscriptionStatus,
  type ThemeId,
  type ThemePreset,
  type TransactionKind,
} from '../shared/domain.ts'

export {
  ACCOUNT_KINDS,
  ACCOUNT_OWNER_KINDS,
  AI_PROTOCOLS,
  CATEGORY_KINDS,
  FONT_PRESETS,
  GAME_DUEL_MODES,
  GAME_DUEL_STATUSES,
  MULTIPLAYER_GAME_SLUGS,
  RECURRENCE_FREQUENCIES,
  SUBSCRIPTION_CYCLES,
  SUBSCRIPTION_STATUSES,
  THEME_PRESETS,
  TRANSACTION_KINDS,
}
export type {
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
  ThemePreset,
  TransactionKind,
}

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()

/** DDL 不支持参数占位符，CHECK 列表仅使用已转义的编译期枚举常量。 */
function inList(values: readonly string[]): SQL {
  return sql.raw(values.map((value) => `'${value.replace(/'/g, "''")}'`).join(', '))
}

export const members = pgTable(
  'members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    seedKey: text('seed_key'),
    sortOrder: integer('sort_order').notNull().default(0),
    theme: text('theme').notNull().default('classic').$type<ThemeId>(),
    font: text('font').notNull().default('pixel').$type<FontPreset>(),
    backgroundImage: text('background_image'),
    backgroundImageUpdatedAt: timestamp('background_image_updated_at', { withTimezone: true }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('members_name_not_blank', sql`btrim(${t.name}) <> ''`),
    check('members_theme_valid', sql`${t.theme} ~ '^[a-z0-9][a-z0-9-]{0,47}$'`),
    check('members_font_valid', sql`${t.font} in (${inList(FONT_PRESETS)})`),
    check(
      'members_background_image_valid',
      sql`${t.backgroundImage} is null or (char_length(${t.backgroundImage}) <= 600000 and ${t.backgroundImage} ~ '^data:image/(webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$')`,
    ),
    index('members_active_idx').on(t.archivedAt, t.sortOrder),
    uniqueIndex('members_seed_key_unique').on(t.seedKey).where(sql`${t.seedKey} is not null`),
    uniqueIndex('members_active_name_unique').on(t.name).where(sql`${t.archivedAt} is null`),
  ],
)

// 
// 账户
// 

export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    kind: text('kind').notNull().$type<AccountKind>(),
    ownerKind: text('owner_kind').notNull().default('unassigned').$type<AccountOwnerKind>(),
    memberId: uuid('member_id').references(() => members.id, { onDelete: 'set null' }),
    /** lucide 图标名 */
    icon: text('icon').notNull().default('Wallet'),
    /** 预置账户的稳定标识，不随用户改名变化。 */
    seedKey: text('seed_key'),
    /** 初始余额，信用卡欠款为负数。 */
    initialBalanceCents: bigint('initial_balance_cents', { mode: 'number' }).notNull().default(0),
    /** 是否计入净资产（例如「投资」账户的钱并未消失，但你可能不想混进日常余额） */
    includeInNetWorth: boolean('include_in_net_worth').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    /** 归档而非删除：有流水引用的账户不能消失，否则历史账目会失去上下文 */
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('accounts_name_not_blank', sql`btrim(${t.name}) <> ''`),
    check('accounts_kind_valid', sql`${t.kind} in (${inList(ACCOUNT_KINDS)})`),
    check('accounts_owner_kind_valid', sql`${t.ownerKind} in (${inList(ACCOUNT_OWNER_KINDS)})`),
    check('accounts_owner_member_match', sql`(${t.ownerKind} = 'member') = (${t.memberId} is not null)`),
    index('accounts_active_idx').on(t.archivedAt, t.sortOrder),
    uniqueIndex('accounts_seed_key_unique')
      .on(t.seedKey)
      .where(sql`${t.seedKey} is not null`),
  ],
)

// 
// 分类（两级：一级是「科目」，二级是「子目」）
// 

export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** null 表示一级分类 */
    // 自引用必须标注 AnyPgColumn：类型推导时 categories 自身还没构造完
    parentId: uuid('parent_id').references((): AnyPgColumn => categories.id, {
      // 删一个科目就带走它的子目；子目若有流水，会被 transactions 的 restrict 拦住。
      onDelete: 'cascade',
    }),
    kind: text('kind').notNull().$type<CategoryKind>(),
    defaultShared: boolean('default_shared').notNull().default(false),
    name: text('name').notNull(),
    /** 预置分类的稳定标识，用于补齐缺失项，不覆盖名称与归档状态。 */
    seedKey: text('seed_key'),
    /** 只有一级分类带图标。详见 db/seed-data.ts 的说明。 */
    icon: text('icon'),
    sortOrder: integer('sort_order').notNull().default(0),
    /** 预置分类：可改名可归档，但界面上会提示「这是内置的」 */
    isSystem: boolean('is_system').notNull().default(false),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    check('categories_name_not_blank', sql`btrim(${t.name}) <> ''`),
    check('categories_kind_valid', sql`${t.kind} in (${inList(CATEGORY_KINDS)})`),
    check('categories_not_own_parent', sql`${t.parentId} is null or ${t.id} <> ${t.parentId}`),
    index('categories_parent_idx').on(t.parentId, t.sortOrder),
    /** 外键引用目标须为表内 UNIQUE，确保在外键创建前生效。 */
    unique('categories_id_kind_unique').on(t.id, t.kind),
    /** 父子分类类型一致；parentId 为空时 MATCH SIMPLE 自动跳过。 */
    foreignKey({
      columns: [t.parentId, t.kind],
      foreignColumns: [t.id, t.kind],
      name: 'categories_parent_kind_fk',
    }).onDelete('cascade'),
    // 同一层级下不允许重名。拆成两个 partial unique index 是因为 SQL 里
    // NULL 互不相等，unique (kind, parent_id, name) 挡不住一级分类重复。
    uniqueIndex('categories_root_unique')
      .on(t.kind, t.name)
      .where(sql`${t.parentId} is null and ${t.archivedAt} is null`),
    uniqueIndex('categories_child_unique')
      .on(t.parentId, t.name)
      .where(sql`${t.parentId} is not null and ${t.archivedAt} is null`),
    uniqueIndex('categories_seed_key_unique')
      .on(t.seedKey)
      .where(sql`${t.seedKey} is not null`),
  ],
)

// 
// 周期记账规则
// 

export const recurringRules = pgTable(
  'recurring_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    memberId: uuid('member_id').references(() => members.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull().$type<TransactionKind>(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'cascade' }),
    toAccountId: uuid('to_account_id').references(() => accounts.id, { onDelete: 'cascade' }),
    note: text('note').notNull().default(''),

    frequency: text('frequency').notNull().$type<RecurrenceFrequency>(),
    /** 每 N 个周期一次（intervalCount=2 且 monthly 即「隔月」） */
    intervalCount: integer('interval_count').notNull().default(1),
    /** monthly 用：几号。当月没有这一天时取当月最后一天。 */
    dayOfMonth: smallint('day_of_month'),
    /** weekly 用：0=周日 */
    dayOfWeek: smallint('day_of_week'),

    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on'),
    /** 补生成的水位线：只补到这一天为止 */
    lastGeneratedOn: date('last_generated_on'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('recurring_amount_positive', sql`${t.amountCents} > 0`),
    check('recurring_kind_valid', sql`${t.kind} in (${inList(TRANSACTION_KINDS)})`),
    check('recurring_frequency_valid', sql`${t.frequency} in (${inList(RECURRENCE_FREQUENCIES)})`),
    check('recurring_interval_positive', sql`${t.intervalCount} >= 1`),
    check('recurring_ends_after_starts', sql`${t.endsOn} is null or ${t.endsOn} >= ${t.startsOn}`),
    check('recurring_day_of_month_range', sql`${t.dayOfMonth} is null or ${t.dayOfMonth} between 1 and 31`),
    check('recurring_day_of_week_range', sql`${t.dayOfWeek} is null or ${t.dayOfWeek} between 0 and 6`),
    /** 每月须指定几号，每周须指定星期；每日与每年按开始日期计算。 */
    check(
      'recurring_schedule_complete',
      sql`(${t.frequency} <> 'monthly' or ${t.dayOfMonth} is not null)
          and (${t.frequency} <> 'weekly' or ${t.dayOfWeek} is not null)`,
    ),
    check(
      'recurring_transfer_shape',
      sql`(${t.kind} <> 'transfer') or (${t.categoryId} is null and ${t.toAccountId} is not null)`,
    ),
    // 周期规则须满足与流水相同的转账约束，避免生成时整批回滚。
    check(
      'recurring_transfer_needs_two_accounts',
      sql`(${t.kind} <> 'transfer') or (${t.accountId} is not null and ${t.accountId} <> ${t.toAccountId})`,
    ),
    // 与流水同理：规则的 kind 必须与它的分类一致
    foreignKey({
      columns: [t.categoryId, t.kind],
      foreignColumns: [categories.id, categories.kind],
      name: 'recurring_category_kind_fk',
    }).onDelete('cascade'),
    index('recurring_pending_idx').on(t.isActive, t.startsOn),
  ],
)

// 
// 流水
// 

export const transactions = pgTable(
  'transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    memberId: uuid('member_id').references(() => members.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull().$type<TransactionKind>(),
    /** 恒为正数，方向由 kind 表达 */
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    /** 记账日 */
    occurredOn: date('occurred_on').notNull(),

    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'restrict' }),
    /** 转出账户；支出/收入的账户可以是 null（不是每个人都关心钱从哪出） */
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'restrict' }),
    /** 转入账户，仅转账使用 */
    toAccountId: uuid('to_account_id').references(() => accounts.id, { onDelete: 'restrict' }),
    /** 由哪条周期规则生成；null 表示手工记账 */
    recurringRuleId: uuid('recurring_rule_id').references(() => recurringRules.id, {
      // 删规则不删历史账目：已生成的流水是真实的账，规则只是个模板
      onDelete: 'set null',
    }),
    note: text('note').notNull().default(''),

    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('txn_amount_positive', sql`${t.amountCents} > 0`),
    check('txn_kind_valid', sql`${t.kind} in (${inList(TRANSACTION_KINDS)})`),
    check(
      'txn_transfer_shape',
      sql`(${t.kind} <> 'transfer') or (${t.categoryId} is null and ${t.toAccountId} is not null)`,
    ),
    check(
      'txn_nontransfer_shape',
      sql`(${t.kind} = 'transfer') or (${t.toAccountId} is null)`,
    ),
    check(
      'txn_transfer_needs_two_accounts',
      sql`(${t.kind} <> 'transfer') or (${t.accountId} is not null and ${t.accountId} <> ${t.toAccountId})`,
    ),

    // 索引顺序匹配流水页的日期与记录时间倒序查询。
    index('txn_occurred_idx').on(t.occurredOn.desc(), t.createdAt.desc(), t.id.desc()),
    index('txn_category_idx').on(t.categoryId, t.occurredOn),
    index('txn_member_occurred_idx').on(t.memberId, t.occurredOn),
    index('txn_account_idx').on(t.accountId, t.occurredOn),
    // 转入与转出两侧均建索引，支持余额查询的 BitmapOr。
    index('txn_to_account_idx').on(t.toAccountId, t.occurredOn),

    /** 流水与分类类型须一致；未分类或转账由 MATCH SIMPLE 跳过。 */
    foreignKey({
      columns: [t.categoryId, t.kind],
      foreignColumns: [categories.id, categories.kind],
      name: 'txn_category_kind_fk',
    }).onDelete('restrict'),

    // 同一规则在同一天最多生成一笔账目。
    uniqueIndex('txn_recurring_unique')
      .on(t.recurringRuleId, t.occurredOn)
      .where(sql`${t.recurringRuleId} is not null`),
  ],
)

//
// 退款明细（隶属于某一笔支出流水，支持全额与多次部分退款）
//

export const transactionRefunds = pgTable(
  'transaction_refunds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
    /** 恒为正数（分），累计退款总额由触发器与应用层共同保证不超过原支出金额 */
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    /** 退款到账日 */
    occurredOn: date('occurred_on').notNull(),
    /** 退款入账账户，默认同原付款账户，允许改选或为空 */
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'restrict' }),
    note: text('note').notNull().default(''),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('transaction_refunds_amount_positive', sql`${t.amountCents} > 0`),
    index('transaction_refunds_txn_idx').on(t.transactionId, t.occurredOn, t.createdAt),
    index('transaction_refunds_occurred_idx').on(t.occurredOn.desc(), t.createdAt.desc(), t.id.desc()),
    index('transaction_refunds_account_idx').on(t.accountId, t.occurredOn),
  ],
)

// 
// 预算
// 

export const budgets = pgTable(
  'budgets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** 该月 1 号。用 date 而不是 'YYYY-MM' 文本，月份区间查询才能走索引。 */
    periodMonth: date('period_month').notNull(),
    /** null 表示总预算 */
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'cascade' }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('budgets_amount_positive', sql`${t.amountCents} > 0`),
    check('budgets_period_is_first_day', sql`extract(day from ${t.periodMonth}) = 1`),
    uniqueIndex('budgets_overall_unique')
      .on(t.periodMonth)
      .where(sql`${t.categoryId} is null`),
    uniqueIndex('budgets_category_unique')
      .on(t.periodMonth, t.categoryId)
      .where(sql`${t.categoryId} is not null`),
  ],
)

//
// AI 渠道
//

export const aiChannels = pgTable(
  'ai_channels',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    protocol: text('protocol').notNull().$type<AiProtocol>(),
    baseUrl: text('base_url').notNull(),
    apiKey: text('api_key').notNull(),
    model: text('model').notNull(),
    isActive: boolean('is_active').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('ai_channels_name_not_blank', sql`btrim(${t.name}) <> ''`),
    check('ai_channels_protocol_valid', sql`${t.protocol} in (${inList(AI_PROTOCOLS)})`),
    check('ai_channels_base_url_not_blank', sql`btrim(${t.baseUrl}) <> ''`),
    check('ai_channels_api_key_not_blank', sql`btrim(${t.apiKey}) <> ''`),
    check('ai_channels_model_not_blank', sql`btrim(${t.model}) <> ''`),
    /** 同一时刻最多只有一个启用的 AI 渠道。 */
    uniqueIndex('ai_channels_single_active_unique')
      .on(t.isActive)
      .where(sql`${t.isActive} = true`),
  ],
)

//
// 订阅付费管理
//

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    /** lucide 图标名 */
    icon: text('icon').notNull().default('Repeat'),
    /** null 表示「共同」订阅，与流水、周期规则保持一致 */
    memberId: uuid('member_id').references(() => members.id, { onDelete: 'restrict' }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    billingCycle: text('billing_cycle').notNull().$type<SubscriptionCycle>(),
    status: text('status').notNull().default('active').$type<SubscriptionStatus>(),
    /** 首次/基准扣费日，同时决定月付几号或周付星期几 */
    startedOn: date('started_on').notNull(),
    /** 试用期到期日（仅 status = 'trial' 时必填） */
    trialEndsOn: date('trial_ends_on'),
    /** 取消订阅日期（可选记录） */
    cancelledOn: date('cancelled_on'),
    /** 提前几天在应用内高亮提醒；null 表示关闭提醒 */
    remindDaysBefore: smallint('remind_days_before').default(3),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    /** 是否联动周期记账自动生成流水 */
    autoRecord: boolean('auto_record').notNull().default(false),
    /** 独占关联的周期记账规则；规则被删时仅清空关联，不影响历史流水 */
    recurringRuleId: uuid('recurring_rule_id').references(() => recurringRules.id, {
      onDelete: 'set null',
    }),
    /** 可选的管理或退订链接，仅允许 http(s) */
    url: text('url'),
    note: text('note').notNull().default(''),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('subscriptions_name_not_blank', sql`btrim(${t.name}) <> ''`),
    check('subscriptions_amount_positive', sql`${t.amountCents} > 0`),
    check('subscriptions_cycle_valid', sql`${t.billingCycle} in (${inList(SUBSCRIPTION_CYCLES)})`),
    check('subscriptions_status_valid', sql`${t.status} in (${inList(SUBSCRIPTION_STATUSES)})`),
    check(
      'subscriptions_trial_ends_required',
      sql`${t.status} <> 'trial' or ${t.trialEndsOn} is not null`,
    ),
    check(
      'subscriptions_remind_days_range',
      sql`${t.remindDaysBefore} is null or ${t.remindDaysBefore} between 0 and 30`,
    ),
    index('subscriptions_status_idx').on(t.status, t.createdAt),
    index('subscriptions_member_idx').on(t.memberId, t.status),
    uniqueIndex('subscriptions_recurring_rule_unique')
      .on(t.recurringRuleId)
      .where(sql`${t.recurringRuleId} is not null`),
  ],
)

//
// 双人小游戏对战邀请与战绩
//

export const gameDuels = pgTable(
  'game_duels',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gameSlug: text('game_slug').notNull().$type<MultiplayerGameSlug>(),
    mode: text('mode').notNull().default('duel-seed').$type<GameDuelMode>(),
    status: text('status').notNull().default('pending').$type<GameDuelStatus>(),
    seed: integer('seed').notNull(),
    challengerMemberId: uuid('challenger_member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    opponentMemberId: uuid('opponent_member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    challengerScore: integer('challenger_score'),
    opponentScore: integer('opponent_score'),
    winnerMemberId: uuid('winner_member_id').references(() => members.id, { onDelete: 'set null' }),
    isDraw: boolean('is_draw').notNull().default(false),
    liveState: jsonb('live_state').$type<GameDuelLiveState | null>(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('game_duels_slug_valid', sql`${t.gameSlug} in (${inList(MULTIPLAYER_GAME_SLUGS)})`),
    check('game_duels_mode_valid', sql`${t.mode} in (${inList(GAME_DUEL_MODES)})`),
    check('game_duels_status_valid', sql`${t.status} in (${inList(GAME_DUEL_STATUSES)})`),
    check('game_duels_distinct_members', sql`${t.challengerMemberId} <> ${t.opponentMemberId}`),
    check('game_duels_seed_positive', sql`${t.seed} > 0`),
    index('game_duels_opponent_status_idx').on(t.opponentMemberId, t.status, t.createdAt),
    index('game_duels_created_idx').on(t.createdAt.desc()),
  ],
)

// 
// 推导类型
// 

export type Member = typeof members.$inferSelect
export type NewMember = typeof members.$inferInsert
export type Account = typeof accounts.$inferSelect
export type NewAccount = typeof accounts.$inferInsert
export type Category = typeof categories.$inferSelect
export type NewCategory = typeof categories.$inferInsert
export type Transaction = typeof transactions.$inferSelect
export type NewTransaction = typeof transactions.$inferInsert
export type TransactionRefund = typeof transactionRefunds.$inferSelect
export type NewTransactionRefund = typeof transactionRefunds.$inferInsert
export type Budget = typeof budgets.$inferSelect
export type NewBudget = typeof budgets.$inferInsert
export type RecurringRule = typeof recurringRules.$inferSelect
export type NewRecurringRule = typeof recurringRules.$inferInsert
export type AiChannel = typeof aiChannels.$inferSelect
export type NewAiChannel = typeof aiChannels.$inferInsert
export type Subscription = typeof subscriptions.$inferSelect
export type NewSubscription = typeof subscriptions.$inferInsert
export type GameDuel = typeof gameDuels.$inferSelect
export type NewGameDuel = typeof gameDuels.$inferInsert

/** 供 drizzle() 使用，启用 db.query.* 的类型推导 */
export const schema = {
  members,
  accounts,
  categories,
  transactions,
  transactionRefunds,
  budgets,
  recurringRules,
  aiChannels,
  subscriptions,
  gameDuels,
}
