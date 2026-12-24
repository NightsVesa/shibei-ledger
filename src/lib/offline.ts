/** 本机优先的账目仓库。出站队列持久化后才向界面报告保存成功；内存索引快照按 DBCore 写代次自动失效。 */
import { ref } from 'vue'
import type {
  AccountDto, CategoryDto, AccountsResponse, BudgetsResponse, CategoriesResponse, DayGroupDto, DayRefundDto,
  MemberDto, MembersResponse, MonthTotalsDto, StatsResponse, SummaryResponse, TransactionDto, TransactionListResponse,
} from '@shared/contracts'
import { netAmountCentsOf, refundedCentsOf } from '@shared/refunds'
import { buildStats, type StatsGroup } from '@shared/stats'
import { addMonths, monthRange } from '@shared/period'
import { api, ApiError } from './api'
import { getLocalDbEpoch, localDb, onLocalDbMutated, type PendingChange } from './offline-db'
import type { TransactionInput } from './queries'

export const online = ref(navigator.onLine)
export const syncing = ref(false)
export const syncError = ref<string | null>(null)
export const pendingCount = ref(0)
export const offlineReady = ref(false)
let inFlight: Promise<void> | null = null
let syncRequested = false

interface LocalData {
  members: MemberDto[]
  primaryMemberId?: string
  accounts: AccountDto[]
  categories: CategoryDto[]
  transactions: TransactionDto[]
  today: string
}

interface IndexedLocalData extends LocalData {
  epoch: number
  timeZone: string
  todayMinute: number
  memberById: Map<string, MemberDto>
  accountById: Map<string, AccountDto>
  categoryById: Map<string, CategoryDto>
  txnById: Map<string, TransactionDto>
  txnsByMonth: Map<string, TransactionDto[]>
  refundsByMonth: Map<string, DayRefundDto[]>
  computedMembers?: { primaryMemberId?: string; members: MemberDto[] }
  computedAccounts?: AccountsResponse
  computedCategories?: CategoriesResponse
  statsCache: Map<string, StatsResponse>
  summaryCache: Map<string, SummaryResponse>
  transactionsCache: Map<string, TransactionListResponse>
}

const dateFormatterCache = new Map<string, Intl.DateTimeFormat>()

function formatTodayInZone(timeZone: string, nowMs = Date.now()): string {
  let formatter = dateFormatterCache.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone })
    dateFormatterCache.set(timeZone, formatter)
  }
  return formatter.format(nowMs)
}

/** ISO 日期、ISO 时间戳与 UUID 均为固定宽度的 ASCII 字典序，直接关系比较比 localeCompare 快 30-100 倍。 */
function compareTxnDesc(a: TransactionDto, b: TransactionDto): number {
  if (a.occurredOn !== b.occurredOn) return b.occurredOn > a.occurredOn ? 1 : -1
  if (a.createdAt !== b.createdAt) return b.createdAt > a.createdAt ? 1 : -1
  if (a.id !== b.id) return b.id > a.id ? 1 : -1
  return 0
}

function compareDayRefundDesc(a: DayRefundDto, b: DayRefundDto): number {
  if (a.occurredOn !== b.occurredOn) return b.occurredOn > a.occurredOn ? 1 : -1
  if (a.createdAt !== b.createdAt) return b.createdAt > a.createdAt ? 1 : -1
  if (a.id !== b.id) return b.id > a.id ? 1 : -1
  return 0
}

function compareDateDesc(a: DayGroupDto, b: DayGroupDto): number {
  return a.date === b.date ? 0 : b.date > a.date ? 1 : -1
}

function decorateWithMaps(
  item: TransactionDto,
  accountById: Map<string, AccountDto>,
  categoryById: Map<string, CategoryDto>,
  memberById: Map<string, MemberDto>,
): TransactionDto {
  const category = item.categoryId ? categoryById.get(item.categoryId) : undefined
  const parent = category?.parentId ? categoryById.get(category.parentId) : undefined
  const rawRefunds = item.refunds
  const refunds =
    rawRefunds && rawRefunds.length > 0
      ? rawRefunds.map((refund) => ({
          ...refund,
          accountName: (refund.accountId ? accountById.get(refund.accountId)?.name : null) ?? refund.accountName ?? null,
        }))
      : []
  const refundedCents =
    item.kind === 'expense'
      ? refundedCentsOf({
          kind: item.kind,
          amountCents: item.amountCents,
          refundedCents: item.refundedCents,
          refunds,
        })
      : 0
  return {
    ...item,
    memberName: item.memberId ? (memberById.get(item.memberId)?.name ?? null) : null,
    refundedCents,
    refunds,
    categoryName: category?.name ?? null,
    parentCategoryId: parent?.id ?? null,
    parentCategoryName: parent?.name ?? null,
    categoryIcon: parent?.icon ?? category?.icon ?? null,
    accountName: item.accountId ? (accountById.get(item.accountId)?.name ?? null) : null,
    toAccountName: item.toAccountId ? (accountById.get(item.toAccountId)?.name ?? null) : null,
  }
}

let cachedSnapshot: IndexedLocalData | null = null
let snapshotInFlight: Promise<IndexedLocalData | null> | null = null
let snapshotInFlightEpoch = -1

onLocalDbMutated(() => {
  cachedSnapshot = null
  snapshotInFlight = null
  snapshotInFlightEpoch = -1
})

function refreshTodayIfNeeded(snapshot: IndexedLocalData): void {
  const nowMs = Date.now()
  const minute = Math.floor(nowMs / 60_000)
  if (minute !== snapshot.todayMinute) {
    const nextToday = formatTodayInZone(snapshot.timeZone, nowMs)
    snapshot.todayMinute = minute
    if (nextToday !== snapshot.today) {
      snapshot.today = nextToday
      snapshot.statsCache.clear()
      snapshot.summaryCache.clear()
    }
  }
}

async function buildIndexedSnapshot(): Promise<IndexedLocalData | null> {
  const startEpoch = getLocalDbEpoch()
  const built = await localDb.transaction('r', localDb.tables, async () => {
    const readyMeta = await localDb.meta.get('ready')
    if (!readyMeta) return null

    const [
      rawMembers,
      primaryMemberMeta,
      rawAccounts,
      categories,
      rawTxns,
      outboxChanges,
      timeZoneMeta,
    ] = await Promise.all([
      localDb.members.toArray(),
      localDb.meta.get('primaryMemberId'),
      localDb.accounts.toArray(),
      localDb.categories.toArray(),
      localDb.transactions.toArray(),
      localDb.outbox.orderBy('sequence').toArray(),
      localDb.meta.get('timeZone'),
    ])

    const members = rawMembers.sort((a, b) => a.sortOrder - b.sortOrder)
    const memberById = new Map<string, MemberDto>()
    let fallbackPrimary: string | undefined
    for (let i = 0; i < members.length; i += 1) {
      const m = members[i]!
      memberById.set(m.id, m)
      if (!fallbackPrimary && !m.archived) fallbackPrimary = m.id
    }
    const primaryMemberId = primaryMemberMeta?.value ?? fallbackPrimary

    const accountById = new Map<string, AccountDto>()
    const accounts: AccountDto[] = new Array(rawAccounts.length)
    for (let i = 0; i < rawAccounts.length; i += 1) {
      const row = rawAccounts[i]!
      const decorated: AccountDto = {
        ...row,
        memberName: row.memberId ? (memberById.get(row.memberId)?.name ?? null) : null,
      }
      accounts[i] = decorated
      accountById.set(decorated.id, decorated)
    }

    const categoryById = new Map<string, CategoryDto>()
    for (let i = 0; i < categories.length; i += 1) {
      const c = categories[i]!
      categoryById.set(c.id, c)
    }

    const items = new Map<string, TransactionDto>()
    for (let i = 0; i < rawTxns.length; i += 1) {
      const row = rawTxns[i]!
      items.set(row.id, row)
    }
    for (let i = 0; i < outboxChanges.length; i += 1) {
      const change = outboxChanges[i]!
      if (change.method === 'DELETE') items.delete(change.id)
      else items.set(change.id, change.transaction)
    }

    // 名称取当前分类和账户，避免改名后本机显示旧名称。
    const transactions: TransactionDto[] = new Array(items.size)
    let idx = 0
    for (const raw of items.values()) {
      transactions[idx] = decorateWithMaps(raw, accountById, categoryById, memberById)
      idx += 1
    }
    transactions.sort(compareTxnDesc)

    const txnById = new Map<string, TransactionDto>()
    const txnsByMonth = new Map<string, TransactionDto[]>()
    const refundsByMonth = new Map<string, DayRefundDto[]>()

    for (let i = 0; i < transactions.length; i += 1) {
      const txn = transactions[i]!
      txnById.set(txn.id, txn)
      const month = txn.occurredOn.slice(0, 7)
      let monthList = txnsByMonth.get(month)
      if (!monthList) {
        monthList = []
        txnsByMonth.set(month, monthList)
      }
      monthList.push(txn)

      if (txn.kind === 'expense' && txn.refunds && txn.refunds.length > 0) {
        for (let r = 0; r < txn.refunds.length; r += 1) {
          const refund = txn.refunds[r]!
          const rMonth = refund.occurredOn.slice(0, 7)
          let rList = refundsByMonth.get(rMonth)
          if (!rList) {
            rList = []
            refundsByMonth.set(rMonth, rList)
          }
          rList.push({
            ...refund,
            transactionOccurredOn: txn.occurredOn,
            transactionAmountCents: txn.amountCents,
            transactionKind: 'expense',
            memberId: txn.memberId,
            memberName: txn.memberName,
            categoryId: txn.categoryId,
            categoryName: txn.categoryName,
            parentCategoryId: txn.parentCategoryId,
            parentCategoryName: txn.parentCategoryName,
            categoryIcon: txn.categoryIcon,
            transactionNote: txn.note,
          })
        }
      }
    }

    for (const rList of refundsByMonth.values()) {
      rList.sort(compareDayRefundDesc)
    }

    const timeZone = timeZoneMeta?.value ?? 'Asia/Shanghai'
    const nowMs = Date.now()
    const today = formatTodayInZone(timeZone, nowMs)

    return {
      epoch: startEpoch,
      timeZone,
      todayMinute: Math.floor(nowMs / 60_000),
      today,
      members,
      primaryMemberId,
      accounts,
      categories,
      transactions,
      memberById,
      accountById,
      categoryById,
      txnById,
      txnsByMonth,
      refundsByMonth,
      statsCache: new Map(),
      summaryCache: new Map(),
      transactionsCache: new Map(),
    } satisfies IndexedLocalData
  })

  if (built && getLocalDbEpoch() === startEpoch) {
    cachedSnapshot = built
    offlineReady.value = true
  }
  return built
}

async function loadIndexedData(): Promise<IndexedLocalData | null> {
  const epoch = getLocalDbEpoch()
  if (cachedSnapshot && cachedSnapshot.epoch === epoch) {
    refreshTodayIfNeeded(cachedSnapshot)
    return cachedSnapshot
  }
  if (snapshotInFlight && snapshotInFlightEpoch === epoch) {
    return snapshotInFlight
  }

  const promise = buildIndexedSnapshot().finally(() => {
    if (snapshotInFlight === promise) {
      snapshotInFlight = null
      snapshotInFlightEpoch = -1
    }
  })
  snapshotInFlight = promise
  snapshotInFlightEpoch = epoch
  return promise
}

export async function offlineData(): Promise<LocalData | null> {
  return loadIndexedData()
}

function totals(items: TransactionDto[]): MonthTotalsDto {
  let expenseCents = 0
  let incomeCents = 0
  for (let i = 0; i < items.length; i += 1) {
    const row = items[i]!
    if (row.kind === 'expense') expenseCents += netAmountCentsOf(row)
    else if (row.kind === 'income') incomeCents += row.amountCents
  }
  return { expenseCents, incomeCents, balanceCents: incomeCents - expenseCents, count: items.length }
}

function matchesOwner(row: { memberId: string | null }, owner = 'all'): boolean {
  return owner === 'all' || row.memberId === (owner === 'shared' ? null : owner)
}

function scopedStats(data: IndexedLocalData, month: string, months: number, owner: string): StatsResponse {
  const cacheKey = `${month}:${months}:${owner}`
  const hit = data.statsCache.get(cacheKey)
  if (hit) return hit

  // 仅扫描覆盖趋势与上月对比所需的月份桶，避免全历史全表遍历。
  const requiredMonths = Math.max(months, 2)
  const startMonth = addMonths(month, -(requiredMonths - 1))
  const groups: StatsGroup[] = []

  for (let m = 0; m < requiredMonths; m += 1) {
    const monthKey = addMonths(startMonth, m)
    const bucket = data.txnsByMonth.get(monthKey)
    if (!bucket) continue
    for (let i = 0; i < bucket.length; i += 1) {
      const row = bucket[i]!
      if (!matchesOwner(row, owner)) continue
      const effectiveCents = netAmountCentsOf(row)
      if (row.kind === 'expense' && effectiveCents === 0) continue
      groups.push({
        memberId: row.memberId,
        memberName: row.memberName,
        month: monthKey,
        date: row.occurredOn,
        kind: row.kind,
        categoryId: row.parentCategoryId ?? row.categoryId,
        categoryName: row.parentCategoryName ?? row.categoryName,
        categoryIcon: row.categoryIcon,
        amountCents: effectiveCents,
        count: 1,
        maximumCents: effectiveCents,
        smallCents: row.kind === 'expense' && effectiveCents <= 2000 ? effectiveCents : 0,
      })
    }
  }

  const result = buildStats(groups, month, months, data.today, {
    includeOwnerBreakdown: owner === 'all' && data.members.length > 0,
    members: data.members,
  })
  data.statsCache.set(cacheKey, result)
  return result
}

function monthsBetween(fromMonth: string, toMonth: string): string[] {
  if (fromMonth === toMonth) return [fromMonth]
  const out: string[] = []
  let current = toMonth
  while (current >= fromMonth && out.length < 240) {
    out.push(current)
    current = addMonths(current, -1)
  }
  return out
}

export const localQueries = {
  async members() {
    const data = await loadIndexedData()
    if (!data) return null
    if (data.computedMembers) return data.computedMembers
    const counts = new Map<string, number>()
    for (let i = 0; i < data.transactions.length; i += 1) {
      const memberId = data.transactions[i]!.memberId
      if (memberId) counts.set(memberId, (counts.get(memberId) ?? 0) + 1)
    }
    const result = {
      primaryMemberId: data.primaryMemberId,
      members: data.members.map((m) => ({ ...m, transactionCount: counts.get(m.id) ?? 0 })),
    }
    data.computedMembers = result
    return result
  },

  async accounts(): Promise<AccountsResponse | null> {
    const data = await loadIndexedData()
    if (!data) return null
    if (data.computedAccounts) return data.computedAccounts

    // 单遍 O(N) 聚合全部账户余额与笔数（原为 O(A * N) 嵌套遍历）。
    const deltas = new Map<string, number>()
    const counts = new Map<string, number>()

    for (let i = 0; i < data.transactions.length; i += 1) {
      const item = data.transactions[i]!
      if (item.accountId) {
        counts.set(item.accountId, (counts.get(item.accountId) ?? 0) + 1)
        const delta = item.kind === 'income' ? item.amountCents : -item.amountCents
        deltas.set(item.accountId, (deltas.get(item.accountId) ?? 0) + delta)
      }
      if (item.toAccountId) {
        if (item.toAccountId !== item.accountId) {
          counts.set(item.toAccountId, (counts.get(item.toAccountId) ?? 0) + 1)
        }
        if (item.kind === 'transfer') {
          deltas.set(item.toAccountId, (deltas.get(item.toAccountId) ?? 0) + item.amountCents)
        }
      }
      const refunds = item.refunds
      if (refunds && refunds.length > 0) {
        for (let r = 0; r < refunds.length; r += 1) {
          const accId = refunds[r]!.accountId
          if (accId) {
            counts.set(accId, (counts.get(accId) ?? 0) + 1)
            deltas.set(accId, (deltas.get(accId) ?? 0) + refunds[r]!.amountCents)
          }
        }
      }
    }

    let netWorthCents = 0
    const accounts = data.accounts.map((account) => {
      const balanceCents = account.initialBalanceCents + (deltas.get(account.id) ?? 0)
      const transactionCount = counts.get(account.id) ?? 0
      if (!account.archived && account.includeInNetWorth) netWorthCents += balanceCents
      return { ...account, balanceCents, transactionCount }
    })

    const result: AccountsResponse = { accounts, netWorthCents }
    data.computedAccounts = result
    return result
  },

  async categories(): Promise<CategoriesResponse | null> {
    const data = await loadIndexedData()
    if (!data) return null
    if (data.computedCategories) return data.computedCategories

    // O(C) 构建两级分类树。
    const childrenByParent = new Map<string, CategoryDto[]>()
    const rootsExpense: CategoryDto[] = []
    const rootsIncome: CategoryDto[] = []

    for (let i = 0; i < data.categories.length; i += 1) {
      const row = data.categories[i]!
      if (row.archived) continue
      if (row.parentId) {
        let list = childrenByParent.get(row.parentId)
        if (!list) {
          list = []
          childrenByParent.set(row.parentId, list)
        }
        list.push(row)
      } else if (row.kind === 'expense') {
        rootsExpense.push(row)
      } else {
        rootsIncome.push(row)
      }
    }

    const bySortOrder = (a: CategoryDto, b: CategoryDto) => a.sortOrder - b.sortOrder
    const toNodes = (roots: CategoryDto[]) => {
      roots.sort(bySortOrder)
      return roots.map((row) => {
        const children = childrenByParent.get(row.id) ?? []
        children.sort(bySortOrder)
        return { ...row, children }
      })
    }

    const result: CategoriesResponse = {
      all: data.categories,
      tree: { expense: toNodes(rootsExpense), income: toNodes(rootsIncome) },
    }
    data.computedCategories = result
    return result
  },

  async stats(month: string, months: number, owner = 'all') {
    const data = await loadIndexedData()
    if (!data) return null
    return scopedStats(data, month, months, owner)
  },

  async summary(month: string, recent: number, owner = 'all'): Promise<SummaryResponse | null> {
    const data = await loadIndexedData()
    if (!data) return null
    const cacheKey = `${month}:${recent}:${owner}`
    const hit = data.summaryCache.get(cacheKey)
    if (hit) return hit

    const stats = scopedStats(data, month, 2, owner)
    const bucket = data.txnsByMonth.get(month) ?? []
    const recentItems: TransactionDto[] = []
    if (recent > 0) {
      for (let i = 0; i < bucket.length && recentItems.length < recent; i += 1) {
        const row = bucket[i]!
        if (matchesOwner(row, owner)) recentItems.push(row)
      }
    }

    const result: SummaryResponse = {
      month,
      from: stats.from,
      to: stats.to,
      totals: stats.totals,
      ownerBreakdown: stats.ownerBreakdown,
      averageDailyExpenseCents: stats.averageDailyExpenseCents,
      recent: recentItems,
    }
    data.summaryCache.set(cacheKey, result)
    return result
  },

  async transaction(id: string): Promise<TransactionDto | null> {
    const data = await loadIndexedData()
    if (!data) return null
    return data.txnById.get(id) ?? null
  },

  async transactions(params: {
    owner?: string
    month?: string
    from?: string
    to?: string
    categoryId?: string
    accountId?: string
    limit?: number
  }): Promise<TransactionListResponse | null> {
    const data = await loadIndexedData()
    if (!data) return null

    const { from, to } =
      params.from && params.to
        ? { from: params.from, to: params.to }
        : monthRange(params.month ?? data.today.slice(0, 7))
    const limit = params.limit ?? 500
    const owner = params.owner ?? 'all'
    const categoryId = params.categoryId
    const accountId = params.accountId

    const cacheKey = `${from}:${to}:${owner}:${categoryId ?? ''}:${accountId ?? ''}:${limit}`
    const hit = data.transactionsCache.get(cacheKey)
    if (hit) return hit

    const targetMonths = monthsBetween(from.slice(0, 7), to.slice(0, 7))
    const isFullSingleMonth = targetMonths.length === 1 && !params.from && !params.to

    const items: TransactionDto[] = []
    let totalCount = 0
    for (let m = 0; m < targetMonths.length; m += 1) {
      const bucket = data.txnsByMonth.get(targetMonths[m]!)
      if (!bucket) continue
      for (let i = 0; i < bucket.length; i += 1) {
        const row = bucket[i]!
        if (!isFullSingleMonth && (row.occurredOn < from || row.occurredOn > to)) continue
        if (!matchesOwner(row, owner)) continue
        if (categoryId && row.categoryId !== categoryId && row.parentCategoryId !== categoryId) continue
        if (accountId && row.accountId !== accountId && row.toAccountId !== accountId) continue
        totalCount += 1
        if (items.length < limit) items.push(row)
      }
    }

    const byDate = new Map<string, DayGroupDto>()
    function groupFor(date: string): DayGroupDto {
      let group = byDate.get(date)
      if (!group) {
        group = { date, expenseCents: 0, incomeCents: 0, items: [], refundItems: [], partial: false }
        byDate.set(date, group)
      }
      return group
    }

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!
      const group = groupFor(item.occurredOn)
      group.items.push(item)
      if (item.kind === 'expense') group.expenseCents += netAmountCentsOf(item)
      else if (item.kind === 'income') group.incomeCents += item.amountCents
    }

    // 直接命中退款月桶，无需全历史遍历所有流水。
    for (let m = 0; m < targetMonths.length; m += 1) {
      const rBucket = data.refundsByMonth.get(targetMonths[m]!)
      if (!rBucket) continue
      for (let i = 0; i < rBucket.length; i += 1) {
        const refund = rBucket[i]!
        if (!isFullSingleMonth && (refund.occurredOn < from || refund.occurredOn > to)) continue
        if (!matchesOwner(refund, owner)) continue
        if (categoryId && refund.categoryId !== categoryId && refund.parentCategoryId !== categoryId) continue
        if (accountId && refund.accountId !== accountId) continue
        groupFor(refund.occurredOn).refundItems!.push(refund)
      }
    }

    const hasMore = totalCount > items.length
    const lastTxnDate = items.at(-1)?.occurredOn
    if (hasMore && lastTxnDate) {
      const lastGroup = byDate.get(lastTxnDate)
      if (lastGroup) lastGroup.partial = true
    }

    const days = [...byDate.values()].sort(compareDateDesc)
    const result: TransactionListResponse = {
      from,
      to,
      limit,
      hasMore,
      totalCount,
      totals: totals(items),
      days,
    }
    data.transactionsCache.set(cacheKey, result)
    return result
  },

  async budgets(month: string): Promise<BudgetsResponse | null> {
    const [cached, data] = await Promise.all([
      localDb.resources.get(`offline-budgets:${month}`),
      loadIndexedData(),
    ])
    if (!cached || !data) return null

    // 单遍扫描当月桶计算全月与各一级分类净支出。
    const bucket = data.txnsByMonth.get(month) ?? []
    let overallSpent = 0
    let overallCount = 0
    const byCategory = new Map<string, { spentCents: number; txnCount: number }>()

    for (let i = 0; i < bucket.length; i += 1) {
      const row = bucket[i]!
      if (row.kind !== 'expense') continue
      const net = netAmountCentsOf(row)
      if (net <= 0) continue
      overallSpent += net
      overallCount += 1
      const keys = [row.categoryId, row.parentCategoryId]
      for (let k = 0; k < keys.length; k += 1) {
        const cid = keys[k]
        if (!cid || (k === 1 && cid === keys[0])) continue
        const stat = byCategory.get(cid)
        if (stat) {
          stat.spentCents += net
          stat.txnCount += 1
        } else {
          byCategory.set(cid, { spentCents: net, txnCount: 1 })
        }
      }
    }

    const refresh = (budget: BudgetsResponse['categories'][number]) => {
      const stat = budget.categoryId
        ? (byCategory.get(budget.categoryId) ?? { spentCents: 0, txnCount: 0 })
        : { spentCents: overallSpent, txnCount: overallCount }
      return {
        ...budget,
        spentCents: stat.spentCents,
        remainingCents: budget.amountCents - stat.spentCents,
        txnCount: stat.txnCount,
      }
    }

    const result = cached.value as BudgetsResponse
    return {
      month,
      overall: result.overall ? refresh(result.overall) : null,
      categories: result.categories.map(refresh),
    }
  },
}

/** 仅按主键与索引读取单笔流水及元表，避免记一笔时全表扫描万条历史账目。 */
export async function queueTransaction(
  method: PendingChange['method'],
  input?: Partial<TransactionInput>,
  id: string = crypto.randomUUID(),
): Promise<{ transaction: TransactionDto }> {
  let result!: TransactionDto
  try {
    await localDb.transaction('rw', localDb.tables, async () => {
      const [sessionMeta, readyMeta] = await Promise.all([
        localDb.meta.get('session'),
        localDb.meta.get('ready'),
      ])
      if (!sessionMeta) throw new ApiError(401, '请先登录再记账。')
      if (!readyMeta) throw new ApiError(0, '请先联网完成首次同步。')

      const [
        primaryMemberMeta,
        timeZoneMeta,
        rawMembers,
        rawAccounts,
        categories,
        baseTxn,
        pending,
      ] = await Promise.all([
        localDb.meta.get('primaryMemberId'),
        localDb.meta.get('timeZone'),
        localDb.members.toArray(),
        localDb.accounts.toArray(),
        localDb.categories.toArray(),
        localDb.transactions.get(id),
        localDb.outbox.where('id').equals(id).sortBy('sequence'),
      ])

      const members = rawMembers.sort((a, b) => a.sortOrder - b.sortOrder)
      const memberById = new Map(members.map((m) => [m.id, m]))
      const accountById = new Map(
        rawAccounts.map((row) => [
          row.id,
          { ...row, memberName: row.memberId ? (memberById.get(row.memberId)?.name ?? null) : null },
        ]),
      )
      const categoryById = new Map(categories.map((c) => [c.id, c]))
      const primaryMemberId = primaryMemberMeta?.value ?? members.find((m) => !m.archived)?.id
      const timeZone = timeZoneMeta?.value ?? 'Asia/Shanghai'
      const today = formatTodayInZone(timeZone)

      let existingRaw: TransactionDto | undefined = baseTxn
      for (let i = 0; i < pending.length; i += 1) {
        const change = pending[i]!
        existingRaw = change.method === 'DELETE' ? undefined : change.transaction
      }
      const existing = existingRaw
        ? decorateWithMaps(existingRaw, accountById, categoryById, memberById)
        : undefined

      if (method !== 'POST' && !existing) throw new ApiError(404, '找不到这笔账目。')
      const mergedKind = input?.kind ?? existing?.kind ?? 'expense'
      const existingRefunded = existing ? refundedCentsOf(existing) : 0
      if (method === 'PATCH' && existing && existingRefunded > 0) {
        if (mergedKind !== 'expense') {
          throw new ApiError(400, '已有退款记录的支出不能更改类型，请先删除退款记录', 'has_refunds')
        }
        const nextAmount = input?.amountCents ?? existing.amountCents
        if (nextAmount < existingRefunded) {
          throw new ApiError(
            400,
            `支出金额不能小于已退款总额（¥${(existingRefunded / 100).toFixed(2)}）`,
            'refund_exceeds_amount',
          )
        }
      }
      result = decorateWithMaps(
        {
          id,
          amountCents: 0,
          occurredOn: today,
          note: '',
          categoryName: null,
          parentCategoryId: null,
          parentCategoryName: null,
          categoryIcon: null,
          accountId: null,
          accountName: null,
          toAccountName: null,
          memberName: null,
          refundedCents: existing?.refundedCents ?? 0,
          refunds: existing?.refunds ?? [],
          recurringRuleId: null,
          createdAt: new Date().toISOString(),
          ...existing,
          ...input,
          kind: mergedKind,
          categoryId:
            mergedKind === 'transfer'
              ? null
              : input && 'categoryId' in input
                ? (input.categoryId ?? null)
                : (existing?.categoryId ?? null),
          toAccountId:
            mergedKind !== 'transfer'
              ? null
              : input && 'toAccountId' in input
                ? (input.toAccountId ?? null)
                : (existing?.toAccountId ?? null),
          memberId:
            input?.memberId !== undefined
              ? input.memberId
              : existing
                ? existing.memberId
                : (primaryMemberId ?? null),
        },
        accountById,
        categoryById,
        memberById,
      )
      const legacyOwner = !members.length && input?.memberId == null
      const rejected = pending.some(
        (change) =>
          change.errorStatus === 400 ||
          change.errorStatus === 422 ||
          (method === 'DELETE' && change.errorStatus === 404),
      )
      if (rejected && method !== 'POST') {
        // 新操作使用新序号，在途旧请求即使成功也不能删除这次修正。
        await localDb.outbox.bulkDelete(pending.map((change) => change.sequence!))
        if (method === 'PATCH' && pending[0]?.method === 'POST') {
          await localDb.outbox.add({ id, method: 'POST', transaction: result, legacyOwner })
          // 旧创建请求可能已成功但响应丢失；随后 PATCH 确保修正后的值真正落库。
        }
      }
      await localDb.outbox.add({ id, method, transaction: result, legacyOwner })
    })
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError(0, '本机保存失败，请检查设备存储空间后重试。')
  }
  // 请求不影响本机保存结果，失败的操作保留到下次同步。
  void syncOffline()
  return { transaction: result }
}

/** 增量回写服务端已确认的资源到本地快照，避免改主题、账户或退款时整库重拉全量流水。 */
export async function patchLocalTransaction(transaction: TransactionDto | null): Promise<void> {
  if (!transaction) return
  try {
    if (!(await localDb.meta.get('ready'))) return
    await localDb.transactions.put(transaction)
  } catch { /* 离线库未就绪时忽略，下次全量同步会兜底 */ }
}

export async function patchLocalMember(member: MemberDto | null): Promise<void> {
  if (!member) return
  try {
    if (!(await localDb.meta.get('ready'))) return
    await localDb.members.put(member)
  } catch { /* 忽略 */ }
}

export async function patchLocalAccount(account: AccountDto | null): Promise<void> {
  if (!account) return
  try {
    if (!(await localDb.meta.get('ready'))) return
    await localDb.accounts.put(account)
  } catch { /* 忽略 */ }
}

export async function deleteLocalAccount(id: string): Promise<void> {
  try {
    if (!(await localDb.meta.get('ready'))) return
    await localDb.accounts.delete(id)
  } catch { /* 忽略 */ }
}

export async function patchLocalCategory(category: CategoryDto | null, archivedChanged = false): Promise<void> {
  if (!category) return
  try {
    if (!(await localDb.meta.get('ready'))) return
    await localDb.transaction('rw', localDb.categories, async () => {
      await localDb.categories.put(category)
      if (archivedChanged && category.parentId === null) {
        const children = await localDb.categories.filter((c) => c.parentId === category.id).toArray()
        if (children.length > 0) {
          await localDb.categories.bulkPut(children.map((c) => ({ ...c, archived: category.archived })))
        }
      }
    })
  } catch { /* 忽略 */ }
}

export async function deleteLocalCategory(id: string): Promise<void> {
  try {
    if (!(await localDb.meta.get('ready'))) return
    await localDb.transaction('rw', localDb.categories, async () => {
      const children = await localDb.categories.filter((c) => c.parentId === id).toArray()
      const ids = [id, ...children.map((c) => c.id)]
      await localDb.categories.bulkDelete(ids)
    })
  } catch { /* 忽略 */ }
}

/** Web Locks 随页面关闭自动释放；旧浏览器使用 IDB 原子租约兜底。 */
export async function syncOffline(): Promise<void> {
  if (!navigator.onLine) return
  if (inFlight) {
    syncRequested = true
    return inFlight
  }
  inFlight = (async () => {
    do {
      syncRequested = false
      const run = navigator.locks
        ? navigator.locks.request('shibei-ledger-sync', () => performSync(true))
        : performSync()
      await run.catch(() => {
        syncError.value = '无法访问本机存储，请检查设备存储空间。'
      })
      // 拉取快照期间可能有新写入或重新联网，接着处理，不能吞掉这次同步请求。
    } while (syncRequested && navigator.onLine)
  })().finally(() => {
    inFlight = null
    if (syncRequested && navigator.onLine) void syncOffline()
  })
  return inFlight
}

async function performSync(nativeLock = false): Promise<void> {
  const owner = crypto.randomUUID()
  const session = (await localDb.meta.get('session'))?.value
  if (!session) return
  const lease = async () =>
    localDb.transaction('rw', localDb.meta, async () => {
      if ((await localDb.meta.get('session'))?.value !== session) throw new Error('session changed')
      if (nativeLock) return true
      const active = await localDb.meta.get('sync-lock')
      if (active) {
        const lock = JSON.parse(active.value) as { owner: string; until: number }
        if (lock.owner !== owner && lock.until > Date.now()) return false
      }
      await localDb.meta.put({ key: 'sync-lock', value: JSON.stringify({ owner, until: Date.now() + 60_000 }) })
      return true
    })
  try {
    if (!(await lease())) return
    syncing.value = true
    syncError.value = null
    // 每次检查队首，保证新建 → 修改 → 删除的顺序，重开应用后也能继续。
    for (;;) {
      if (!(await lease())) return
      const change = await localDb.outbox.orderBy('sequence').first()
      if (!change) break
      const row = change.transaction
      const body = {
        // v1 队列没有归属字段，服务端创建时回退主成员，修改时保留原值。
        memberId: change.legacyOwner ? undefined : row.memberId,
        id: change.id,
        kind: row.kind,
        amountCents: row.amountCents,
        occurredOn: row.occurredOn,
        categoryId: row.categoryId,
        accountId: row.accountId,
        toAccountId: row.toAccountId,
        note: row.note,
      }
      let saved: TransactionDto | undefined
      try {
        if (change.method === 'POST') {
          saved = (await api.post<{ transaction: TransactionDto }>('/api/transactions', body)).transaction
        } else if (change.method === 'PATCH') {
          saved = (await api.patch<{ transaction: TransactionDto }>(`/api/transactions/${change.id}`, body)).transaction
        } else {
          await api.delete(`/api/transactions/${change.id}`)
        }
      } catch (error) {
        if (!(change.method === 'DELETE' && error instanceof ApiError && error.status === 404)) {
          await localDb.outbox.update(change.sequence!, { errorStatus: error instanceof ApiError ? error.status : 0 })
          throw error
        }
      }
      await localDb.transaction('rw', localDb.meta, localDb.transactions, localDb.outbox, async () => {
        if ((await localDb.meta.get('session'))?.value !== session) throw new Error('session changed')
        if (saved) await localDb.transactions.put(saved)
        else await localDb.transactions.delete(change.id)
        await localDb.outbox.delete(change.sequence!)
      })
    }

    // 下载完整后一次性替换，断网或分页失败时保留上次完整快照。
    const [memberData, accounts, categories] = await Promise.all([
      api.get<MembersResponse>('/api/members'),
      api.get<AccountsResponse>('/api/accounts'),
      api.get<CategoriesResponse>('/api/categories'),
    ])
    const transactions: TransactionDto[] = []
    let after: string | null = null
    let timeZone = 'Asia/Shanghai'
    do {
      if (!(await lease())) return
      const page: { items: TransactionDto[]; next: string | null; timeZone: string } = await api.get(
        `/api/offline${after ? `?after=${after}` : ''}`,
      )
      if (page.next && page.next === after) throw new Error('invalid cursor')
      transactions.push(...page.items)
      after = page.next
      timeZone = page.timeZone
    } while (after)
    await localDb.transaction(
      'rw',
      [localDb.meta, localDb.members, localDb.accounts, localDb.categories, localDb.transactions],
      async () => {
        if ((await localDb.meta.get('session'))?.value !== session) throw new Error('session changed')
        await Promise.all([
          localDb.members.clear(),
          localDb.accounts.clear(),
          localDb.categories.clear(),
          localDb.transactions.clear(),
        ])
        await Promise.all([
          localDb.members.bulkPut(memberData.members),
          localDb.accounts.bulkPut(accounts.accounts),
          localDb.categories.bulkPut(categories.all),
          localDb.transactions.bulkPut(transactions),
          localDb.meta.bulkPut([
            { key: 'primaryMemberId', value: memberData.primaryMemberId },
            { key: 'ready', value: new Date().toISOString() },
            { key: 'timeZone', value: timeZone },
          ]),
        ])
      },
    )
    offlineReady.value = true
  } catch (error) {
    syncError.value = error instanceof ApiError ? error.message : '同步失败，账目已保留在本机。'
  } finally {
    syncing.value = false
    if (!nativeLock) {
      await localDb.transaction('rw', localDb.meta, async () => {
        const active = await localDb.meta.get('sync-lock')
        if (active && (JSON.parse(active.value) as { owner: string }).owner === owner) {
          await localDb.meta.delete('sync-lock')
        }
      })
    }
  }
}

/** 账户、分类等在线管理操作完成后，等待快照刷新再通知现有页面。 */
export async function onlineMutation<T>(operation: Promise<T>): Promise<T> {
  const result = await operation
  if (inFlight) await inFlight
  await syncOffline()
  return result
}
