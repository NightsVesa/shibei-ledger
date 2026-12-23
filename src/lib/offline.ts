/** 本机优先的账目仓库。出站队列持久化后才向界面报告保存成功。 */
import { ref } from 'vue'
import type {
  AccountDto, CategoryDto, AccountsResponse, BudgetsResponse, CategoriesResponse, DayGroupDto, DayRefundDto,
  MemberDto, MembersResponse, MonthTotalsDto, SummaryResponse, TransactionDto, TransactionListResponse,
} from '@shared/contracts'
import { netAmountCentsOf, refundedCentsOf } from '@shared/refunds'
import { buildStats } from '@shared/stats'
import { monthRange } from '@shared/period'
import { api, ApiError } from './api'
import { localDb, type PendingChange } from './offline-db'
import type { TransactionInput } from './queries'

export const online = ref(navigator.onLine)
export const syncing = ref(false)
export const syncError = ref<string | null>(null)
export const pendingCount = ref(0)
export const offlineReady = ref(false)
let inFlight: Promise<void> | null = null
let syncRequested = false

interface LocalData { members: MemberDto[]; primaryMemberId?: string; accounts: AccountDto[]; categories: CategoryDto[]; transactions: TransactionDto[]; today: string }

export async function offlineData(): Promise<LocalData | null> {
  return localDb.transaction('r', localDb.tables, async () => {
    if (!await localDb.meta.get('ready')) return null
    const members = (await localDb.members.toArray()).sort((a, b) => a.sortOrder - b.sortOrder)
    const primaryMemberId = (await localDb.meta.get('primaryMemberId'))?.value ?? members.find((m) => !m.archived)?.id
    const accounts = (await localDb.accounts.toArray()).map((row) => ({
      ...row, memberName: members.find((m) => m.id === row.memberId)?.name ?? null,
    }))
    const categories = await localDb.categories.toArray()
    const items = new Map((await localDb.transactions.toArray()).map((item) => [item.id, item]))
    for (const change of await localDb.outbox.orderBy('sequence').toArray()) {
      if (change.method === 'DELETE') items.delete(change.id)
      else items.set(change.id, change.transaction)
    }
    // 名称取当前分类和账户，避免改名后本机显示旧名称。
    const transactions = [...items.values()].map((item) => decorate(item, accounts, categories, members))
      .sort((a, b) => b.occurredOn.localeCompare(a.occurredOn)
        || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    const timeZone = (await localDb.meta.get('timeZone'))?.value ?? 'Asia/Shanghai'
    const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date())
    return { members, primaryMemberId, accounts, categories, transactions, today }
  })
}

function decorate(item: TransactionDto, accounts: LocalData['accounts'], categories: LocalData['categories'], members: MemberDto[]): TransactionDto {
  const category = categories.find((row) => row.id === item.categoryId)
  const parent = categories.find((row) => row.id === category?.parentId)
  const refunds = (item.refunds ?? []).map((refund) => ({
    ...refund,
    accountName: accounts.find((row) => row.id === refund.accountId)?.name ?? refund.accountName ?? null,
  }))
  const refundedCents = item.kind === 'expense'
    ? refundedCentsOf({ kind: item.kind, amountCents: item.amountCents, refundedCents: item.refundedCents, refunds })
    : 0
  return {
    ...item, memberName: members.find((m) => m.id === item.memberId)?.name ?? null,
    refundedCents,
    refunds,
    categoryName: category?.name ?? null,
    parentCategoryId: parent?.id ?? null, parentCategoryName: parent?.name ?? null,
    categoryIcon: parent?.icon ?? category?.icon ?? null,
    accountName: accounts.find((row) => row.id === item.accountId)?.name ?? null,
    toAccountName: accounts.find((row) => row.id === item.toAccountId)?.name ?? null,
  }
}

function totals(items: TransactionDto[]): MonthTotalsDto {
  const expenseCents = items.reduce((sum, row) => sum + (row.kind === 'expense' ? netAmountCentsOf(row) : 0), 0)
  const incomeCents = items.reduce((sum, row) => sum + (row.kind === 'income' ? row.amountCents : 0), 0)
  return { expenseCents, incomeCents, balanceCents: incomeCents - expenseCents, count: items.length }
}

function matchesOwner(row: TransactionDto, owner = 'all') {
  return owner === 'all' || row.memberId === (owner === 'shared' ? null : owner)
}

function scopedStats(data: LocalData, month: string, months: number, owner: string) {
  const groups = data.transactions.filter((row) => matchesOwner(row, owner)).flatMap((row) => {
    const effectiveCents = netAmountCentsOf(row)
    if (row.kind === 'expense' && effectiveCents === 0) return []
    return [{
      memberId: row.memberId, memberName: row.memberName,
      month: row.occurredOn.slice(0, 7), date: row.occurredOn, kind: row.kind,
      categoryId: row.parentCategoryId ?? row.categoryId,
      categoryName: row.parentCategoryName ?? row.categoryName, categoryIcon: row.categoryIcon,
      amountCents: effectiveCents, count: 1, maximumCents: effectiveCents,
      smallCents: row.kind === 'expense' && effectiveCents <= 2000 ? effectiveCents : 0,
    }]
  })
  return buildStats(groups, month, months, data.today, {
    includeOwnerBreakdown: owner === 'all' && data.members.length > 0,
    members: data.members,
  })
}

export const localQueries = {
  async members() {
    const data = await offlineData()
    if (!data) return null
    const counts = new Map<string, number>()
    for (const row of data.transactions) {
      if (row.memberId) counts.set(row.memberId, (counts.get(row.memberId) ?? 0) + 1)
    }
    return {
      primaryMemberId: data.primaryMemberId,
      members: data.members.map((m) => ({ ...m, transactionCount: counts.get(m.id) ?? 0 })),
    }
  },
  async accounts(): Promise<AccountsResponse | null> {
    const data = await offlineData()
    if (!data) return null
    const accounts = data.accounts.map((account) => {
      let balanceCents = account.initialBalanceCents
      let transactionCount = 0
      for (const item of data.transactions) {
        if (item.accountId === account.id) {
          transactionCount += 1
          balanceCents += item.kind === 'income' ? item.amountCents : -item.amountCents
        } else if (item.toAccountId === account.id) transactionCount += 1
        if (item.kind === 'transfer' && item.toAccountId === account.id) balanceCents += item.amountCents
        for (const refund of item.refunds ?? []) {
          if (refund.accountId === account.id) {
            transactionCount += 1
            balanceCents += refund.amountCents
          }
        }
      }
      return { ...account, balanceCents, transactionCount }
    })
    return { accounts, netWorthCents: accounts.reduce((sum, row) => sum + (!row.archived && row.includeInNetWorth ? row.balanceCents : 0), 0) }
  },
  async categories(): Promise<CategoriesResponse | null> {
    const data = await offlineData()
    if (!data) return null
    const nodes = (kind: 'expense' | 'income') => data.categories
      .filter((row) => row.kind === kind && !row.archived && !row.parentId)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((row) => ({ ...row, children: data.categories
        .filter((child) => child.parentId === row.id && !child.archived)
        .sort((a, b) => a.sortOrder - b.sortOrder) }))
    return { all: data.categories, tree: { expense: nodes('expense'), income: nodes('income') } }
  },
  async stats(month: string, months: number, owner = 'all') {
    const data = await offlineData()
    if (!data) return null
    return scopedStats(data, month, months, owner)
  },
  async summary(month: string, recent: number, owner = 'all'): Promise<SummaryResponse | null> {
    const data = await offlineData()
    if (!data) return null
    const stats = scopedStats(data, month, 2, owner)
    return { month, from: stats.from, to: stats.to, totals: stats.totals,
      ownerBreakdown: stats.ownerBreakdown,
      averageDailyExpenseCents: stats.averageDailyExpenseCents,
      recent: data.transactions.filter((row) => row.occurredOn.startsWith(month) && matchesOwner(row, owner)).slice(0, recent) }
  },
  async transaction(id: string): Promise<TransactionDto | null> {
    const data = await offlineData()
    if (!data) return null
    return data.transactions.find((row) => row.id === id) ?? null
  },
  async transactions(params: { owner?: string; month?: string; from?: string; to?: string; categoryId?: string; accountId?: string; limit?: number }): Promise<TransactionListResponse | null> {
    const data = await offlineData()
    if (!data) return null
    const { from, to } = params.from && params.to ? { from: params.from, to: params.to } : monthRange(params.month ?? data.today.slice(0, 7))
    const all = data.transactions.filter((row) => row.occurredOn >= from && row.occurredOn <= to && matchesOwner(row, params.owner)
      && (!params.categoryId || row.categoryId === params.categoryId || row.parentCategoryId === params.categoryId)
      && (!params.accountId || row.accountId === params.accountId || row.toAccountId === params.accountId))
    const limit = params.limit ?? 500
    const items = all.slice(0, limit)
    const byDate = new Map<string, DayGroupDto>()
    function groupFor(date: string): DayGroupDto {
      let group = byDate.get(date)
      if (!group) {
        group = { date, expenseCents: 0, incomeCents: 0, items: [], refundItems: [], partial: false }
        byDate.set(date, group)
      }
      return group
    }
    for (const item of items) {
      const group = groupFor(item.occurredOn)
      group.items.push(item)
      if (item.kind === 'expense') group.expenseCents += netAmountCentsOf(item)
      if (item.kind === 'income') group.incomeCents += item.amountCents
    }
    const dayRefunds: DayRefundDto[] = []
    for (const txn of data.transactions) {
      if (txn.kind !== 'expense' || !matchesOwner(txn, params.owner)) continue
      if (params.categoryId && txn.categoryId !== params.categoryId && txn.parentCategoryId !== params.categoryId) continue
      for (const refund of txn.refunds ?? []) {
        if (refund.occurredOn < from || refund.occurredOn > to) continue
        if (params.accountId && refund.accountId !== params.accountId) continue
        dayRefunds.push({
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
    dayRefunds.sort((a, b) =>
      b.occurredOn.localeCompare(a.occurredOn)
      || b.createdAt.localeCompare(a.createdAt)
      || b.id.localeCompare(a.id),
    )
    for (const refund of dayRefunds) {
      groupFor(refund.occurredOn).refundItems!.push(refund)
    }
    const hasMore = all.length > items.length
    const lastTxnDate = items.at(-1)?.occurredOn
    if (hasMore && lastTxnDate) {
      const lastGroup = byDate.get(lastTxnDate)
      if (lastGroup) lastGroup.partial = true
    }
    const days = [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date))
    return { from, to, limit, hasMore, totalCount: all.length, totals: totals(items), days }
  },
  async budgets(month: string): Promise<BudgetsResponse | null> {
    const cached = await localDb.resources.get(`offline-budgets:${month}`)
    const data = await offlineData()
    if (!cached || !data) return null
    const refresh = (budget: BudgetsResponse['categories'][number]) => {
      const items = data.transactions.filter((row) => row.kind === 'expense' && row.occurredOn.startsWith(month)
        && (!budget.categoryId || row.categoryId === budget.categoryId || row.parentCategoryId === budget.categoryId)
        && netAmountCentsOf(row) > 0)
      const spentCents = totals(items).expenseCents
      return { ...budget, spentCents, remainingCents: budget.amountCents - spentCents, txnCount: items.length }
    }
    const result = cached.value as BudgetsResponse
    return { month, overall: result.overall ? refresh(result.overall) : null, categories: result.categories.map(refresh) }
  },
}

export async function queueTransaction(method: PendingChange['method'], input?: Partial<TransactionInput>, id: string = crypto.randomUUID()): Promise<{ transaction: TransactionDto }> {
  let result!: TransactionDto
  try {
    await localDb.transaction('rw', localDb.tables, async () => {
      if (!await localDb.meta.get('session')) throw new ApiError(401, '请先登录再记账。')
      const data = await offlineData()
      if (!data) throw new ApiError(0, '请先联网完成首次同步。')
      const existing = data.transactions.find((row) => row.id === id)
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
      result = decorate({
        id, amountCents: 0, occurredOn: data.today, note: '',
        categoryName: null, parentCategoryId: null, parentCategoryName: null,
        categoryIcon: null, accountId: null, accountName: null, toAccountName: null,
        memberName: null,
        refundedCents: existing?.refundedCents ?? 0,
        refunds: existing?.refunds ?? [],
        recurringRuleId: null, createdAt: new Date().toISOString(), ...existing, ...input,
        kind: mergedKind,
        categoryId: mergedKind === 'transfer' ? null
          : input && 'categoryId' in input ? input.categoryId ?? null : existing?.categoryId ?? null,
        toAccountId: mergedKind !== 'transfer' ? null
          : input && 'toAccountId' in input ? input.toAccountId ?? null : existing?.toAccountId ?? null,
        memberId: input?.memberId !== undefined ? input.memberId
          : existing ? existing.memberId : data.primaryMemberId ?? null,
      }, data.accounts, data.categories, data.members)
      const pending = await localDb.outbox.where('id').equals(id).sortBy('sequence')
      const legacyOwner = !data.members.length && input?.memberId == null
      const rejected = pending.some((change) => change.errorStatus === 400 || change.errorStatus === 422
        || (method === 'DELETE' && change.errorStatus === 404))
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

/** Web Locks 随页面关闭自动释放；旧浏览器使用 IDB 原子租约兜底。 */
export async function syncOffline(): Promise<void> {
  if (!navigator.onLine) return
  if (inFlight) { syncRequested = true; return inFlight }
  inFlight = (async () => {
    do {
      syncRequested = false
      const run = navigator.locks
        ? navigator.locks.request('shibei-ledger-sync', () => performSync(true))
        : performSync()
      await run.catch(() => { syncError.value = '无法访问本机存储，请检查设备存储空间。' })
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
  const lease = async () => localDb.transaction('rw', localDb.meta, async () => {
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
    if (!await lease()) return
    syncing.value = true
    syncError.value = null
    // 每次检查队首，保证新建 → 修改 → 删除的顺序，重开应用后也能继续。
    for (;;) {
      if (!await lease()) return
      const change = await localDb.outbox.orderBy('sequence').first()
      if (!change) break
      const row = change.transaction
      const body = {
        // v1 队列没有归属字段，服务端创建时回退主成员，修改时保留原值。
        memberId: change.legacyOwner ? undefined : row.memberId,
        id: change.id, kind: row.kind, amountCents: row.amountCents, occurredOn: row.occurredOn,
        categoryId: row.categoryId, accountId: row.accountId, toAccountId: row.toAccountId, note: row.note,
      }
      let saved: TransactionDto | undefined
      try {
        if (change.method === 'POST') saved = (await api.post<{ transaction: TransactionDto }>('/api/transactions', body)).transaction
        else if (change.method === 'PATCH') saved = (await api.patch<{ transaction: TransactionDto }>(`/api/transactions/${change.id}`, body)).transaction
        else await api.delete(`/api/transactions/${change.id}`)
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
      api.get<AccountsResponse>('/api/accounts'), api.get<CategoriesResponse>('/api/categories'),
    ])
    const transactions: TransactionDto[] = []
    let after: string | null = null
    let timeZone = 'Asia/Shanghai'
    do {
      if (!await lease()) return
      const page: { items: TransactionDto[]; next: string | null; timeZone: string } =
        await api.get(`/api/offline${after ? `?after=${after}` : ''}`)
      if (page.next && page.next === after) throw new Error('invalid cursor')
      transactions.push(...page.items)
      after = page.next
      timeZone = page.timeZone
    } while (after)
    await localDb.transaction('rw', [localDb.meta, localDb.members, localDb.accounts, localDb.categories, localDb.transactions], async () => {
      if ((await localDb.meta.get('session'))?.value !== session) throw new Error('session changed')
      await localDb.members.clear()
      await localDb.members.bulkPut(memberData.members)
      await localDb.meta.put({ key: 'primaryMemberId', value: memberData.primaryMemberId })
      await localDb.accounts.clear()
      await localDb.categories.clear()
      await localDb.transactions.clear()
      await localDb.accounts.bulkPut(accounts.accounts)
      await localDb.categories.bulkPut(categories.all)
      await localDb.transactions.bulkPut(transactions)
      await localDb.meta.bulkPut([
        { key: 'ready', value: new Date().toISOString() }, { key: 'timeZone', value: timeZone },
      ])
    })
    offlineReady.value = true
  } catch (error) {
    syncError.value = error instanceof ApiError ? error.message : '同步失败，账目已保留在本机。'
  } finally {
    syncing.value = false
    if (!nativeLock) {
      await localDb.transaction('rw', localDb.meta, async () => {
        const active = await localDb.meta.get('sync-lock')
        if (active && (JSON.parse(active.value) as { owner: string }).owner === owner) await localDb.meta.delete('sync-lock')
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
