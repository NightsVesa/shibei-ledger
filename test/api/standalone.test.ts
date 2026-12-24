// @vitest-environment node
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { createStandaloneHandler, parseCookies } from '../../server/standalone.ts'
import type { ApiRequest, ApiResponse } from '../../server/_lib/http.ts'

let distDir = ''

beforeAll(() => {
  distDir = mkdtempSync(path.join(os.tmpdir(), 'shibei-standalone-'))
  mkdirSync(path.join(distDir, 'assets'), { recursive: true })
  mkdirSync(path.join(distDir, 'games-static', 'demo'), { recursive: true })
  writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>app</body></html>')
  writeFileSync(path.join(distDir, 'sw.js'), 'self.skipWaiting()')
  writeFileSync(path.join(distDir, 'manifest.webmanifest'), '{"name":"shibei"}')
  writeFileSync(path.join(distDir, 'assets', 'app-abc123.js'), 'console.log(1)')
  writeFileSync(path.join(distDir, 'games-static', 'demo', 'index.html'), '<!doctype html><html><body>game</body></html>')
})

afterAll(() => {
  if (distDir) rmSync(distDir, { recursive: true, force: true })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

interface InvokeOptions {
  method?: string
  url: string
  headers?: Record<string, string>
  body?: string | Buffer
  api?: (req: ApiRequest, res: ApiResponse) => Promise<void>
}

async function invoke(options: InvokeOptions) {
  const handler = createStandaloneHandler({
    distDir,
    api: options.api ?? (async (req, res) => {
      const payload = JSON.stringify({
        url: req.url,
        cookies: req.cookies,
        body: req.body,
      })
      res.statusCode = 200
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(payload)
    }),
  })

  const stream = Readable.from(options.body === undefined ? [] : [options.body]) as unknown as IncomingMessage
  stream.method = options.method ?? 'GET'
  stream.url = options.url
  stream.headers = options.headers ?? {}

  const headers: Record<string, string> = {}
  const chunks: Buffer[] = []
  const resObj = {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    setHeader(name: string, value: unknown) {
      headers[name.toLowerCase()] = String(value)
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      }
      resObj.headersSent = true
      resObj.writableEnded = true
    },
  }
  const res = resObj as unknown as ServerResponse

  await handler(stream, res)
  return {
    status: res.statusCode,
    headers,
    text: Buffer.concat(chunks).toString('utf8'),
  }
}

describe('独立 Node 生产服务', () => {
  test('托管首页、静态资源与 PWA 文件并设置正确缓存与安全响应头', async () => {
    vi.stubEnv('NODE_ENV', 'production')

    const home = await invoke({ url: '/' })
    expect(home.status).toBe(200)
    expect(home.headers['content-type']).toContain('text/html')
    expect(home.headers['cache-control']).toBe('no-cache')
    expect(home.headers['x-frame-options']).toBe('DENY')
    expect(home.headers['x-content-type-options']).toBe('nosniff')
    expect(home.headers['strict-transport-security']).toContain('max-age=31536000')
    expect(home.text).toContain('<body>app</body>')

    const asset = await invoke({ url: '/assets/app-abc123.js' })
    expect(asset.status).toBe(200)
    expect(asset.headers['content-type']).toContain('text/javascript')
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable')

    const sw = await invoke({ url: '/sw.js' })
    expect(sw.status).toBe(200)
    expect(sw.headers['cache-control']).toBe('no-cache')

    const manifest = await invoke({ url: '/manifest.webmanifest' })
    expect(manifest.status).toBe(200)
    expect(manifest.headers['content-type']).toContain('application/manifest+json')
    expect(manifest.headers['cache-control']).toBe('public, max-age=604800')
  })

  test('SPA 路由回退到 index.html，缺失静态资源返回 404', async () => {
    const spa = await invoke({ url: '/ledger?month=2026-12' })
    expect(spa.status).toBe(200)
    expect(spa.text).toContain('<body>app</body>')
    expect(spa.headers['cache-control']).toBe('no-cache')

    const missingAsset = await invoke({ url: '/assets/missing.js' })
    expect(missingAsset.status).toBe(404)

    const missingIcon = await invoke({ url: '/missing.png' })
    expect(missingIcon.status).toBe(404)

    const gameRoute = await invoke({ url: '/games/ebike-parking-jam' })
    expect(gameRoute.status).toBe(200)
    expect(gameRoute.text).toContain('<body>app</body>')
    expect(gameRoute.headers['x-frame-options']).toBe('DENY')

    const gameStatic = await invoke({ url: '/games-static/demo/index.html' })
    expect(gameStatic.status).toBe(200)
    expect(gameStatic.text).toContain('<body>game</body>')
    expect(gameStatic.headers['x-frame-options']).toBe('SAMEORIGIN')
    expect(gameStatic.headers['content-security-policy']).toContain("frame-ancestors 'self'")

    const missingGameStatic = await invoke({ url: '/games-static/demo/missing.html' })
    expect(missingGameStatic.status).toBe(404)
  })

  test('支持 HEAD 并阻止路径穿越和非 GET 静态请求', async () => {
    const head = await invoke({ method: 'HEAD', url: '/assets/app-abc123.js' })
    expect(head.status).toBe(200)
    expect(head.text).toBe('')
    expect(Number(head.headers['content-length'])).toBeGreaterThan(0)

    const traversal = await invoke({ url: '/%2e%2e/package.json' })
    expect(traversal.status).toBe(404)

    const postStatic = await invoke({ method: 'POST', url: '/ledger' })
    expect(postStatic.status).toBe(405)
    expect(postStatic.headers.allow).toBe('GET, HEAD')
  })

  test('/api 路由解析 Cookie 和 JSON 请求体并转交共享 API 处理器', async () => {
    const response = await invoke({
      method: 'POST',
      url: '/api/auth/login',
      headers: {
        'content-type': 'application/json',
        cookie: 'sb_session=token%201; theme=paper',
      },
      body: JSON.stringify({ key: 'test-key-12345678' }),
    })

    expect(response.status).toBe(200)
    expect(JSON.parse(response.text)).toEqual({
      url: '/api/auth/login',
      cookies: { sb_session: 'token 1', theme: 'paper' },
      body: { key: 'test-key-12345678' },
    })
  })

  test('超大 API 请求体返回 413', async () => {
    const response = await invoke({
      method: 'POST',
      url: '/api/transactions',
      headers: { 'content-type': 'application/json' },
      body: Buffer.alloc(4 * 1024 * 1024 + 16, 'a'),
    })
    expect(response.status).toBe(413)
    expect(JSON.parse(response.text).code).toBe('payload_too_large')
  })

  test('Cookie 解析容忍非法百分号编码', () => {
    expect(parseCookies('a=%E0%A4%A; b=ok')).toEqual({ a: '%E0%A4%A', b: 'ok' })
  })

  test('静态资源支持 ETag 304 条件缓存与 Brotli/Gzip 压缩', async () => {
    const bigFile = path.join(distDir, 'assets', 'bundle-big.js')
    writeFileSync(bigFile, 'export const ledger = ' + JSON.stringify('拾贝记账'.repeat(600)) + ';')

    const handler = createStandaloneHandler({ distDir })
    const run = async (headers: Record<string, string> = {}) => {
      const stream = Readable.from([]) as unknown as IncomingMessage
      stream.method = 'GET'
      stream.url = '/assets/bundle-big.js'
      stream.headers = headers
      const resHeaders: Record<string, string> = {}
      const chunks: Buffer[] = []
      const resObj = {
        statusCode: 200,
        headersSent: false,
        writableEnded: false,
        setHeader(name: string, value: unknown) {
          resHeaders[name.toLowerCase()] = String(value)
        },
        end(chunk?: string | Buffer) {
          if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          resObj.headersSent = true
          resObj.writableEnded = true
        },
      }
      await handler(stream, resObj as unknown as ServerResponse)
      return { status: resObj.statusCode, headers: resHeaders, body: Buffer.concat(chunks) }
    }

    const raw = await run()
    expect(raw.status).toBe(200)
    expect(raw.headers.etag).toMatch(/^W\/"/)
    expect(raw.headers.vary).toBe('Accept-Encoding')

    const notModified = await run({ 'if-none-match': raw.headers.etag! })
    expect(notModified.status).toBe(304)
    expect(notModified.body.length).toBe(0)

    const br = await run({ 'accept-encoding': 'gzip, br' })
    expect(br.status).toBe(200)
    expect(br.headers['content-encoding']).toBe('br')
    expect(br.body.length).toBeLessThan(raw.body.length / 5)

    const gz = await run({ 'accept-encoding': 'gzip' })
    expect(gz.status).toBe(200)
    expect(gz.headers['content-encoding']).toBe('gzip')
    expect(gz.body.length).toBeLessThan(raw.body.length / 5)
  })

  test('render.yaml 包含新加坡免费节点、构建与健康检查配置', () => {
    const yaml = readFileSync(path.join(process.cwd(), 'render.yaml'), 'utf8')
    expect(yaml).toContain('region: singapore')
    expect(yaml).toContain('plan: free')
    expect(yaml).toContain('healthCheckPath: /api/health')
    expect(yaml).toContain('TRUST_FORWARDED_FOR')
  })
})
