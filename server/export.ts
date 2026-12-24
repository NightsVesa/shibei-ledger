/** JSON 导出全部数据，金额为整数分；CSV 导出流水，金额为元，文本字段防止公式注入。 */
import type { ExportQueryInput } from './_lib/validators.ts'
import { sql } from './_lib/db.ts'
import { toCents } from './_lib/money.ts'
import { json, parseQuery, route } from './_lib/route.ts'
import { ApiError } from './_lib/http.ts'
import { exportQuerySchema } from './_lib/validators.ts'

const EXPORT_VERSION = 1

/** 限制单次导出笔数，避免超过平台响应大小限制。 */
const MAX_ROWS = 20_000

interface RawRow {
  member_id: string | null
  member_name: string | null
  id: string
  kind: string
  amount_cents: string | number
  refunded_cents: string | number
  occurred_on: string
  note: string
  category_name: string | null
  parent_category_name: string | null
  account_name: string | null
  to_account_name: string | null
  recurring_rule_id: string | null
  created_at: string
}

interface RawRefundRow {
  id: string
  transaction_id: string
  amount_cents: string | number
  occurred_on: string
  account_id: string | null
  account_name: string | null
  note: string
  created_at: string
}

export default route({
  GET: async (req, res) => {
    const query = parseQuery(req, exportQuerySchema)
    const range = resolveRange(query)

    // 生成文件前检查条数，超限时返回可操作的提示。
    const exceeded = await countOverLimit(range)
    if (exceeded) {
      throw new ApiError(
        413,
        `共 ${exceeded} 笔，单次最多导出 ${MAX_ROWS} 笔。请通过 from、to 参数缩小日期范围。`,
        'export_too_large',
      )
    }

    const stamp = new Date().toISOString()

    // CSV 仅需要流水表，跳过其余 7 张无关表的查询与映射开销。
    if (query.format === 'csv') {
      const transactions = await loadTransactionRows(range)
      sendCsv(res, transactions, stamp)
      return
    }

    const [transactions, transactionRefunds, accounts, categories, budgets, recurringRules, subscriptions, members] = await Promise.all([
      loadTransactionRows(range),
      loadRefundRows(range),
      sql()`select id, name, kind, owner_kind, member_id, icon, initial_balance_cents, include_in_net_worth, sort_order, archived_at from accounts order by sort_order`,
      sql()`select id, name, kind, default_shared, parent_id, icon, sort_order, is_system, archived_at from categories order by sort_order`,
      sql()`select id, period_month::text, category_id, amount_cents from budgets order by period_month`,
      sql()`select id, member_id, kind, amount_cents, category_id, account_id, to_account_id, note, frequency, interval_count, day_of_month, day_of_week, starts_on::text, ends_on::text, last_generated_on::text, is_active from recurring_rules order by created_at`,
      sql()`select id, name, icon, member_id, amount_cents, billing_cycle, status, started_on::text, trial_ends_on::text, cancelled_on::text, remind_days_before, category_id, account_id, auto_record, recurring_rule_id, url, note from subscriptions order by created_at`,
      sql()`select id, name, seed_key, sort_order, archived_at from members order by sort_order`,
    ])

    const refundsByTxn = new Map<string, Array<{
      id: string
      amountCents: number
      occurredOn: string
      accountId: string | null
      account: string | null
      note: string
      createdAt: string
    }>>()
    for (const r of transactionRefunds) {
      const list = refundsByTxn.get(r.transaction_id) ?? []
      list.push({
        id: r.id,
        amountCents: toCents(r.amount_cents),
        occurredOn: r.occurred_on,
        accountId: r.account_id,
        account: r.account_name,
        note: r.note,
        createdAt: r.created_at,
      })
      refundsByTxn.set(r.transaction_id, list)
    }

    sendFile(
      res,
      JSON.stringify(
        {
          _meta: {
            app: '拾贝记账',
            version: EXPORT_VERSION,
            exportedAt: stamp,
            range,
            // 文件内注明金额单位，避免元与分混淆。
            amountUnit: 'cent',
            amountUnitNote: '金额单位为分，1820 表示 ¥18.20。',
            dateFormat: 'YYYY-MM-DD',
            note: '流水按日期倒序；预算的 period_month 为当月 1 号。',
          },
          members,
          accounts,
          categories,
          budgets,
          recurringRules,
          subscriptions,
          transactionRefunds: transactionRefunds.map((row) => ({
            id: row.id,
            transactionId: row.transaction_id,
            amountCents: toCents(row.amount_cents),
            occurredOn: row.occurred_on,
            accountId: row.account_id,
            account: row.account_name,
            note: row.note,
            createdAt: row.created_at,
          })),
          transactions: transactions.map((row) => {
            const amountCents = toCents(row.amount_cents)
            const refundedCents = row.kind === 'expense' ? Math.min(amountCents, toCents(row.refunded_cents)) : 0
            return {
              id: row.id,
              memberId: row.member_id,
              owner: row.member_name ?? '共同',
              kind: row.kind,
              amountCents,
              refundedCents,
              netAmountCents: row.kind === 'expense' ? Math.max(0, amountCents - refundedCents) : amountCents,
              refunds: refundsByTxn.get(row.id) ?? [],
              occurredOn: row.occurred_on,
              note: row.note,
              category: row.category_name,
              parentCategory: row.parent_category_name,
              account: row.account_name,
              toAccount: row.to_account_name,
              recurringRuleId: row.recurring_rule_id,
              createdAt: row.created_at,
            }
          }),
        },
        null,
        2,
      ),
      'application/json; charset=utf-8',
      `shibei-ledger-${stamp.slice(0, 10)}.json`,
    )
  },
})

interface ExportRange { from: string | null; to: string | null; owner: string }

/** 未指定日期范围时导出全部历史记录。 */
function resolveRange(query: ExportQueryInput): ExportRange {
  return { owner: query.owner ?? 'all', from: query.from ?? null, to: query.to ?? null }
}

async function countOverLimit(range: ExportRange): Promise<number> {
  const [row] = (await sql()`
    select count(*) as total
    from transactions t
    where (${range.from}::date is null or occurred_on >= ${range.from}::date)
      and (${range.to}::date is null or occurred_on <= ${range.to}::date)
      and (${range.owner}::text = 'all' or t.member_id is not distinct from ${['shared', 'all'].includes(range.owner) ? null : range.owner}::uuid)
  `) as unknown as Array<{ total: string | number }>

  const total = Number(row?.total ?? 0)
  return total > MAX_ROWS ? total : 0
}

async function loadTransactionRows(range: ExportRange): Promise<RawRow[]> {
  return (await sql()`
    with scoped as (
      select
        t.id,
        t.member_id,
        t.kind,
        t.amount_cents,
        t.occurred_on,
        t.note,
        t.category_id,
        t.account_id,
        t.to_account_id,
        t.recurring_rule_id,
        t.created_at
      from transactions t
      where (${range.from}::date is null or t.occurred_on >= ${range.from}::date)
        and (${range.to}::date is null or t.occurred_on <= ${range.to}::date)
        and (${range.owner}::text = 'all' or t.member_id is not distinct from ${['shared', 'all'].includes(range.owner) ? null : range.owner}::uuid)
    ),
    refund_totals as (
      select r.transaction_id, sum(r.amount_cents) as refunded_cents
      from transaction_refunds r
      where r.transaction_id in (select id from scoped where kind = 'expense')
      group by r.transaction_id
    )
    select
      t.id,
      t.member_id, m.name as member_name,
      t.kind,
      t.amount_cents,
      coalesce(rf.refunded_cents, 0) as refunded_cents,
      t.occurred_on::text as occurred_on,
      t.note,
      c.name as category_name,
      p.name as parent_category_name,
      a.name as account_name,
      ta.name as to_account_name,
      t.recurring_rule_id,
      t.created_at::text as created_at
    from scoped t
    left join refund_totals rf on rf.transaction_id = t.id
    left join members m on m.id = t.member_id
    left join categories c on c.id = t.category_id
    left join categories p on p.id = c.parent_id
    left join accounts a on a.id = t.account_id
    left join accounts ta on ta.id = t.to_account_id
    order by t.occurred_on desc, t.created_at desc
  `) as unknown as RawRow[]
}

async function loadRefundRows(range: ExportRange): Promise<RawRefundRow[]> {
  return (await sql()`
    select
      r.id,
      r.transaction_id,
      r.amount_cents,
      r.occurred_on::text as occurred_on,
      r.account_id,
      a.name as account_name,
      r.note,
      r.created_at::text as created_at
    from transaction_refunds r
    inner join transactions t on t.id = r.transaction_id
    left join accounts a on a.id = r.account_id
    where (${range.from}::date is null or t.occurred_on >= ${range.from}::date)
      and (${range.to}::date is null or t.occurred_on <= ${range.to}::date)
      and (${range.owner}::text = 'all' or t.member_id is not distinct from ${['shared', 'all'].includes(range.owner) ? null : range.owner}::uuid)
    order by r.occurred_on asc, r.created_at asc
  `) as unknown as RawRefundRow[]
}

const KIND_CSV: Record<string, string> = { expense: '支出', income: '收入', transfer: '转账' }

/** 单元格里的换行会破坏 CSV 的行结构，一律折成空格 */
function cell(value: string | null | undefined): string {
  const text = (value ?? '').replace(/[\r\n]+/g, ' ').trim()
  if (text === '') return ''

  // 公式注入防护。只对文本字段做 —— 见文件头的说明。
  const guarded = /^[=+\-@\t]/.test(text) ? `'${text}` : text

  // 含分隔符、引号或引号开头的字段要用双引号包起来，内部引号翻倍
  return /[",]/.test(guarded) || guarded.startsWith("'") ? `"${guarded.replaceAll('"', '""')}"` : guarded
}

/** CSV 支出金额为负，收入与转账金额为正；汇总收支须排除转账。 */
function signedYuan(kind: string, amountCents: number): string {
  const yuan = (amountCents / 100).toFixed(2)
  if (kind === 'income') return yuan
  if (kind === 'transfer') return yuan
  return `-${yuan}`
}

function sendCsv(
  res: Parameters<typeof json>[0],
  rows: RawRow[],
  stamp: string,
): void {
  const header = ['日期', '类型', '归属', '金额(元)', '原金额(元)', '已退金额(元)', '一级分类', '二级分类', '账户', '转入账户', '备注', '来源规则', '记录时间']

  const lines = rows.map((row) => {
    const amountCents = toCents(row.amount_cents)
    const refundedCents = row.kind === 'expense' ? Math.min(amountCents, toCents(row.refunded_cents)) : 0
    const netCents = row.kind === 'expense' ? Math.max(0, amountCents - refundedCents) : amountCents
    const netYuan = row.kind === 'expense' && netCents === 0 ? '0.00' : signedYuan(row.kind, netCents)
    return [
      row.occurred_on,
      KIND_CSV[row.kind] ?? row.kind,
      cell(row.member_name ?? '共同'),
      // 金额不加引号：加了 Excel 会把整列当字符串，求和变成 0；支出按净额输出确保求和准确
      netYuan,
      refundedCents > 0 ? signedYuan(row.kind, amountCents) : '',
      refundedCents > 0 ? (refundedCents / 100).toFixed(2) : '',
      cell(row.parent_category_name ?? row.category_name),
      cell(row.parent_category_name ? row.category_name : null),
      cell(row.account_name),
      cell(row.to_account_name),
      cell(row.note),
      cell(row.recurring_rule_id ? '周期记账' : '手工'),
      cell(row.created_at.replace('T', ' ').slice(0, 19)),
    ].join(',')
  })

  const body = `\uFEFF${[header.join(','), ...lines].join('\r\n')}\r\n`
  sendFile(res, body, 'text/csv; charset=utf-8', `shibei-ledger-${stamp.slice(0, 10)}.csv`)
}

function sendFile(
  res: Parameters<typeof json>[0],
  body: string,
  contentType: string,
  filename: string,
): void {
  if (res.headersSent || res.writableEnded) return

  res.statusCode = 200
  res.setHeader('content-type', contentType)
  // 使用 ASCII 文件名，兼容浏览器下载。
  res.setHeader('content-disposition', `attachment; filename="${filename}"`)
  res.setHeader('cache-control', 'no-store, max-age=0')
  res.setHeader('content-length', Buffer.byteLength(body, 'utf8'))
  res.end(body)
}
