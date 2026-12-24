/** 所有公开 API 由同一入口分发，静态路径优先，路径参数不读取查询字符串。 */
import accounts from './accounts/index.ts'
import account from './accounts/[id].ts'
import aiChannels from './ai-channels/index.ts'
import aiChannel from './ai-channels/[id].ts'
import testAiChannel from './ai-channels/test.ts'
import login from './auth/login.ts'
import logout from './auth/logout.ts'
import session from './auth/session.ts'
import budgets from './budgets/index.ts'
import budget from './budgets/[id].ts'
import categories from './categories/index.ts'
import category from './categories/[id].ts'
import cronRun from './cron/run.ts'
import exportData from './export.ts'
import gameDuels from './game-duels/index.ts'
import gameDuel from './game-duels/[id].ts'
import health from './health.ts'
import members from './members/index.ts'
import member from './members/[id].ts'
import memberBackground from './members/background.ts'
import offline from './offline.ts'
import recurring from './recurring/index.ts'
import recurringRule from './recurring/[id].ts'
import runRecurring from './recurring/run.ts'
import stats from './stats.ts'
import subscription from './subscriptions/[id].ts'
import subscriptions from './subscriptions/index.ts'
import summary from './summary.ts'
import themeCatalog from './themes/catalog.ts'
import transactions from './transactions/index.ts'
import ocrTransaction from './transactions/ocr.ts'
import transaction from './transactions/[id].ts'
import transactionRefunds from './transactions/refunds.ts'
import transactionRefund from './transactions/refund.ts'
import { json, type ApiRequest, type ApiResponse, type Handler } from './_lib/http.ts'

const exactRoutes = new Map<string, Handler>([
  ['accounts', accounts],
  ['ai-channels', aiChannels],
  ['ai-channels/test', testAiChannel],
  ['auth/login', login],
  ['auth/logout', logout],
  ['auth/session', session],
  ['budgets', budgets],
  ['categories', categories],
  ['cron', cronRun],
  ['export', exportData],
  ['game-duels', gameDuels],
  ['health', health],
  ['members', members],
  ['offline', offline],
  ['recurring', recurring],
  ['recurring/run', runRecurring],
  ['stats', stats],
  ['subscriptions', subscriptions],
  ['summary', summary],
  ['themes/catalog', themeCatalog],
  ['transactions', transactions],
  ['transactions/ocr', ocrTransaction],
])

const resourceRoutes = new Map<string, Handler>([
  ['members', member],
  ['accounts', account],
  ['ai-channels', aiChannel],
  ['budgets', budget],
  ['categories', category],
  ['game-duels', gameDuel],
  ['recurring', recurringRule],
  ['subscriptions', subscription],
  ['transactions', transaction],
])

export interface ApiRoute {
  handler: Handler
  params: Record<string, string>
}

export function resolveApiRoute(url: string): ApiRoute | null {
  const qIdx = url.indexOf('?')
  const pathname = qIdx < 0 ? url : url.slice(0, qIdx)
  if (pathname !== '/api' && !pathname.startsWith('/api/')) return null

  const rest = pathname.slice(4)
  const rawParts = rest.split('/')
  const segments: string[] = []
  try {
    for (let i = 0; i < rawParts.length; i += 1) {
      const raw = rawParts[i]!
      if (!raw) continue
      const part = raw.includes('%') ? decodeURIComponent(raw) : raw
      if (part.startsWith('_') || part === '.' || part === '..' || part.includes('/') || part.includes('\\')) {
        return null
      }
      segments.push(part)
    }
  } catch {
    return null
  }

  const exact = exactRoutes.get(segments.join('/'))
  if (exact) return { handler: exact, params: {} }

  if (segments.length === 3 && segments[0] === 'members' && segments[2] === 'background') {
    return { handler: memberBackground, params: { id: segments[1]! } }
  }

  if (segments.length === 3 && segments[0] === 'transactions' && segments[2] === 'refunds') {
    return { handler: transactionRefunds, params: { id: segments[1]! } }
  }

  if (segments.length === 4 && segments[0] === 'transactions' && segments[2] === 'refunds') {
    return { handler: transactionRefund, params: { id: segments[1]!, refundId: segments[3]! } }
  }

  if (segments.length !== 2) return null
  const resource = resourceRoutes.get(segments[0]!)
  if (!resource) return null
  return { handler: resource, params: { id: segments[1]! } }
}

/** 重复查询参数保留为数组，使请求校验与平台 helpers 的行为一致。 */
export function parseApiQuery(url: string): Record<string, string | string[]> {
  const search = url.indexOf('?')
  const query: Record<string, string | string[]> = Object.create(null)
  if (search < 0 || search === url.length - 1) return query
  const params = new URLSearchParams(url.slice(search + 1))
  for (const [key, value] of params) {
    const existing = query[key]
    if (existing === undefined) {
      query[key] = value
    } else if (Array.isArray(existing)) {
      existing.push(value)
    } else {
      query[key] = [existing, value]
    }
  }
  return query
}

export default async function apiHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const url = req.url ?? '/api'
  const route = resolveApiRoute(url)
  if (!route) {
    json(res, 404, { error: '接口不存在', code: 'not_found' })
    return
  }

  req.params = route.params
  req.query = parseApiQuery(url)
  await route.handler(req, res)
}
