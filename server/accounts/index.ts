/** 账户列表与新建。余额由初始余额加流水影响实时计算。 */
import type { AccountDto, AccountsResponse } from '../../shared/contracts.ts'
import { db, sql } from '../_lib/db.ts'
import { checkedMemberId, accountDtoFrom, loadAccount, type RawAccountRow } from '../_lib/queries.ts'
import { json, parseBody, route } from '../_lib/route.ts'
import { accountCreateSchema } from '../_lib/validators.ts'
import { accounts } from '../../db/schema.ts'

/** 单次查询汇总所有账户余额（含退款入账），UNION ALL 避免多表 JOIN 放大。 */
async function listAccounts(): Promise<AccountDto[]> {
  const rows = (await sql()`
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
      where account_id is not null
      union all
      select
        to_account_id as account_id,
        amount_cents as delta_cents
      from transactions
      where kind = 'transfer' and to_account_id is not null
      union all
      select
        account_id,
        amount_cents as delta_cents
      from transaction_refunds
      where account_id is not null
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
    order by (a.archived_at is not null), a.sort_order, a.created_at
  `) as unknown as RawAccountRow[]

  return rows.map(accountDtoFrom)
}

export default route({
  GET: async (_req, res) => {
    const list = await listAccounts()
    const netWorthCents = list
      .filter((a) => !a.archived && a.includeInNetWorth)
      .reduce((sum, a) => sum + a.balanceCents, 0)

    const payload: AccountsResponse = { accounts: list, netWorthCents }
    json(res, 200, payload)
  },

  POST: async (req, res) => {
    const input = parseBody(req, accountCreateSchema)

    // 并行查询排序位与成员校验，减少 Neon HTTP 串行往返。
    const [maxRows, memberId] = await Promise.all([
      sql()`select coalesce(max(sort_order), 0) as max_sort from accounts` as unknown as Promise<Array<{ max_sort: number }>>,
      checkedMemberId(input.memberId ?? null),
    ])
    const maxRow = maxRows[0]

    const [created] = await db()
      .insert(accounts)
      .values({
        ownerKind: input.ownerKind,
        memberId,
        name: input.name,
        kind: input.kind,
        icon: input.icon,
        initialBalanceCents: input.initialBalanceCents,
        includeInNetWorth: input.includeInNetWorth,
        sortOrder: Number(maxRow?.max_sort ?? 0) + 10,
      })
      .returning({ id: accounts.id })

    // 仅回读新建账户，避免重新聚合全部账户。
    json(res, 201, { account: created ? await loadAccount(created.id) : null })
  },
})
