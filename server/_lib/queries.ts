/** 联表读取流水及分类、父分类、账户信息，供列表与写入后回读复用。 */
import { and, asc, desc, eq, gt, gte, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { accounts, categories, members, transactionRefunds, transactions } from '../../db/schema.ts'
import { ApiError } from './http.ts'
import type {
  AccountDto,
  CategoryDto,
  DayRefundDto,
  MemberDto,
  TransactionDto,
  TransactionRefundDto,
} from '../../shared/contracts.ts'
import type { AccountKind, AccountOwnerKind, TransactionKind } from '../../shared/domain.ts'
// Neon 客户端使用别名，避免与 Drizzle SQL 模板重名。
import { db, sql as neonSql } from './db.ts'
import { toCents } from './money.ts'

const parentCategory = alias(categories, 'parent_category')
const toAccount = alias(accounts, 'to_account')
const refundAccount = alias(accounts, 'refund_account')

/** 查询投影同时定义返回字段与行类型，保持 DTO 映射的类型检查。 */
const listColumns = {
  id: transactions.id,
  memberId: transactions.memberId,
  memberName: members.name,
  kind: transactions.kind,
  amountCents: transactions.amountCents,
  occurredOn: transactions.occurredOn,
  note: transactions.note,
  createdAt: transactions.createdAt,
  categoryId: transactions.categoryId,
  categoryName: categories.name,
  categoryIcon: categories.icon,
  parentCategoryId: categories.parentId,
  parentCategoryName: parentCategory.name,
  parentCategoryIcon: parentCategory.icon,
  accountId: transactions.accountId,
  accountName: accounts.name,
  toAccountId: transactions.toAccountId,
  toAccountName: toAccount.name,
  recurringRuleId: transactions.recurringRuleId,
}

function baseDetailQuery() {
  return db()
    .select(listColumns)
    .from(transactions)
    .leftJoin(members, eq(transactions.memberId, members.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(parentCategory, eq(categories.parentId, parentCategory.id))
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(toAccount, eq(transactions.toAccountId, toAccount.id))
}

function baseQuery() {
  return db()
    .select({
      ...listColumns,
      /** 窗口函数在 LIMIT 前计算完整匹配集的总数，无需额外查询。 */
      totalCount: sql<number>`count(*) over ()::int`,
    })
    .from(transactions)
    .leftJoin(members, eq(transactions.memberId, members.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(parentCategory, eq(categories.parentId, parentCategory.id))
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(toAccount, eq(transactions.toAccountId, toAccount.id))
}

type TransactionRow = Awaited<ReturnType<typeof baseDetailQuery>>[number]

function toDto(row: TransactionRow): TransactionDto {
  return {
    id: row.id,
    memberId: row.memberId,
    memberName: row.memberName,
    kind: row.kind as TransactionKind,
    amountCents: row.amountCents,
    occurredOn: row.occurredOn,
    note: row.note,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    parentCategoryId: row.parentCategoryId,
    parentCategoryName: row.parentCategoryName,
    // 子目自身没有图标，落在父级的图标上 —— 于是「午餐」也会显示餐饮的图案
    categoryIcon: row.parentCategoryIcon ?? row.categoryIcon,
    accountId: row.accountId,
    accountName: row.accountName,
    toAccountId: row.toAccountId,
    toAccountName: row.toAccountName,
    recurringRuleId: row.recurringRuleId,
    refundedCents: 0,
    refunds: [],
    createdAt: row.createdAt.toISOString(),
  }
}

/** 批量回填支出账目的退款明细与累计已退金额，避免多表 JOIN 放大行数。 */
async function attachRefunds(items: TransactionDto[]): Promise<TransactionDto[]> {
  const expenseIds = items.filter((item) => item.kind === 'expense').map((item) => item.id)
  if (expenseIds.length === 0) return items

  const rows = await db()
    .select({
      id: transactionRefunds.id,
      transactionId: transactionRefunds.transactionId,
      amountCents: transactionRefunds.amountCents,
      occurredOn: transactionRefunds.occurredOn,
      accountId: transactionRefunds.accountId,
      accountName: refundAccount.name,
      note: transactionRefunds.note,
      createdAt: transactionRefunds.createdAt,
    })
    .from(transactionRefunds)
    .leftJoin(refundAccount, eq(transactionRefunds.accountId, refundAccount.id))
    .where(inArray(transactionRefunds.transactionId, expenseIds))
    .orderBy(
      asc(transactionRefunds.occurredOn),
      asc(transactionRefunds.createdAt),
      asc(transactionRefunds.id),
    )

  const byTxn = new Map<string, TransactionRefundDto[]>()
  for (const row of rows) {
    const list = byTxn.get(row.transactionId) ?? []
    list.push({
      id: row.id,
      transactionId: row.transactionId,
      amountCents: row.amountCents,
      occurredOn: row.occurredOn,
      accountId: row.accountId,
      accountName: row.accountName,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
    })
    byTxn.set(row.transactionId, list)
  }

  return items.map((item) => {
    if (item.kind !== 'expense') return item
    const refunds = byTxn.get(item.id) ?? []
    const sum = refunds.reduce((acc, refund) => acc + refund.amountCents, 0)
    return {
      ...item,
      refundedCents: Math.min(item.amountCents, sum),
      refunds,
    }
  })
}

export interface TransactionFilter {
  owner?: string
  from: string
  to: string
  categoryId?: string
  accountId?: string
  limit?: number
}

/** 把过滤条件翻译成 WHERE 子句 */
function conditionsFor(filter: TransactionFilter): SQL[] {
  const conditions: SQL[] = [
    gte(transactions.occurredOn, filter.from),
    lte(transactions.occurredOn, filter.to),
  ]

  if (filter.owner === 'shared') conditions.push(isNull(transactions.memberId))
  else if (filter.owner && filter.owner !== 'all') conditions.push(eq(transactions.memberId, filter.owner))

  if (filter.categoryId) {
    // 一级分类筛选包含其子分类。
    const id = filter.categoryId
    conditions.push(
      sql`(${transactions.categoryId} = ${id}
           or ${transactions.categoryId} in (select id from categories where parent_id = ${id}))`,
    )
  }

  if (filter.accountId) {
    // 账户筛选同时匹配转入与转出方向。
    const id = filter.accountId
    conditions.push(
      sql`(${transactions.accountId} = ${id} or ${transactions.toAccountId} = ${id})`,
    )
  }

  return conditions
}

/** 返回已加载流水与区间总数；只需前 N 条（如概览最近 5 笔）时跳过 count(*) 窗口全表扫描以走索引早停。 */
export async function loadTransactions(
  filter: TransactionFilter,
  includeTotal = true,
): Promise<{ items: TransactionDto[]; totalCount: number }> {
  const limit = filter.limit ?? 500

  if (!includeTotal) {
    const rows = await baseDetailQuery()
      .where(and(...conditionsFor(filter)))
      .orderBy(
        desc(transactions.occurredOn),
        desc(transactions.createdAt),
        desc(transactions.id),
      )
      .limit(limit)

    const items = await attachRefunds(rows.map(toDto))
    return { items, totalCount: items.length }
  }

  // 多取一条用于判断「还有没有更多」，返回前裁掉
  const rows = await baseQuery()
    .where(and(...conditionsFor(filter)))
    .orderBy(
      desc(transactions.occurredOn),
      desc(transactions.createdAt),
      desc(transactions.id),
    )
    .limit(limit + 1)

  const totalCount = rows[0]?.totalCount ?? 0
  const hasMore = rows.length > limit
  const items = await attachRefunds((hasMore ? rows.slice(0, limit) : rows).map(toDto))

  return { items, totalCount }
}

/** 查询日期范围内到账的退款流水，供流水页在退款日双展示。 */
export async function loadDayRefunds(filter: TransactionFilter): Promise<DayRefundDto[]> {
  const conditions: SQL[] = [
    gte(transactionRefunds.occurredOn, filter.from),
    lte(transactionRefunds.occurredOn, filter.to),
  ]

  if (filter.owner === 'shared') conditions.push(isNull(transactions.memberId))
  else if (filter.owner && filter.owner !== 'all') conditions.push(eq(transactions.memberId, filter.owner))

  if (filter.categoryId) {
    const id = filter.categoryId
    conditions.push(
      sql`(${transactions.categoryId} = ${id}
           or ${transactions.categoryId} in (select id from categories where parent_id = ${id}))`,
    )
  }

  if (filter.accountId) {
    conditions.push(eq(transactionRefunds.accountId, filter.accountId))
  }

  const rows = await db()
    .select({
      id: transactionRefunds.id,
      transactionId: transactionRefunds.transactionId,
      amountCents: transactionRefunds.amountCents,
      occurredOn: transactionRefunds.occurredOn,
      accountId: transactionRefunds.accountId,
      accountName: refundAccount.name,
      note: transactionRefunds.note,
      createdAt: transactionRefunds.createdAt,
      transactionOccurredOn: transactions.occurredOn,
      transactionAmountCents: transactions.amountCents,
      memberId: transactions.memberId,
      memberName: members.name,
      categoryId: transactions.categoryId,
      categoryName: categories.name,
      categoryIcon: categories.icon,
      parentCategoryId: categories.parentId,
      parentCategoryName: parentCategory.name,
      parentCategoryIcon: parentCategory.icon,
      transactionNote: transactions.note,
    })
    .from(transactionRefunds)
    .innerJoin(transactions, eq(transactionRefunds.transactionId, transactions.id))
    .leftJoin(members, eq(transactions.memberId, members.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(parentCategory, eq(categories.parentId, parentCategory.id))
    .leftJoin(refundAccount, eq(transactionRefunds.accountId, refundAccount.id))
    .where(and(...conditions))
    .orderBy(
      desc(transactionRefunds.occurredOn),
      desc(transactionRefunds.createdAt),
      desc(transactionRefunds.id),
    )

  return rows.map((row) => ({
    id: row.id,
    transactionId: row.transactionId,
    amountCents: row.amountCents,
    occurredOn: row.occurredOn,
    accountId: row.accountId,
    accountName: row.accountName,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    transactionOccurredOn: row.transactionOccurredOn,
    transactionAmountCents: row.transactionAmountCents,
    transactionKind: 'expense',
    memberId: row.memberId,
    memberName: row.memberName,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    parentCategoryId: row.parentCategoryId,
    parentCategoryName: row.parentCategoryName,
    categoryIcon: row.parentCategoryIcon ?? row.categoryIcon,
    transactionNote: row.transactionNote,
  }))
}

/** 读取单笔账目的累计已退款总额（分）。 */
export async function loadRefundedTotal(transactionId: string): Promise<number> {
  const [row] = await db()
    .select({
      total: sql<string>`coalesce(sum(${transactionRefunds.amountCents}), 0)::text`,
    })
    .from(transactionRefunds)
    .where(eq(transactionRefunds.transactionId, transactionId))
  return toCents(row?.total ?? 0)
}

export async function loadTransaction(id: string, includeRefunds = true): Promise<TransactionDto | null> {
  const rows = await baseDetailQuery().where(eq(transactions.id, id)).limit(1)
  const row = rows[0]
  if (!row) return null
  const dto = toDto(row)
  if (!includeRefunds || dto.kind !== 'expense') return dto
  const [withRefunds] = await attachRefunds([dto])
  return withRefunds ?? null
}

/** UUID 游标分页，不因新增/删除导致 offset 位移而跳过记录；不执行 count(*) over ()，避免 O(N^2) 全表扫描。 */
export async function loadOfflinePage(after?: string) {
  const rows = await baseDetailQuery().where(after ? gt(transactions.id, after) : undefined)
    .orderBy(asc(transactions.id)).limit(1001)
  const items = await attachRefunds(rows.slice(0, 1000).map(toDto))
  return { items, next: rows.length > 1000 ? items.at(-1)!.id : null }
}

/** 供描述性报错使用：把 kind 报成中文 */
export const KIND_LABELS: Record<TransactionKind, string> = {
  expense: '支出',
  income: '收入',
  transfer: '转账',
}

// 写操作回读完整资源，复用列表的 DTO 形状。

export interface RawAccountRow {
  id: string
  name: string
  kind: string
  icon: string
  owner_kind: AccountOwnerKind
  member_id: string | null
  member_name: string | null
  initial_balance_cents: string | number
  balance_cents: string | number | null
  include_in_net_worth: boolean
  sort_order: number
  archived_at: Date | string | null
  txn_count: string | number
}

export function accountDtoFrom(row: RawAccountRow): AccountDto {
  return {
    id: String(row.id),
    name: String(row.name),
    kind: row.kind as AccountKind,
    ownerKind: row.owner_kind,
    memberId: row.member_id,
    memberName: row.member_name,
    icon: String(row.icon),
    initialBalanceCents: toCents(row.initial_balance_cents),
    balanceCents: toCents(row.balance_cents),
    includeInNetWorth: Boolean(row.include_in_net_worth),
    sortOrder: Number(row.sort_order),
    archived: row.archived_at !== null,
    transactionCount: Number(row.txn_count),
  }
}

/** 回读单个账户，余额计算与账户列表一致（含退款入账）。 */
export async function loadAccount(id: string): Promise<AccountDto | null> {
  const rows = (await neonSql()`
    with movements as (
      select
        account_id,
        case
          when kind = 'income'   then  amount_cents
          when kind = 'expense'  then -amount_cents
          when kind = 'transfer' then -amount_cents
          else 0
        end as delta_cents
      from transactions
      where account_id = ${id}
      union all
      select
        to_account_id as account_id,
        amount_cents as delta_cents
      from transactions
      where kind = 'transfer' and to_account_id = ${id}
      union all
      select
        account_id,
        amount_cents as delta_cents
      from transaction_refunds
      where account_id = ${id}
    ),
    agg as (
      select account_id, sum(delta_cents) as delta_cents, count(*) as txn_count
      from movements
      group by account_id
    )
    select
      a.id,
      a.name,
      a.kind,
      a.owner_kind,
      a.member_id,
      m.name as member_name,
      a.icon,
      a.initial_balance_cents,
      a.include_in_net_worth,
      a.sort_order,
      a.archived_at,
      a.initial_balance_cents + coalesce(agg.delta_cents, 0) as balance_cents,
      coalesce(agg.txn_count, 0) as txn_count
    from accounts a
    left join members m on m.id = a.member_id
    left join agg on agg.account_id = a.id
    where a.id = ${id}
  `) as unknown as RawAccountRow[]

  const row = rows[0]
  return row ? accountDtoFrom(row) : null
}

type CategoryRow = typeof categories.$inferSelect

export function categoryDtoFrom(row: CategoryRow): CategoryDto {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    parentId: row.parentId,
    icon: row.icon,
    sortOrder: row.sortOrder,
    isSystem: row.isSystem,
    defaultShared: row.defaultShared,
    archived: row.archivedAt !== null,
  }
}

/** 回读分类时包含归档记录，保证归档操作仍可返回资源。 */
export async function loadCategory(id: string): Promise<CategoryDto | null> {
  const rows = await db().select().from(categories).where(eq(categories.id, id)).limit(1)
  const row = rows[0]
  return row ? categoryDtoFrom(row) : null
}

function memberQuery() {
  return db().select({
    id: members.id,
    name: members.name,
    sortOrder: members.sortOrder,
    theme: members.theme,
    font: members.font,
    hasBackgroundImage: sql<boolean>`${members.backgroundImage} is not null`,
    backgroundImageUpdatedAt: members.backgroundImageUpdatedAt,
    archivedAt: members.archivedAt,
    transactionCount: sql<number>`(select count(*)::int from transactions t where t.member_id = members.id)`,
  }).from(members)
}

export function memberDtoFrom(row: Awaited<ReturnType<typeof memberQuery>>[number]): MemberDto {
  const { archivedAt, backgroundImageUpdatedAt, ...rest } = row
  return {
    ...rest,
    archived: archivedAt !== null,
    backgroundImageVersion: backgroundImageUpdatedAt ? backgroundImageUpdatedAt.toISOString() : null,
  }
}

export async function loadMembers() {
  const rows = await memberQuery().orderBy(members.sortOrder, members.createdAt, members.id)
  return rows.map(memberDtoFrom)
}

export async function loadMember(id: string) {
  const [row] = await memberQuery().where(eq(members.id, id))
  if (!row) throw new ApiError(404, '成员不存在', 'member_not_found')
  return memberDtoFrom(row)
}

export async function loadMemberBackground(id: string) {
  const [row] = await db()
    .select({
      backgroundImage: members.backgroundImage,
      backgroundImageUpdatedAt: members.backgroundImageUpdatedAt,
    })
    .from(members)
    .where(eq(members.id, id))
  if (!row) throw new ApiError(404, '成员不存在', 'member_not_found')
  return {
    backgroundImage: row.backgroundImage,
    version: row.backgroundImageUpdatedAt ? row.backgroundImageUpdatedAt.toISOString() : null,
  }
}

export async function loadPrimaryMemberId() {
  const [row] = await db().select({ id: members.id }).from(members).where(isNull(members.archivedAt))
    .orderBy(sql`case when ${members.seedKey} = 'member.primary' then 0 else 1 end`, members.sortOrder, members.createdAt, members.id)
    .limit(1)
  if (!row) throw new ApiError(409, '请先恢复一位成员', 'last_active_member')
  return row.id
}

export async function checkedMemberId(id: string | null | undefined) {
  if (id === undefined) return loadPrimaryMemberId()
  if (id === null) return null
  const [row] = await db().select({ id: members.id }).from(members).where(eq(members.id, id))
  if (!row) throw new ApiError(400, '成员不存在', 'member_not_found')
  return row.id
}
