import Dexie, { type Table } from 'dexie'
import type { MemberDto, AccountDto, CategoryDto, TransactionDto } from '@shared/contracts'

export interface PendingChange {
  sequence?: number
  /** v1 快照离线期间尚不知道主成员 ID。 */
  legacyOwner?: boolean
  id: string
  method: 'POST' | 'PATCH' | 'DELETE'
  transaction: TransactionDto
  /** 服务端明确拒绝的操作可由用户修正；断线不能当作未写入。 */
  errorStatus?: number
}

export interface LocalMeta {
  key: string
  value: string
}

let dbEpoch = 0
const mutationListeners = new Set<() => void>()

export function getLocalDbEpoch(): number {
  return dbEpoch
}

export function invalidateLocalDbCache(): void {
  dbEpoch += 1
  for (const listener of mutationListeners) listener()
}

export function onLocalDbMutated(listener: () => void): () => void {
  mutationListeners.add(listener)
  return () => mutationListeners.delete(listener)
}

/** 账目与待同步队列分开存储；服务器快照永远不会覆盖本机待同步操作。 */
export class LedgerDatabase extends Dexie {
  members!: Table<MemberDto, string>
  accounts!: Table<AccountDto, string>
  categories!: Table<CategoryDto, string>
  transactions!: Table<TransactionDto, string>
  outbox!: Table<PendingChange, number>
  meta!: Table<LocalMeta, string>
  resources!: Table<{ key: string; value: unknown; at: number }, string>

  constructor(name = 'shibei-ledger') {
    super(name)
    this.version(1).stores({
      accounts: 'id', categories: 'id', transactions: 'id, occurredOn',
      outbox: '++sequence, id', meta: 'key', resources: 'key',
    })
    this.version(2).stores({
      members: 'id', accounts: 'id', categories: 'id', transactions: 'id, occurredOn, memberId',
      outbox: '++sequence, id', meta: 'key', resources: 'key',
    })

    // 在 DBCore 层统一拦截所有核心表写入与清空，保证内存快照零陈旧。
    this.use({
      stack: 'dbcore',
      name: 'shibei-cache-invalidator',
      create(downlevelDatabase) {
        return {
          ...downlevelDatabase,
          table(tableName) {
            const downlevelTable = downlevelDatabase.table(tableName)
            if (tableName === 'resources') return downlevelTable
            return {
              ...downlevelTable,
              mutate(req) {
                invalidateLocalDbCache()
                return downlevelTable.mutate(req).then((res) => {
                  invalidateLocalDbCache()
                  return res
                })
              },
            }
          },
        }
      },
    })
    this.on('close', invalidateLocalDbCache)
  }
}

export const localDb = new LedgerDatabase()

let cachedSessionEpoch = -1
let cachedSessionValue = false

export async function hasOfflineSession(): Promise<boolean> {
  const epoch = dbEpoch
  if (cachedSessionEpoch === epoch) return cachedSessionValue
  try {
    const value = Boolean((await localDb.meta.get('session'))?.value)
    if (dbEpoch === epoch) {
      cachedSessionEpoch = epoch
      cachedSessionValue = value
    }
    return value
  } catch {
    return false
  }
}
