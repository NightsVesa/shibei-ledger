/** 验证账户分类加载的请求代次、并发去重与失败重试。 */
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const membersMock = vi.fn()
const accountsMock = vi.fn()
const categoriesMock = vi.fn()

vi.mock('@/lib/queries', () => ({
  queries: {
    members: () => membersMock(),
    accounts: () => accountsMock(),
    categories: () => categoriesMock(),
  },
}))

const { useLedgerStore } = await import('@/stores/ledger')

function account(id: string, name: string) {
  return {
    id,
    name,
    kind: 'cash' as const,
    icon: 'Wallet',
    initialBalanceCents: 0,
    balanceCents: 0,
    includeInNetWorth: true,
    sortOrder: 0,
    archived: false,
    transactionCount: 0,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const accountsResponse = (list: ReturnType<typeof account>[]) => ({
  accounts: list,
  netWorthCents: 0,
})

const categoriesResponse = (names: string[]) => ({
  tree: {
    expense: names.map((name, i) => ({ id: `c${i}`, name, icon: 'Wallet', isSystem: true, children: [] })),
    income: [],
  },
  all: names.map((name, i) => ({
    id: `c${i}`,
    name,
    kind: 'expense' as const,
    parentId: null,
    icon: 'Wallet',
    sortOrder: 0,
    isSystem: true,
    archived: false,
  })),
})

beforeEach(() => {
  setActivePinia(createPinia())
  membersMock.mockReset().mockResolvedValue({ members: [] })
  accountsMock.mockReset()
  categoriesMock.mockReset()
})

describe('ledger store 的基本加载', () => {
  test('加载成功后账户、分类、树都有值', async () => {
    accountsMock.mockResolvedValue(accountsResponse([account('a1', '现金')]))
    categoriesMock.mockResolvedValue(categoriesResponse(['餐饮']))

    const ledger = useLedgerStore()
    await ledger.ensure()

    expect(ledger.accounts).toHaveLength(1)
    expect(ledger.categories).toHaveLength(1)
    expect(ledger.tree.expense[0].name).toBe('餐饮')
    expect(ledger.error).toBeNull()
  })

  test('并发 ensure 被合并成一个请求', async () => {
    accountsMock.mockResolvedValue(accountsResponse([account('a1', '现金')]))
    categoriesMock.mockResolvedValue(categoriesResponse([]))

    const ledger = useLedgerStore()
    await Promise.all([ledger.ensure(), ledger.ensure(), ledger.ensure()])

    expect(accountsMock).toHaveBeenCalledTimes(1)
    expect(categoriesMock).toHaveBeenCalledTimes(1)
  })

  test('已加载之后再 ensure 不重复请求', async () => {
    accountsMock.mockResolvedValue(accountsResponse([account('a1', '现金')]))
    categoriesMock.mockResolvedValue(categoriesResponse([]))

    const ledger = useLedgerStore()
    await ledger.ensure()
    await ledger.ensure()

    expect(accountsMock).toHaveBeenCalledTimes(1)
  })
})

describe('代次守卫：在途的旧响应不得写回', () => {
  test('reset() 之后，在途请求的结果必须被丢弃', async () => {
    // 旧会话的响应不得恢复已清空的数据。
    const pending = deferred<ReturnType<typeof accountsResponse>>()
    accountsMock.mockReturnValue(pending.promise)
    categoriesMock.mockResolvedValue(categoriesResponse([]))

    const ledger = useLedgerStore()
    const inFlight = ledger.ensure()

    // 用户在请求还没回来时退出了登录
    ledger.reset()
    expect(ledger.accounts).toHaveLength(0)

    // 旧会话的响应现在才到 —— 它属于上一个会话，不能写进来
    pending.resolve(accountsResponse([account('old', '上一本的账户')]))
    await inFlight

    expect(ledger.accounts).toHaveLength(0)
    expect(ledger.error).toBeNull()
  })

  test('refresh() 不会被写操作之前发出的请求吞掉', async () => {
    // 第一次请求故意拖住，模拟「设置页挂载时的 ensure() 还在飞」。
    const slow = deferred<ReturnType<typeof accountsResponse>>()
    accountsMock.mockReturnValueOnce(slow.promise)
    categoriesMock.mockResolvedValue(categoriesResponse([]))

    const ledger = useLedgerStore()
    const first = ledger.ensure()

    // 用户在这期间新建了一个账户，于是调 refresh()
    accountsMock.mockResolvedValueOnce(accountsResponse([account('a1', '现金'), account('a2', '新账户')]))
    const second = ledger.refresh()

    // 旧的慢请求先结束 —— 它必须被丢弃
    slow.resolve(accountsResponse([account('a1', '现金')]))
    await first
    await second

    // 新账户必须出现，而不是被旧响应覆盖掉
    expect(ledger.accounts.map((a) => a.name)).toContain('新账户')
    expect(accountsMock).toHaveBeenCalledTimes(2)
  })

  test('reset() 之后 ensure() 能重新加载（不会卡在已加载状态）', async () => {
    accountsMock.mockResolvedValue(accountsResponse([account('a1', '现金')]))
    categoriesMock.mockResolvedValue(categoriesResponse([]))

    const ledger = useLedgerStore()
    await ledger.ensure()
    ledger.reset()

    accountsMock.mockResolvedValue(accountsResponse([account('b1', '另一本')]))
    await ledger.ensure()

    expect(ledger.accounts.map((a) => a.name)).toEqual(['另一本'])
  })
})

describe('错误态', () => {
  test('失败后写人话的 error，并且可以重试成功', async () => {
    accountsMock.mockRejectedValueOnce(new Error('network'))
    categoriesMock.mockResolvedValue(categoriesResponse([]))

    const ledger = useLedgerStore()
    await ledger.ensure()

    expect(ledger.error).toBe('账户与分类加载失败。')
    expect(ledger.accounts).toHaveLength(0)

    // 加载失败后 ensure 须重新请求。
    accountsMock.mockResolvedValueOnce(accountsResponse([account('a1', '现金')]))
    await ledger.ensure()

    expect(ledger.error).toBeNull()
    expect(ledger.accounts).toHaveLength(1)
  })

  test('失败之后 loading 归位（否则界面会永远停在「正在载入」）', async () => {
    accountsMock.mockRejectedValueOnce(new Error('network'))
    categoriesMock.mockResolvedValue(categoriesResponse([]))

    const ledger = useLedgerStore()
    await ledger.ensure()

    expect(ledger.loading).toBe(false)
  })

  test('reset() 清掉错误态', async () => {
    accountsMock.mockRejectedValueOnce(new Error('network'))
    categoriesMock.mockResolvedValue(categoriesResponse([]))

    const ledger = useLedgerStore()
    await ledger.ensure()
    expect(ledger.error).not.toBeNull()

    ledger.reset()
    expect(ledger.error).toBeNull()
    expect(ledger.loading).toBe(false)
  })
})

describe('派生状态', () => {
  test('activeAccounts 排除已归档的（归档的账户不该出现在记账选择器里）', async () => {
    accountsMock.mockResolvedValue(
      accountsResponse([
        account('a1', '现金'),
        { ...account('a2', '旧卡'), archived: true },
      ]),
    )
    categoriesMock.mockResolvedValue(categoriesResponse([]))

    const ledger = useLedgerStore()
    await ledger.ensure()

    expect(ledger.accounts).toHaveLength(2)
    expect(ledger.activeAccounts.map((a) => a.name)).toEqual(['现金'])
  })

  test('categoryById / accountById 可按 id 查', async () => {
    accountsMock.mockResolvedValue(accountsResponse([account('a1', '现金')]))
    categoriesMock.mockResolvedValue(categoriesResponse(['餐饮']))

    const ledger = useLedgerStore()
    await ledger.ensure()

    expect(ledger.accountById.get('a1')?.name).toBe('现金')
    expect(ledger.categoryById.get('c0')?.name).toBe('餐饮')
  })

  test('revision 在 touch() 之后递增（视图据此重新拉数据）', async () => {
    const ledger = useLedgerStore()
    expect(ledger.revision).toBe(0)
    ledger.touch()
    expect(ledger.revision).toBe(1)
    ledger.touch()
    expect(ledger.revision).toBe(2)
  })
})

test('记住本机成员，归档时回退，分视角只计对应的有效账户', async () => {
  const members = [{ id: 'a', name: '我' }, { id: 'b', name: 'TA' }]
  membersMock.mockResolvedValue({ members })
  accountsMock.mockResolvedValue({ accounts: [
    { ...account('1', '现金'), ownerKind: 'unassigned', balanceCents: 10 },
    { ...account('2', '卡'), ownerKind: 'member', memberId: 'a', balanceCents: 30 },
    { ...account('3', '家用'), ownerKind: 'shared', balanceCents: 40 },
    { ...account('4', '旧卡'), ownerKind: 'shared', archived: true, balanceCents: 50 },
  ], netWorthCents: 80 })
  categoriesMock.mockResolvedValue(categoriesResponse([]))
  const ledger = useLedgerStore()
  await ledger.ensure()
  ledger.setDeviceMember('b')
  expect(localStorage.getItem('shibei.device-member-id')).toBe('b')
  expect(ledger.netWorthForScope('all')).toBe(80)
  expect(ledger.netWorthForScope('shared')).toBe(40)
  expect(ledger.netWorthForScope('a')).toBe(30)
  ledger.setScope('b')
  membersMock.mockResolvedValue({ members: [members[0], { ...members[1], archived: true }] })
  await ledger.refresh()
  expect(ledger.deviceMemberId).toBe('a')
  expect(ledger.ownerLabel('b')).toBe('TA')
  ledger.reset()
  expect(ledger.currentScope).toBe('all')
  expect(ledger.members).toEqual([])
})
