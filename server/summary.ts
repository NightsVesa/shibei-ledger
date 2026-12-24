/** 月度收支、结余、日均与最近账目，收支合计由服务端查询计算。 */
import type { SummaryResponse } from '../shared/contracts.ts'
import { buildStats, loadGroups } from './_lib/stats.ts'
import { monthRange, todayInAppZone } from './_lib/period.ts'
import { loadMembers, loadTransactions } from './_lib/queries.ts'
import { json, parseQuery, route } from './_lib/route.ts'
import { summaryQuerySchema } from './_lib/validators.ts'

export default route({
  GET: async (req, res) => {
    const query = parseQuery(req, summaryQuerySchema)

    const today = todayInAppZone()
    const month = query.month ?? today.slice(0, 7)
    const { from, to } = monthRange(month)

    const owner = query.owner ?? 'all'
    const [groups, members, page] = await Promise.all([
      loadGroups(from, to, owner),
      owner === 'all' ? loadMembers() : undefined,
      query.recent ? loadTransactions({ from, to, owner, limit: query.recent }, false) : undefined,
    ])
    const { totals, averageDailyExpenseCents, ownerBreakdown } = buildStats(groups, month, 2, today, {
      includeOwnerBreakdown: owner === 'all', members,
    })
    const payload: SummaryResponse = {
      month, from, to, totals, averageDailyExpenseCents, ownerBreakdown, recent: page?.items ?? [],
    }
    json(res, 200, payload)
  },
})
