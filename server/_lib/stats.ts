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
    with scoped as (
      select
        t.id,
        t.occurred_on,
        t.kind,
        t.amount_cents,
        t.category_id,
        t.member_id
      from transactions t
      where t.occurred_on >= ${from} and t.occurred_on <= ${upperBound}
    ),
    refund_totals as (
      select r.transaction_id, sum(r.amount_cents) as refunded_cents
      from transaction_refunds r
      where r.transaction_id in (select id from scoped where kind = 'expense')
      group by r.transaction_id
    ),
    effective as (
      select
        t.occurred_on,
        t.kind,
        t.category_id,
        t.member_id,
        case
          when t.kind = 'expense' then greatest(0, t.amount_cents - coalesce(rf.refunded_cents, 0))
          else t.amount_cents
        end as effective_cents
      from scoped t
      left join refund_totals rf on rf.transaction_id = t.id
    )
    select
      to_char(e.occurred_on, 'YYYY-MM') as month,
      e.occurred_on::text as date,
      e.kind,
      coalesce(c.parent_id, c.id) as category_id,
      root.name as category_name,
      root.icon as category_icon,
      e.member_id, m.name as member_name,
      sum(e.effective_cents) as amount_cents,
      count(*) as txn_count,
      max(e.effective_cents) as maximum_cents,
      sum(case when e.kind = 'expense' and e.effective_cents <= 2000 then e.effective_cents else 0 end) as small_cents
    from effective e
    left join members m on m.id = e.member_id
    left join categories c on c.id = e.category_id
    left join categories root on root.id = coalesce(c.parent_id, c.id)
    where e.kind <> 'expense' or e.effective_cents > 0
    group by 1, 2, 3, 4, 5, 6, e.member_id, m.name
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
