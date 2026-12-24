// @vitest-environment node
/** 性能关键路径正确性守卫与可选量化基准测试（设 RUN_PERF_BENCH=1 运行完整 5,000 笔基准对比）。 */
import 'fake-indexeddb/auto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { Readable } from 'node:stream'
import { afterEach, describe, expect, test, vi } from 'vitest'

import type { AccountDto, CategoryDto, MemberDto, TransactionDto } from '@shared/contracts'
import { addMonths, monthRange } from '@shared/period'
import { buildStats, type StatsGroup } from '@shared/stats'
import { shiftDateKey, weekdayOfDateKey } from '@/lib/date'
import { formatYuan } from '@/lib/money'
import { localQueries, queueTransaction } from '@/lib/offline'
import { getLocalDbEpoch, localDb } from '@/lib/offline-db'
import { readCache, writeCache } from '@/lib/resource-cache'
import { issueSessionToken, verifySessionToken } from '../../server/_lib/auth'
import { nextOccurrenceAfter, occurrences, type RecurringRuleShape } from '../../server/_lib/recurring'
import { createStandaloneHandler } from '../../server/standalone'

function makeSampleDataset(count: number) {
  const members: MemberDto[] = [
    { id: 'm1', name: '我', sortOrder: 0, archived: false, transactionCount: 0, theme: 'classic', font: 'pixel', hasBackgroundImage: false, backgroundImageVersion: null },
    { id: 'm2', name: 'TA', sortOrder: 10, archived: false, transactionCount: 0, theme: 'classic', font: 'pixel', hasBackgroundImage: false, backgroundImageVersion: null },
    { id: 'm3', name: '家庭', sortOrder: 20, archived: false, transactionCount: 0, theme: 'classic', font: 'pixel', hasBackgroundImage: false, backgroundImageVersion: null },
  ]
  const accounts: AccountDto[] = Array.from({ length: 10 }, (_, i) => ({
    id: `acc-${i}`,
    name: `账户${i}`,
    kind: 'debit',
    ownerKind: i < 3 ? 'member' : 'shared',
    memberId: i < 3 ? members[i]!.id : null,
    memberName: i < 3 ? members[i]!.name : null,
    icon: 'Wallet',
    initialBalanceCents: 100_000,
    balanceCents: 100_000,
    includeInNetWorth: true,
    sortOrder: i * 10,
    archived: false,
    transactionCount: 0,
  }))
  const categories: CategoryDto[] = []
  for (let r = 0; r < 10; r += 1) {
    categories.push({
      id: `cat-r-${r}`,
      name: r === 0 ? '餐饮' : `一级${r}`,
      kind: r < 8 ? 'expense' : 'income',
      parentId: null,
      icon: 'Wallet',
      sortOrder: r * 10,
      isSystem: true,
      defaultShared: false,
      archived: false,
    })
    for (let c = 0; c < 3; c += 1) {
      categories.push({
        id: `cat-c-${r}-${c}`,
        name: `子目${r}-${c}`,
        kind: r < 8 ? 'expense' : 'income',
        parentId: `cat-r-${r}`,
        icon: null,
        sortOrder: c * 10,
        isSystem: false,
        defaultShared: false,
        archived: false,
      })
    }
  }
  const txns: TransactionDto[] = Array.from({ length: count }, (_, i) => {
    const mOffset = -(i % 24)
    const month = addMonths('2026-12', mOffset)
    const day = String((i % 28) + 1).padStart(2, '0')
    const kind = i % 10 === 0 ? 'income' : i % 15 === 0 ? 'transfer' : 'expense'
    const cat = kind === 'transfer' ? null : categories[(i % 30) + 10]!
    return {
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      memberId: i % 3 === 0 ? null : members[i % 2]!.id,
      memberName: null,
      kind,
      amountCents: 1200 + (i % 50) * 100,
      refundedCents: 0,
      refunds: [],
      occurredOn: `${month}-${day}`,
      note: `账目 ${i}`,
      categoryId: cat?.id ?? null,
      categoryName: cat?.name ?? null,
      parentCategoryId: cat?.parentId ?? null,
      parentCategoryName: null,
      categoryIcon: null,
      accountId: accounts[i % 10]!.id,
      accountName: null,
      toAccountId: kind === 'transfer' ? accounts[(i + 1) % 10]!.id : null,
      toAccountName: null,
      recurringRuleId: null,
      createdAt: `${month}-${day}T08:00:00.000Z`,
    }
  })
  return { members, accounts, categories, txns }
}

afterEach(async () => {
  vi.restoreAllMocks()
  await localDb.transaction('rw', localDb.tables, async () => {
    for (const t of localDb.tables) await t.clear()
  })
})

describe('性能关键路径正确性守卫', () => {
  test('formatYuan 纯整数快路径与 Intl.NumberFormat 保持完全一致', () => {
    const intl = new Intl.NumberFormat('zh-CN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      useGrouping: true,
    })
    const samples = [0, 1, -1, 50, -99, 100, 12345, -12345, 999999, 1000000, -123456789, 98765432100]
    for (const cents of samples) {
      expect(formatYuan(cents)).toBe(intl.format(Math.abs(cents) / 100))
    }
  })

  test('nextOccurrenceAfter O(1) 算法与全量 occurrences 扫描结果一致', () => {
    const rules: RecurringRuleShape[] = [
      { id: 'd1', memberId: null, kind: 'expense', amountCents: 100, categoryId: null, accountId: null, toAccountId: null, note: '', frequency: 'daily', intervalCount: 3, dayOfMonth: null, dayOfWeek: null, startsOn: '2020-02-29', endsOn: null, lastGeneratedOn: null, isActive: true },
      { id: 'w1', memberId: null, kind: 'expense', amountCents: 100, categoryId: null, accountId: null, toAccountId: null, note: '', frequency: 'weekly', intervalCount: 2, dayOfMonth: null, dayOfWeek: 5, startsOn: '2021-01-01', endsOn: null, lastGeneratedOn: null, isActive: true },
      { id: 'm1', memberId: null, kind: 'expense', amountCents: 100, categoryId: null, accountId: null, toAccountId: null, note: '', frequency: 'monthly', intervalCount: 1, dayOfMonth: 31, dayOfWeek: null, startsOn: '2023-01-31', endsOn: null, lastGeneratedOn: null, isActive: true },
      { id: 'y1', memberId: null, kind: 'expense', amountCents: 100, categoryId: null, accountId: null, toAccountId: null, note: '', frequency: 'yearly', intervalCount: 1, dayOfMonth: 29, dayOfWeek: null, startsOn: '2024-02-29', endsOn: null, lastGeneratedOn: null, isActive: true },
    ]
    for (const rule of rules) {
      const expected = occurrences(rule, '2028-12-31').find((d) => d > '2026-02-15') ?? null
      expect(nextOccurrenceAfter(rule, '2026-02-15')).toBe(expected)
    }
  })

  test('localDb 写代次缓存：连续只读复用内存快照，任意写操作立即失效', async () => {
    const { members, accounts, categories, txns } = makeSampleDataset(40)
    await localDb.transaction('rw', localDb.tables, async () => {
      await localDb.members.bulkPut(members)
      await localDb.accounts.bulkPut(accounts)
      await localDb.categories.bulkPut(categories)
      await localDb.transactions.bulkPut(txns)
      await localDb.meta.bulkPut([
        { key: 'session', value: 'guard' },
        { key: 'ready', value: 'ready' },
        { key: 'primaryMemberId', value: 'm1' },
        { key: 'timeZone', value: 'Asia/Shanghai' },
      ])
    })

    const spy = vi.spyOn(localDb.transactions, 'toArray')
    const epochBefore = getLocalDbEpoch()

    await localQueries.summary('2026-12', 5, 'all')
    await localQueries.accounts()
    await localQueries.stats('2026-12', 6, 'all')
    await localQueries.transactions({ month: '2026-12', owner: 'all', limit: 500 })
    expect(spy).toHaveBeenCalledTimes(1)

    await localDb.transactions.put({
      ...txns[0]!,
      id: '00000000-0000-4000-8000-ffffffffffff',
      amountCents: 9999,
    })
    expect(getLocalDbEpoch()).toBeGreaterThan(epochBefore)

    await localQueries.summary('2026-12', 5, 'all')
    expect(spy).toHaveBeenCalledTimes(2)
  })
})

describe.skipIf(!process.env.RUN_PERF_BENCH)('全链路量化基准测试（5,000 笔流水）', () => {
  test('输出优化前后各项操作耗时与加速比', async () => {
    const { members, accounts, categories, txns } = makeSampleDataset(5000)
    await localDb.transaction('rw', localDb.tables, async () => {
      await localDb.members.bulkPut(members)
      await localDb.accounts.bulkPut(accounts)
      await localDb.categories.bulkPut(categories)
      await localDb.transactions.bulkPut(txns)
      await localDb.meta.bulkPut([
        { key: 'session', value: 'bench' },
        { key: 'ready', value: 'ready' },
        { key: 'primaryMemberId', value: 'm1' },
        { key: 'timeZone', value: 'Asia/Shanghai' },
      ])
      await localDb.resources.put({
        key: 'offline-budgets:2026-12',
        at: Date.now(),
        value: {
          month: '2026-12',
          overall: { id: 'b0', periodMonth: '2026-12-01', categoryId: null, categoryName: null, categoryIcon: null, amountCents: 500000, spentCents: 0, remainingCents: 500000, txnCount: 0 },
          categories: Array.from({ length: 8 }, (_, r) => ({
            id: `b-${r}`,
            periodMonth: '2026-12-01',
            categoryId: `cat-r-${r}`,
            categoryName: `一级${r}`,
            categoryIcon: 'Wallet',
            amountCents: 100000,
            spentCents: 0,
            remainingCents: 100000,
            txnCount: 0,
          })),
        },
      })
    })

    const fmtMs = (ms: number) => (ms < 1 ? `${(ms * 1000).toFixed(1)} µs` : `${ms.toFixed(2)} ms`)
    const rows: string[] = []
    async function bench(label: string, baseFn: () => Promise<void> | void, optFn: () => Promise<void> | void, runs = 10) {
      await baseFn()
      await optFn()
      const t0 = performance.now()
      for (let i = 0; i < runs; i += 1) await baseFn()
      const baseAvg = (performance.now() - t0) / runs
      const t1 = performance.now()
      for (let i = 0; i < runs; i += 1) await optFn()
      const optAvg = (performance.now() - t1) / runs
      const speedup = baseAvg / Math.max(optAvg, 0.0001)
      rows.push(`${label.padEnd(46)} | Base: ${fmtMs(baseAvg).padStart(10)} | Opt: ${fmtMs(optAvg).padStart(10)} | ${speedup.toFixed(1)}x`)
    }

    async function legacyOfflineData() {
      return localDb.transaction('r', localDb.tables, async () => {
        const ms = (await localDb.members.toArray()).sort((a, b) => a.sortOrder - b.sortOrder)
        const accs = (await localDb.accounts.toArray()).map((row) => ({
          ...row,
          memberName: ms.find((m) => m.id === row.memberId)?.name ?? null,
        }))
        const cats = await localDb.categories.toArray()
        const items = new Map((await localDb.transactions.toArray()).map((item) => [item.id, item]))
        for (const change of await localDb.outbox.orderBy('sequence').toArray()) {
          if (change.method === 'DELETE') items.delete(change.id)
          else items.set(change.id, change.transaction)
        }
        const list = [...items.values()]
          .map((item) => {
            const category = cats.find((r) => r.id === item.categoryId)
            const parent = cats.find((r) => r.id === category?.parentId)
            return {
              ...item,
              memberName: ms.find((m) => m.id === item.memberId)?.name ?? null,
              categoryName: category?.name ?? null,
              parentCategoryId: parent?.id ?? null,
              parentCategoryName: parent?.name ?? null,
              accountName: accs.find((r) => r.id === item.accountId)?.name ?? null,
              toAccountName: accs.find((r) => r.id === item.toAccountId)?.name ?? null,
            }
          })
          .sort((a, b) => b.occurredOn.localeCompare(a.occurredOn) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date())
        return { members: ms, accounts: accs, categories: cats, transactions: list, today }
      })
    }

    await bench(
      '1. localQueries.summary (5000 txns)',
      async () => {
        const data = await legacyOfflineData()
        data.transactions.filter((r) => r.occurredOn.startsWith('2026-12')).slice(0, 5)
      },
      async () => { await localQueries.summary('2026-12', 5, 'all') },
      6,
    )

    await bench(
      '2. localQueries.transactions (5000 txns)',
      async () => {
        const data = await legacyOfflineData()
        data.transactions.filter((r) => r.occurredOn >= '2026-12-01' && r.occurredOn <= '2026-12-31')
      },
      async () => { await localQueries.transactions({ month: '2026-12', owner: 'all', limit: 500 }) },
      6,
    )

    await bench(
      '3. localQueries.accounts (5000 txns)',
      async () => {
        const data = await legacyOfflineData()
        data.accounts.map((acc) => {
          let bal = acc.initialBalanceCents
          for (const item of data.transactions) {
            if (item.accountId === acc.id) bal += item.kind === 'income' ? item.amountCents : -item.amountCents
          }
          return bal
        })
      },
      async () => { await localQueries.accounts() },
      6,
    )

    await bench(
      '4. localQueries.stats (6m, 5000 txns)',
      async () => {
        const data = await legacyOfflineData()
        const groups: StatsGroup[] = data.transactions.map((r) => ({
          memberId: r.memberId,
          memberName: r.memberName,
          month: r.occurredOn.slice(0, 7),
          date: r.occurredOn,
          kind: r.kind,
          categoryId: r.parentCategoryId ?? r.categoryId,
          categoryName: r.parentCategoryName ?? r.categoryName,
          categoryIcon: r.categoryIcon,
          amountCents: r.amountCents,
          count: 1,
          maximumCents: r.amountCents,
          smallCents: r.kind === 'expense' && r.amountCents <= 2000 ? r.amountCents : 0,
        }))
        buildStats(groups, '2026-12', 6, '2026-12-24', { includeOwnerBreakdown: true, members: data.members })
      },
      async () => { await localQueries.stats('2026-12', 6, 'all') },
      6,
    )

    await bench(
      '5. localQueries.budgets (5000 txns)',
      async () => {
        const data = await legacyOfflineData()
        for (let r = 0; r < 8; r += 1) {
          data.transactions.filter((row) => row.kind === 'expense' && row.occurredOn.startsWith('2026-12') && row.parentCategoryId === `cat-r-${r}`)
        }
      },
      async () => { await localQueries.budgets('2026-12') },
      6,
    )

    await bench(
      '6. queueTransaction save (5000 txns in DB)',
      async () => { await legacyOfflineData() },
      async () => {
        await queueTransaction('POST', { kind: 'expense', amountCents: 1800, occurredOn: '2026-12-24', categoryId: 'cat-c-0-0', accountId: 'acc-0' })
      },
      6,
    )

    const intlYuan = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true })
    await bench(
      '7. formatYuan (x20,000 calls)',
      () => { for (let i = 0; i < 20_000; i += 1) intlYuan.format((i * 137) / 100) },
      () => { for (let i = 0; i < 20_000; i += 1) formatYuan(i * 137) },
      8,
    )

    const daily8yRule: RecurringRuleShape = {
      id: 'r1', memberId: null, kind: 'expense', amountCents: 1000, categoryId: null, accountId: null, toAccountId: null,
      note: '', frequency: 'daily', intervalCount: 1, dayOfMonth: null, dayOfWeek: null,
      startsOn: '2018-01-01', endsOn: null, lastGeneratedOn: '2026-12-23', isActive: true,
    }
    await bench(
      '8. nextOccurrenceAfter (8y daily, x50)',
      () => { for (let i = 0; i < 50; i += 1) occurrences(daily8yRule, '2028-01-31').find((d) => d > '2026-12-24') },
      () => { for (let i = 0; i < 50; i += 1) nextOccurrenceAfter(daily8yRule, '2026-12-24') },
      8,
    )

    await bench(
      '9. calendar date math (x5,000 calls)',
      () => {
        for (let i = 0; i < 5_000; i += 1) {
          new Date(2026, 9, 14).getDay()
          new Date(Date.UTC(2026, 10, 0)).getUTCDate()
        }
      },
      () => {
        for (let i = 0; i < 5_000; i += 1) {
          weekdayOfDateKey('2026-10-14')
          shiftDateKey('2026-10-14', 1)
          monthRange('2026-10')
        }
      },
      8,
    )

    process.env.SESSION_SECRET = 's'.repeat(48)
    const { token } = await issueSessionToken()
    const { jwtVerify } = await import('jose')
    const keyBytes = new TextEncoder().encode(process.env.SESSION_SECRET)
    await bench(
      '10. verifySessionToken (x200 requests)',
      async () => {
        for (let i = 0; i < 200; i += 1) {
          await jwtVerify(token, keyBytes, { algorithms: ['HS256'], issuer: 'shibei-ledger', audience: 'shibei-owner' })
        }
      },
      async () => {
        for (let i = 0; i < 200; i += 1) await verifySessionToken(token)
      },
      5,
    )

    const tmpDist = mkdtempSync(path.join(os.tmpdir(), 'shibei-bench-'))
    mkdirSync(path.join(tmpDist, 'assets'), { recursive: true })
    const assetPath = path.join(tmpDist, 'assets', 'app.js')
    writeFileSync(assetPath, `export const data = ${JSON.stringify('拾贝记账'.repeat(8000))};`)
    const handler = createStandaloneHandler({ distDir: tmpDist })
    async function hitStandalone(headers: Record<string, string>) {
      const stream = Readable.from([]) as unknown as IncomingMessage
      stream.method = 'GET'
      stream.url = '/assets/app.js'
      stream.headers = headers
      const resObj = {
        statusCode: 200,
        headersSent: false,
        writableEnded: false,
        setHeader() {},
        end() {
          resObj.headersSent = true
          resObj.writableEnded = true
        },
      }
      await handler(stream, resObj as unknown as ServerResponse)
    }
    await bench(
      '11. standalone static serve (x200 reqs)',
      () => {
        for (let i = 0; i < 200; i += 1) {
          statSync(assetPath)
          readFileSync(assetPath)
        }
      },
      async () => {
        for (let i = 0; i < 200; i += 1) await hitStandalone({ 'accept-encoding': 'br, gzip' })
      },
      8,
    )
    rmSync(tmpDist, { recursive: true, force: true })

    // L1 resource-cache benchmark using mock localStorage
    const backing = new Map<string, string>()
    const mockStorage = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => { backing.set(k, v) },
      removeItem: (k: string) => { backing.delete(k) },
      clear: () => { backing.clear() },
      key: (i: number) => [...backing.keys()][i] ?? null,
      get length() { return backing.size },
    }
    const prevWindow = (globalThis as Record<string, unknown>).window
    ;(globalThis as Record<string, unknown>).window = { localStorage: mockStorage }
    const bigPayload = { items: txns.slice(0, 120) }
    writeCache('ledger:2026-12:500:all', bigPayload)
    const rawKey = [...backing.keys()].find((k) => k.includes('ledger:2026-12'))!
    await bench(
      '12. resource-cache L1 read (40KB, x1000)',
      () => {
        for (let i = 0; i < 1000; i += 1) {
          mockStorage.setItem('__probe__', '1')
          mockStorage.removeItem('__probe__')
          const raw = mockStorage.getItem(rawKey)
          if (raw) JSON.parse(raw)
        }
      },
      () => {
        for (let i = 0; i < 1000; i += 1) readCache('ledger:2026-12:500:all')
      },
      8,
    )
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window
    else (globalThis as Record<string, unknown>).window = prevWindow

    console.log('\n================ 拾贝记账 性能优化实测对比（5,000 笔流水） ================')
    for (const row of rows) console.log(row)
    console.log('===========================================================================\n')
    expect(rows.length).toBe(12)
  }, 60_000)
})
