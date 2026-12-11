import type { TransactionKind } from '../../shared/domain.ts'
import { sql } from './db.ts'
import { toCents } from './money.ts'
import type { StatsGroup } from '../../shared/stats.ts'
export { buildStats, type StatsGroup } from '../../shared/stats.ts'

interface RawGroup {
  member_id: string | null
  member_name: string | null
  month: string
  date: string
  kind: TransactionKind
  category_id: string | null
  category_name: string | null
  category_icon: string | null
  amount_cents: string | number
  txn_count: string | number
  maximum_cents: string | number
  small_cents: string | number
}

export async function loadGroups(from: string, to: string, owner = 'all'): Promise<StatsGroup[]> {
  const q = sql()
  const upperBound = owner === 'all' ? to : owner === 'shared'
    ? q`${to}::date and t.member_id is null`
    : q`${to}::date and t.member_id = ${owner}::uuid`
  const rows = (await q`
    select
      to_char(t.occurred_on, 'YYYY-MM') as month,
      t.occurred_on::text as date,
      t.kind,
      coalesce(c.parent_id, c.id) as category_id,
      root.name as category_name,
      root.icon as category_icon,
      t.member_id, m.name as member_name,
      sum(t.amount_cents) as amount_cents,
      count(*) as txn_count,
      max(t.amount_cents) as maximum_cents,
      sum(case when t.kind = 'expense' and t.amount_cents <= 2000 then t.amount_cents else 0 end) as small_cents
    from transactions t
    left join members m on m.id = t.member_id
    left join categories c on c.id = t.category_id
    left join categories root on root.id = coalesce(c.parent_id, c.id)
    where t.occurred_on >= ${from} and t.occurred_on <= ${upperBound}
    group by 1, 2, 3, 4, 5, 6, t.member_id, m.name
    order by 2, 3
  `) as unknown as RawGroup[]

  return rows.map((row) => ({
    memberId: row.member_id,
    memberName: row.member_name,
    month: row.month,
    date: row.date,
    kind: row.kind,
    categoryId: row.category_id,
    categoryName: row.category_name,
    categoryIcon: row.category_icon,
    amountCents: toCents(row.amount_cents),
    count: Number(row.txn_count),
    maximumCents: toCents(row.maximum_cents),
    smallCents: toCents(row.small_cents),
  }))
}
