// @vitest-environment node
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { createCloudflareWorker, type CloudflareEnv } from '../../server/cloudflare.ts'
import type { ApiRequest, ApiResponse } from '../../server/_lib/http.ts'

const { sqlTag } = vi.hoisted(() => ({ sqlTag: vi.fn() }))
vi.mock('../../server/_lib/db.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../server/_lib/db.ts')>(),
  sql: () => sqlTag,
  db: () => { throw new Error('Cloudflare 适配测试不得访问真实数据库') },
}))

const TEST_ENV: CloudflareEnv = {
  APP_ACCESS_KEY: 'cf-worker-access-key-0001',
  SESSION_SECRET: 'c'.repeat(48),
  CRON_SECRET: 'cf-worker-cron-secret-0001',
  NODE_ENV: 'production',
  TRUST_FORWARDED_FOR: 'true',
}

afterEach(() => {
  vi.unstubAllEnvs()
  sqlTag.mockReset()
})

describe('Cloudflare Workers 适配入口', () => {
  test('通过真实共享路由完成登录签发 Secure Cookie 并校验会话', async () => {
    const worker = createCloudflareWorker()

    const loginRes = await worker.fetch(
      new Request('https://jinmeijia.xyz/api/auth/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://jinmeijia.xyz',
          'cf-connecting-ip': '203.0.113.10',
        },
        body: JSON.stringify({ key: TEST_ENV.APP_ACCESS_KEY }),
      }),
      TEST_ENV,
    )

    expect(loginRes.status).toBe(200)
    expect(loginRes.headers.get('cache-control')).toContain('no-store')
    expect(loginRes.headers.get('x-frame-options')).toBe('DENY')
    expect(loginRes.headers.get('strict-transport-security')).toContain('max-age=31536000')
    const setCookie = loginRes.headers.get('set-cookie')
    expect(setCookie).toContain('sb_session=')
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('Secure')

    const cookiePair = setCookie!.split(';')[0]!
    const sessionRes = await worker.fetch(
      new Request('https://jinmeijia.xyz/api/auth/session', {
        headers: { cookie: cookiePair },
      }),
      TEST_ENV,
    )

    expect(sessionRes.status).toBe(200)
    expect(await sessionRes.json()).toEqual({ authenticated: true })
  })

  test('优先信任 CF-Connecting-IP 覆盖伪造的 x-forwarded-for', async () => {
    let seenHeaders: Record<string, unknown> = {}
    const worker = createCloudflareWorker({
      api: async (req: ApiRequest, res: ApiResponse) => {
        seenHeaders = req.headers as Record<string, unknown>
        res.statusCode = 200
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true }))
      },
    })

    const res = await worker.fetch(
      new Request('https://jinmeijia.xyz/api/health', {
        headers: {
          'x-forwarded-for': '198.51.100.99',
          'cf-connecting-ip': '203.0.113.77',
        },
      }),
      TEST_ENV,
    )

    expect(res.status).toBe(200)
    expect(seenHeaders['x-forwarded-for']).toBe('203.0.113.77')
  })

  test('超大请求体直接拦截并返回 413', async () => {
    const worker = createCloudflareWorker()
    const res = await worker.fetch(
      new Request('https://jinmeijia.xyz/api/transactions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': String(5 * 1024 * 1024),
        },
        body: '{}',
      }),
      TEST_ENV,
    )

    expect(res.status).toBe(413)
    expect((await res.json() as { code: string }).code).toBe('payload_too_large')
  })

  test('非 /api 请求回退到 ASSETS 静态资源绑定', async () => {
    const assetsFetch = vi.fn().mockResolvedValue(new Response('<html>ok</html>', { status: 200 }))
    const worker = createCloudflareWorker()

    const res = await worker.fetch(
      new Request('https://jinmeijia.xyz/ledger'),
      { ...TEST_ENV, ASSETS: { fetch: assetsFetch } },
    )

    expect(assetsFetch).toHaveBeenCalledTimes(1)
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('<html>ok</html>')
  })

  test('scheduled 定时任务同步环境变量并处理成功与失败状态', async () => {
    const okWorker = createCloudflareWorker({
      runCron: vi.fn().mockResolvedValue([
        { name: 'recurring-catch-up', ok: true, durationMs: 12, result: { created: 1 } },
      ]),
    })

    await expect(
      okWorker.scheduled({ cron: '0 17 * * *', scheduledTime: Date.now() }, TEST_ENV),
    ).resolves.toBeUndefined()

    const failWorker = createCloudflareWorker({
      runCron: vi.fn().mockResolvedValue([
        { name: 'recurring-catch-up', ok: false, durationMs: 5, error: 'db down' },
      ]),
    })

    await expect(
      failWorker.scheduled({ cron: '0 17 * * *', scheduledTime: Date.now() }, TEST_ENV),
    ).rejects.toThrow('recurring-catch-up')
  })

  test('wrangler.jsonc 与 public/_headers 包含正确的 Workers 静态资源与定时任务配置', () => {
    const wrangler = JSON.parse(readFileSync(path.join(process.cwd(), 'wrangler.jsonc'), 'utf8'))
    expect(wrangler.main).toBe('./server/cloudflare.ts')
    expect(wrangler.compatibility_flags).toContain('nodejs_compat')
    expect(wrangler.assets.directory).toBe('./dist')
    expect(wrangler.assets.not_found_handling).toBe('single-page-application')
    expect(wrangler.assets.run_worker_first).toContain('/api/*')
    expect(wrangler.triggers.crons).toEqual(['0 17 * * *'])

    const headers = readFileSync(path.join(process.cwd(), 'public/_headers'), 'utf8')
    expect(headers).toContain('/sw.js')
    expect(headers).toContain('Cache-Control: no-cache')
    expect(headers).toContain('X-Frame-Options: DENY')
    expect(headers).toContain("img-src 'self' data: blob: https:")
    expect(headers).toContain('/games-static/*')
    expect(headers).toContain('X-Frame-Options: SAMEORIGIN')
    expect(headers).toContain("frame-ancestors 'self'")
  })
})
