import { addMonths, monthRange, todayInAppZone } from './_lib/period.ts'
import { json, parseQuery, route } from './_lib/route.ts'
import { buildStats, loadGroups } from './_lib/stats.ts'
import { statsQuerySchema } from './_lib/validators.ts'

export default route({
  GET: async (req, res) => {
    const query = parseQuery(req, statsQuerySchema)
    const today = todayInAppZone()
    const month = query.month ?? today.slice(0, 7)
    const trendStart = addMonths(month, -(query.months - 1))
    const groups = await loadGroups(monthRange(trendStart).from, monthRange(month).to, query.owner)
    json(res, 200, buildStats(groups, month, query.months, today, {
      includeOwnerBreakdown: !query.owner || query.owner === 'all',
    }))
  },
})
