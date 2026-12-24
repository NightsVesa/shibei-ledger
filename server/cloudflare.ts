/** Cloudflare Workers 生产入口：托管 /api 路由与原生 Cron，静态资源由 Workers Static Assets 提供。 */
import type { IncomingHttpHeaders } from 'node:http'
import { cronJobs, runCronJobs } from './_lib/cron-jobs.ts'
import { resetDbClients } from './_lib/db.ts'
import type { ApiRequest, ApiResponse } from './_lib/http.ts'
import apiHandler from './router.ts'

const MAX_BODY_BYTES = 4 * 1024 * 1024
const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

const CSP_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'"

export interface CloudflareAssetsBinding {
  fetch(request: Request): Promise<Response>
}

export interface CloudflareEnv {
  ASSETS?: CloudflareAssetsBinding
  DATABASE_URL?: string
  DATABASE_URL_UNPOOLED?: string
  APP_ACCESS_KEY?: string
  SESSION_SECRET?: string
  CRON_SECRET?: string
  SESSION_TTL_DAYS?: string
  APP_TIME_ZONE?: string
  NODE_ENV?: string
  TRUST_FORWARDED_FOR?: string
  [key: string]: unknown
}

export interface CloudflareScheduledController {
  cron: string
  scheduledTime: number
}

export interface CloudflareExecutionContext {
  waitUntil(promise: Promise<unknown>): void
  passThroughOnException(): void
}

export interface CloudflareWorkerOptions {
  api?: (req: ApiRequest, res: ApiResponse) => Promise<void>
  runCron?: typeof runCronJobs
}

function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {}
  if (!header) return cookies
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    const key = part.slice(0, eq).trim()
    if (!key) continue
    const raw = part.slice(eq + 1).trim()
    try {
      cookies[key] = decodeURIComponent(raw)
    } catch {
      cookies[key] = raw
    }
  }
  return cookies
}

/** 将 Cloudflare Worker 绑定变量同步到 process.env，供共享服务端模块读取。 */
export function syncWorkerEnv(env: CloudflareEnv): void {
  const prevDbUrl = process.env.DATABASE_URL

  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string' && process.env[key] !== value) {
      process.env[key] = value
    }
  }

  if (!process.env.NODE_ENV) process.env.NODE_ENV = 'production'
  if (!process.env.TRUST_FORWARDED_FOR) process.env.TRUST_FORWARDED_FOR = 'true'

  if (prevDbUrl !== process.env.DATABASE_URL) {
    resetDbClients()
  }
}

function buildSecurityHeaders(headers: Headers): void {
  headers.set('x-content-type-options', 'nosniff')
  headers.set('referrer-policy', 'same-origin')
  headers.set('x-frame-options', 'DENY')
  headers.set('content-security-policy', CSP_POLICY)
  if (process.env.NODE_ENV === 'production') {
    headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains')
  }
}

function jsonErrorResponse(status: number, error: string, code: string): Response {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store, max-age=0',
  })
  buildSecurityHeaders(headers)
  return new Response(JSON.stringify({ error, code }), { status, headers })
}

async function readWorkerBody(
  request: Request,
): Promise<{ ok: true; body: unknown } | { ok: false; status: number }> {
  const method = request.method.toUpperCase()
  if (method === 'GET' || method === 'HEAD') return { ok: true, body: undefined }

  const declaredLength = Number.parseInt(request.headers.get('content-length') ?? '', 10)
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return { ok: false, status: 413 }
  }

  const raw = await request.arrayBuffer()
  if (raw.byteLength > MAX_BODY_BYTES) {
    return { ok: false, status: 413 }
  }
  if (raw.byteLength === 0) return { ok: true, body: undefined }

  const text = textDecoder.decode(raw)
  const contentType = request.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    try {
      return { ok: true, body: JSON.parse(text) as unknown }
    } catch {
      return { ok: true, body: undefined }
    }
  }
  if (contentType.includes('application/x-www-form-urlencoded')) {
    return { ok: true, body: Object.fromEntries(new URLSearchParams(text)) }
  }
  return { ok: true, body: text }
}

function buildNodeHeaders(request: Request, url: URL): IncomingHttpHeaders {
  const headers: IncomingHttpHeaders = {}
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value
  })
  if (!headers.host) headers.host = url.host

  // 优先使用 Cloudflare 提供的真实客户端 IP，防止客户端伪造 x-forwarded-for 绕过限流。
  const cfIp = request.headers.get('cf-connecting-ip')?.trim()
  if (cfIp) {
    headers['x-forwarded-for'] = cfIp
  }

  return headers
}

function createResponseCollector(): {
  res: ApiResponse
  toResponse: () => Response
} {
  const responseHeaders = new Headers()
  const chunks: Uint8Array[] = []

  const appendChunk = (chunk: unknown) => {
    if (chunk === undefined || chunk === null) return
    if (chunk instanceof Uint8Array) {
      chunks.push(chunk)
    } else if (typeof chunk === 'string') {
      chunks.push(textEncoder.encode(chunk))
    } else {
      chunks.push(textEncoder.encode(String(chunk)))
    }
  }

  const setHeader = (name: string, value: number | string | readonly string[]) => {
    const key = name.toLowerCase()
    if (key === 'set-cookie') {
      if (Array.isArray(value)) {
        for (const item of value) responseHeaders.append(key, String(item))
      } else {
        responseHeaders.append(key, String(value))
      }
      return
    }
    responseHeaders.set(key, Array.isArray(value) ? value.join(', ') : String(value))
  }

  const resObj = {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    setHeader(name: string, value: number | string | readonly string[]) {
      setHeader(name, value)
      return resObj
    },
    getHeader(name: string) {
      return responseHeaders.get(name.toLowerCase()) ?? undefined
    },
    removeHeader(name: string) {
      responseHeaders.delete(name.toLowerCase())
    },
    writeHead(status: number, headers?: Record<string, number | string | readonly string[]>) {
      resObj.statusCode = status
      if (headers) {
        for (const [k, v] of Object.entries(headers)) setHeader(k, v)
      }
      return resObj
    },
    write(chunk: unknown) {
      appendChunk(chunk)
      resObj.headersSent = true
      return true
    },
    end(chunk?: unknown) {
      appendChunk(chunk)
      resObj.headersSent = true
      resObj.writableEnded = true
      return resObj
    },
  }

  return {
    res: resObj as unknown as ApiResponse,
    toResponse: () => {
      buildSecurityHeaders(responseHeaders)
      if (!responseHeaders.has('cache-control')) {
        responseHeaders.set('cache-control', 'no-store, max-age=0')
      }

      const status = resObj.statusCode
      if (status === 204 || status === 304) {
        return new Response(null, { status, headers: responseHeaders })
      }

      if (chunks.length === 0) {
        return new Response(null, { status, headers: responseHeaders })
      }
      if (chunks.length === 1) {
        return new Response(chunks[0] as unknown as ConstructorParameters<typeof Response>[0], {
          status,
          headers: responseHeaders,
        })
      }

      const total = chunks.reduce((sum, part) => sum + part.byteLength, 0)
      const merged = new Uint8Array(total)
      let offset = 0
      for (const part of chunks) {
        merged.set(part, offset)
        offset += part.byteLength
      }
      return new Response(merged, { status, headers: responseHeaders })
    },
  }
}

export function createCloudflareWorker(options: CloudflareWorkerOptions = {}) {
  const handleApi = options.api ?? apiHandler
  const executeCron = options.runCron ?? runCronJobs

  return {
    async fetch(
      request: Request,
      env: CloudflareEnv,
      _ctx?: CloudflareExecutionContext,
    ): Promise<Response> {
      syncWorkerEnv(env)

      const url = new URL(request.url)
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        const parsedBody = await readWorkerBody(request)
        if (!parsedBody.ok) {
          return jsonErrorResponse(413, '请求体过大', 'payload_too_large')
        }

        const headers = buildNodeHeaders(request, url)
        const remoteAddress = request.headers.get('cf-connecting-ip')?.trim() ?? 'unknown'
        const req = {
          method: request.method.toUpperCase(),
          url: `${url.pathname}${url.search}`,
          headers,
          cookies: parseCookies(typeof headers.cookie === 'string' ? headers.cookie : undefined),
          body: parsedBody.body,
          socket: { remoteAddress },
        } as unknown as ApiRequest

        const collector = createResponseCollector()
        try {
          await handleApi(req, collector.res)
          return collector.toResponse()
        } catch (err) {
          console.error('[cloudflare] API 执行失败:', err)
          return jsonErrorResponse(500, '服务端异常，请稍后重试', 'internal_error')
        }
      }

      if (env.ASSETS) {
        return env.ASSETS.fetch(request)
      }

      return new Response('Not Found', { status: 404 })
    },

    async scheduled(
      _controller: CloudflareScheduledController,
      env: CloudflareEnv,
      _ctx?: CloudflareExecutionContext,
    ): Promise<void> {
      syncWorkerEnv(env)

      const startedAt = Date.now()
      const jobs = await executeCron(cronJobs())
      const failed = jobs.filter((job) => !job.ok)

      console.info('[cron:cloudflare]', {
        durationMs: Date.now() - startedAt,
        failed: failed.length,
        jobs: jobs.map((job) => ({ name: job.name, ok: job.ok, durationMs: job.durationMs })),
      })

      if (failed.length > 0) {
        throw new Error(`定时任务失败：${failed.map((job) => job.name).join(', ')}`)
      }
    },
  }
}

export default createCloudflareWorker()
