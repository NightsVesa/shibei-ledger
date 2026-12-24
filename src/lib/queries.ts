/** 数据访问层，集中管理接口路径与请求参数。 */
import { api, apiFetch } from '@/lib/api'
import { localDb } from '@/lib/offline-db'
import {
  deleteLocalAccount,
  deleteLocalCategory,
  localQueries,
  onlineMutation,
  patchLocalAccount,
  patchLocalCategory,
  patchLocalMember,
  patchLocalTransaction,
  queueTransaction,
  syncOffline,
} from '@/lib/offline'
import type {
  AiProtocol,
  LedgerScope,
  RecurrenceFrequency,
  SubscriptionCycle,
  SubscriptionStatus,
  TransactionKind,
} from '@shared/domain'
import type {
  MemberBackgroundResponse,
  MemberDto, MembersResponse,
  AccountDto,
  AccountsResponse,
  AiChannelDto,
  AiChannelsResponse,
  AiChannelTestResponse,
  BudgetDto,
  BudgetsResponse,
  CategoriesResponse,
  CategoryDto,
  RecurringRuleDto,
  RecurringRulesResponse,
  StatsResponse,
  SubscriptionDto,
  SubscriptionsResponse,
  SummaryResponse,
  ThemeCatalogResponse,
  TransactionDto,
  TransactionListResponse,
  TransactionRefundDto,
} from '@shared/contracts'

export interface TransactionInput {
  memberId?: string | null
  kind: TransactionKind
  amountCents: number
  occurredOn: string
  categoryId?: string | null
  accountId?: string | null
  toAccountId?: string | null
  note?: string
}

export interface TransactionRefundInput {
  amountCents: number
  occurredOn: string
  accountId?: string | null
  note?: string
}

export interface AccountInput {
  ownerKind?: AccountDto['ownerKind']
  memberId?: string | null
  name: string
  kind: AccountDto['kind']
  icon?: string
  initialBalanceCents?: number
  includeInNetWorth?: boolean
}

export interface CategoryInput {
  defaultShared?: boolean
  name: string
  kind: CategoryDto['kind']
  parentId?: string | null
  icon?: string | null
}

/** 忽略 undefined，保留 null；分别表示不修改与置空。 */
function clean(input: object): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) result[key] = value
  }
  return result
}

/** 周期规则输入，界面须根据频率填写对应日期字段。 */
export interface RecurringInput {
  memberId?: string | null
  kind: TransactionKind
  amountCents: number
  categoryId?: string | null
  accountId?: string | null
  toAccountId?: string | null
  note?: string
  frequency: RecurrenceFrequency
  intervalCount?: number
  dayOfMonth?: number | null
  dayOfWeek?: number | null
  startsOn: string
  endsOn?: string | null
}

export interface BudgetInput {
  month: string
  categoryId?: string | null
  amountCents: number
}

export interface SubscriptionInput {
  name: string
  icon?: string
  memberId?: string | null
  amountCents: number
  billingCycle: SubscriptionCycle
  status?: SubscriptionStatus
  startedOn: string
  trialEndsOn?: string | null
  cancelledOn?: string | null
  remindDaysBefore?: number | null
  categoryId?: string | null
  accountId?: string | null
  autoRecord?: boolean
  url?: string | null
  note?: string
}

export interface AiChannelInput {
  name: string
  protocol: AiProtocol
  baseUrl: string
  apiKey: string
  model: string
  isActive?: boolean
}

export interface AiChannelTestInput {
  channelId?: string
  protocol?: AiProtocol
  baseUrl?: string
  apiKey?: string
  model?: string
  ocrText: string
}

const inFlightGets = new Map<string, Promise<unknown>>()

function dedupeGet<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const existing = inFlightGets.get(key)
  if (existing) return existing as Promise<T>
  const promise = loader().finally(() => {
    if (inFlightGets.get(key) === promise) inFlightGets.delete(key)
  })
  inFlightGets.set(key, promise)
  return promise
}

export const queries = {
  session: () => api.get<{ authenticated: boolean }>('/api/auth/session'),

  members: () =>
    dedupeGet('members', () => localQueries.members().then((local) => local ?? api.get<MembersResponse>('/api/members'))),
  themeCatalog: (refresh = false) =>
    api.get<ThemeCatalogResponse>(refresh ? '/api/themes/catalog?refresh=1' : '/api/themes/catalog'),
  createMember: async (input: { name: string }) => {
    const res = await api.post<{ member: MemberDto }>('/api/members', input)
    await patchLocalMember(res.member)
    return res
  },
  updateMember: async (
    id: string,
    input: Partial<Pick<MemberDto, 'name' | 'sortOrder' | 'archived' | 'theme' | 'font'>>,
  ) => {
    const res = await api.patch<{ member: MemberDto }>(`/api/members/${id}`, clean(input))
    await patchLocalMember(res.member)
    return res
  },
  deleteMember: (id: string) => onlineMutation(api.delete<{ ok: true }>(`/api/members/${id}`)),
  memberBackground: (id: string) => api.get<MemberBackgroundResponse>(`/api/members/${id}/background`),
  uploadMemberBackground: async (id: string, backgroundImage: string) => {
    const res = await api.post<{ member: MemberDto; version: string }>(`/api/members/${id}/background`, {
      backgroundImage,
    })
    await patchLocalMember(res.member)
    return res
  },
  deleteMemberBackground: async (id: string) => {
    const res = await api.delete<{ member: MemberDto }>(`/api/members/${id}/background`)
    await patchLocalMember(res.member)
    return res
  },

  summary: (month: string, recent = 0, owner = 'all') =>
    localQueries.summary(month, recent, owner).then((local) => local ?? api.get<SummaryResponse>(`/api/summary?month=${month}&recent=${recent}&owner=${encodeURIComponent(owner)}`)),

  stats: (month: string, months = 6, owner = 'all') =>
    localQueries.stats(month, months, owner).then((local) => local ?? api.get<StatsResponse>(`/api/stats?month=${month}&months=${months}&owner=${encodeURIComponent(owner)}`)),

  budgets: (month: string) =>
    dedupeGet(`budgets:${month}`, async () => {
      if (navigator.onLine) {
        try {
          const value = await api.get<BudgetsResponse>(`/api/budgets?month=${month}`)
          await localDb.resources.put({ key: `offline-budgets:${month}`, value, at: Date.now() }).catch(() => {})
          return (await localQueries.budgets(month)) ?? value
        } catch (error) {
          const local = await localQueries.budgets(month)
          if (local) return local
          throw error
        }
      }
      const local = await localQueries.budgets(month)
      return local ?? api.get<BudgetsResponse>(`/api/budgets?month=${month}`)
    }),

  saveBudget: (input: BudgetInput) =>
    api.post<{ budget: BudgetDto }>('/api/budgets', clean(input)),

  deleteBudget: (id: string) => api.delete<{ ok: true }>(`/api/budgets/${id}`),

  recurringRules: () => dedupeGet('recurring', () => api.get<RecurringRulesResponse>('/api/recurring')),

  createRecurringRule: (input: RecurringInput) =>
    api.post<{ rule: RecurringRuleDto }>('/api/recurring', clean(input)),

  updateRecurringRule: (id: string, input: Partial<RecurringInput> & { isActive?: boolean }) =>
    api.patch<{ rule: RecurringRuleDto }>(`/api/recurring/${id}`, clean(input)),

  deleteRecurringRule: (id: string) => api.delete<{ ok: true }>(`/api/recurring/${id}`),

  subscriptions: (owner: LedgerScope = 'all') =>
    dedupeGet(`subscriptions:${owner}`, async () => {
      const cacheKey = `offline-subscriptions:${owner}`
      const url = `/api/subscriptions?owner=${encodeURIComponent(owner)}`
      if (navigator.onLine) {
        try {
          const value = await api.get<SubscriptionsResponse>(url)
          await localDb.resources.put({ key: cacheKey, value, at: Date.now() }).catch(() => {})
          return value
        } catch (error) {
          const cached = await localDb.resources.get(cacheKey).catch(() => undefined)
          if (cached?.value) return cached.value as SubscriptionsResponse
          throw error
        }
      }
      const cached = await localDb.resources.get(cacheKey).catch(() => undefined)
      if (cached?.value) return cached.value as SubscriptionsResponse
      return api.get<SubscriptionsResponse>(url)
    }),

  createSubscription: async (input: SubscriptionInput) => {
    const res = await api.post<{ subscription: SubscriptionDto }>('/api/subscriptions', clean(input))
    if (input.autoRecord) void syncOffline()
    return res
  },

  updateSubscription: async (id: string, input: Partial<SubscriptionInput>) => {
    const res = await api.patch<{ subscription: SubscriptionDto }>(`/api/subscriptions/${id}`, clean(input))
    if (input.autoRecord) void syncOffline()
    return res
  },

  deleteSubscription: (id: string) => api.delete<{ ok: true }>(`/api/subscriptions/${id}`),

  /** 把该发生的周期账补出来。幂等，可以放心重复调。 */
  transactions: (params: {
    owner?: string
    month?: string
    from?: string
    to?: string
    categoryId?: string
    accountId?: string
    limit?: number
  }) => {
    const search = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) search.set(key, String(value))
    }
    return localQueries.transactions(params).then((local) => local ?? api.get<TransactionListResponse>(`/api/transactions?${search.toString()}`))
  },

  accounts: () =>
    dedupeGet('accounts', () => localQueries.accounts().then((local) => local ?? api.get<AccountsResponse>('/api/accounts'))),

  categories: () =>
    dedupeGet('categories', () => localQueries.categories().then((local) => local ?? api.get<CategoriesResponse>('/api/categories'))),

  createTransaction: (input: TransactionInput) =>
    queueTransaction('POST', input),

  updateTransaction: (id: string, input: Partial<TransactionInput>) =>
    queueTransaction('PATCH', input, id),

  deleteTransaction: async (id: string) => { await queueTransaction('DELETE', undefined, id); return { ok: true as const } },

  transaction: (id: string) =>
    localQueries.transaction(id).then((local) =>
      local ?? api.get<{ transaction: TransactionDto }>(`/api/transactions/${id}`).then((res) => res.transaction),
    ),

  createRefund: async (transactionId: string, input: TransactionRefundInput) => {
    if (await localDb.outbox.where('id').equals(transactionId).count() > 0) await syncOffline()
    const res = await api.post<{ refund: TransactionRefundDto; transaction: TransactionDto }>(
      `/api/transactions/${transactionId}/refunds`,
      clean(input),
    )
    await patchLocalTransaction(res.transaction)
    return res
  },

  updateRefund: async (transactionId: string, refundId: string, input: Partial<TransactionRefundInput>) => {
    if (await localDb.outbox.where('id').equals(transactionId).count() > 0) await syncOffline()
    const res = await api.patch<{ refund: TransactionRefundDto; transaction: TransactionDto }>(
      `/api/transactions/${transactionId}/refunds/${refundId}`,
      clean(input),
    )
    await patchLocalTransaction(res.transaction)
    return res
  },

  deleteRefund: async (transactionId: string, refundId: string) => {
    if (await localDb.outbox.where('id').equals(transactionId).count() > 0) await syncOffline()
    const res = await api.delete<{ ok: true; transaction: TransactionDto | null }>(
      `/api/transactions/${transactionId}/refunds/${refundId}`,
    )
    await patchLocalTransaction(res.transaction)
    return res
  },

  createAccount: async (input: AccountInput) => {
    const res = await api.post<{ account: AccountDto }>('/api/accounts', clean(input))
    await patchLocalAccount(res.account)
    return res
  },

  updateAccount: async (id: string, input: Partial<AccountInput> & { archived?: boolean }) => {
    const res = await api.patch<{ account: AccountDto }>(`/api/accounts/${id}`, clean(input))
    await patchLocalAccount(res.account)
    return res
  },

  deleteAccount: async (id: string) => {
    const res = await api.delete<{ ok: true }>(`/api/accounts/${id}`)
    await deleteLocalAccount(id)
    return res
  },

  createCategory: async (input: CategoryInput) => {
    const res = await api.post<{ category: CategoryDto }>('/api/categories', clean(input))
    await patchLocalCategory(res.category)
    return res
  },

  updateCategory: async (id: string, input: { defaultShared?: boolean; name?: string; icon?: string | null; archived?: boolean }) => {
    const res = await api.patch<{ category: CategoryDto }>(`/api/categories/${id}`, clean(input))
    await patchLocalCategory(res.category, input.archived !== undefined)
    return res
  },

  deleteCategory: async (id: string) => {
    const res = await api.delete<{ ok: true }>(`/api/categories/${id}`)
    await deleteLocalCategory(id)
    return res
  },

  aiChannels: () => dedupeGet('ai-channels', () => api.get<AiChannelsResponse>('/api/ai-channels')),

  createAiChannel: (input: AiChannelInput) =>
    api.post<{ channel: AiChannelDto }>('/api/ai-channels', clean(input)),

  updateAiChannel: (id: string, input: Partial<AiChannelInput>) =>
    api.patch<{ channel: AiChannelDto }>(`/api/ai-channels/${id}`, clean(input)),

  deleteAiChannel: (id: string) => api.delete<{ ok: true }>(`/api/ai-channels/${id}`),

  testAiChannel: (input: AiChannelTestInput) =>
    apiFetch<AiChannelTestResponse>('/api/ai-channels/test', {
      method: 'POST',
      body: JSON.stringify(clean(input)),
      signal: AbortSignal.timeout(18_000),
    }),
}
