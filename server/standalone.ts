/** 独立 Node.js 生产服务：托管 dist 静态资源（内存缓存 + ETag + Br/Gzip 压缩）并将 /api 交给共享路由。 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib'
import apiHandler from './router.ts'
import type { ApiRequest, ApiResponse } from './_lib/http.ts'

/** 与 Vercel 平台一致的请求体大小保护上限。 */
const MAX_BODY_BYTES = 4 * 1024 * 1024
const COMPRESS_MIN_BYTES = 1024
const MAX_CACHED_FILE_BYTES = 4 * 1024 * 1024
const MAX_STATIC_CACHE_BYTES = 32 * 1024 * 1024
const MAX_STATIC_CACHE_ENTRIES = 128

const COMPRESSIBLE_EXTENSIONS = new Set([
  '.css',
  '.html',
  '.js',
  '.json',
  '.mjs',
  '.svg',
  '.txt',
  '.webmanifest',
])

const MIME_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

const ASSET_EXTENSIONS = new Set([
  '.css',
  '.ico',
  '.js',
  '.json',
  '.map',
  '.mjs',
  '.png',
  '.svg',
  '.txt',
  '.webmanifest',
  '.webp',
  '.woff',
  '.woff2',
])

const LONG_CACHE_EXTENSIONS = new Set(['.woff', '.woff2', '.png', '.svg', '.webmanifest', '.ico', '.webp'])

const CSP_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'"

const GAME_STATIC_CSP_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; object-src 'none'"

class BodyTooLargeError extends Error {
  constructor() {
    super('请求体过大')
    this.name = 'BodyTooLargeError'
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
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

function readRawBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let failed = false

    req.on('data', (chunk: Buffer | Uint8Array | string) => {
      if (failed) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buf.length
      if (size > MAX_BODY_BYTES) {
        failed = true
        reject(new BodyTooLargeError())
        req.resume()
        return
      }
      chunks.push(buf)
    })
    req.on('end', () => {
      if (!failed) resolve(Buffer.concat(chunks))
    })
    req.on('error', (err) => {
      if (!failed) reject(err)
    })
  })
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined
  const raw = await readRawBody(req)
  if (raw.length === 0) return undefined

  const text = raw.toString('utf8')
  const type = String(req.headers['content-type'] ?? '')
  if (type.includes('application/json')) {
    try {
      return JSON.parse(text) as unknown
    } catch {
      return undefined
    }
  }
  if (type.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text))
  }
  return text
}

function setSecurityHeaders(res: ServerResponse, pathname: string): void {
  const isGameStatic = pathname.startsWith('/games-static/')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('referrer-policy', 'same-origin')
  res.setHeader('x-frame-options', isGameStatic ? 'SAMEORIGIN' : 'DENY')
  res.setHeader('content-security-policy', isGameStatic ? GAME_STATIC_CSP_POLICY : CSP_POLICY)
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains')
  }
}

function cacheControlFor(pathname: string, ext: string): string {
  if (pathname.startsWith('/assets/')) return 'public, max-age=31536000, immutable'
  const base = path.posix.basename(pathname)
  if (base === 'sw.js' || base === 'registerSW.js' || base.startsWith('workbox-') || ext === '.html') {
    return 'no-cache'
  }
  if (pathname.startsWith('/games-static/')) {
    if (pathname.includes('/lib/') && ext === '.js') {
      return 'public, max-age=31536000, immutable'
    }
    if (ext === '.js' || ext === '.css') {
      return 'public, max-age=86400, stale-while-revalidate=604800'
    }
  }
  if (LONG_CACHE_EXTENSIONS.has(ext)) return 'public, max-age=604800'
  return 'no-cache'
}

function sendJsonError(res: ServerResponse, status: number, error: string, code: string): void {
  if (res.headersSent || res.writableEnded) return
  const payload = JSON.stringify({ error, code })
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store, max-age=0')
  res.setHeader('content-length', Buffer.byteLength(payload))
  res.end(payload)
}

interface CachedStaticAsset {
  raw: Buffer
  gzip: Buffer | null
  br: Buffer | null
  etag: string
  contentType: string
  cacheControl: string
  compressible: boolean
  totalBytes: number
}

function acceptsEncoding(header: string | string[] | undefined, encoding: 'br' | 'gzip'): boolean {
  if (!header) return false
  const value = Array.isArray(header) ? header.join(',') : header
  return value.toLowerCase().includes(encoding)
}

function sendCachedAsset(
  req: IncomingMessage,
  res: ServerResponse,
  asset: CachedStaticAsset,
  headOnly: boolean,
): void {
  res.setHeader('etag', asset.etag)
  res.setHeader('cache-control', asset.cacheControl)
  if (asset.compressible) res.setHeader('vary', 'Accept-Encoding')

  const ifNoneMatch = req.headers['if-none-match']
  if (typeof ifNoneMatch === 'string' && ifNoneMatch.trim() === asset.etag) {
    res.statusCode = 304
    res.end()
    return
  }

  let body = asset.raw
  const ae = req.headers['accept-encoding']
  if (asset.br && acceptsEncoding(ae, 'br')) {
    body = asset.br
    res.setHeader('content-encoding', 'br')
  } else if (asset.gzip && acceptsEncoding(ae, 'gzip')) {
    body = asset.gzip
    res.setHeader('content-encoding', 'gzip')
  }

  res.statusCode = 200
  res.setHeader('content-type', asset.contentType)
  res.setHeader('content-length', body.length)
  if (headOnly) res.end()
  else res.end(body)
}

function buildStaticAsset(filePath: string, pathname: string, mtimeMs: number): CachedStaticAsset {
  const ext = path.extname(filePath).toLowerCase()
  const raw = readFileSync(filePath)
  const compressible = COMPRESSIBLE_EXTENSIONS.has(ext) && raw.length >= COMPRESS_MIN_BYTES
  let gzip: Buffer | null = null
  let br: Buffer | null = null
  if (compressible) {
    const gz = gzipSync(raw, { level: 6 })
    if (gz.length < raw.length) gzip = gz
    const brotli = brotliCompressSync(raw, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 },
    })
    if (brotli.length < raw.length) br = brotli
  }
  return {
    raw,
    gzip,
    br,
    etag: `W/"${raw.length.toString(16)}-${Math.trunc(mtimeMs).toString(16)}"`,
    contentType: MIME_TYPES[ext] ?? 'application/octet-stream',
    cacheControl: cacheControlFor(pathname, ext),
    compressible,
    totalBytes: raw.length + (gzip?.length ?? 0) + (br?.length ?? 0),
  }
}

function resolveStaticPath(distRoot: string, pathname: string): { filePath: string; mtimeMs: number; size: number } | null {
  const relative = pathname.replace(/^\/+/, '')
  if (relative === '_headers' || relative === '_redirects') return null
  const candidate = path.resolve(distRoot, relative)
  if (candidate !== distRoot && !candidate.startsWith(distRoot + path.sep)) return null
  try {
    const stat = statSync(candidate)
    return stat.isFile() ? { filePath: candidate, mtimeMs: stat.mtimeMs, size: stat.size } : null
  } catch {
    return null
  }
}

export interface StandaloneOptions {
  distDir?: string
  api?: (req: ApiRequest, res: ApiResponse) => Promise<void>
}

export function createStandaloneHandler(options: StandaloneOptions = {}) {
  const distRoot = path.resolve(options.distDir ?? path.resolve(process.cwd(), 'dist'))
  const handleApi = options.api ?? apiHandler
  const staticCache = new Map<string, CachedStaticAsset>()
  const missingCache = new Set<string>()
  let cachedBytes = 0

  function loadStaticAsset(normalized: string): CachedStaticAsset | null {
    const hit = staticCache.get(normalized)
    if (hit) return hit
    if (missingCache.has(normalized)) return null

    const resolved = resolveStaticPath(distRoot, normalized)
    if (!resolved) {
      if (missingCache.size < 256) missingCache.add(normalized)
      return null
    }

    const asset = buildStaticAsset(resolved.filePath, normalized, resolved.mtimeMs)
    if (resolved.size <= MAX_CACHED_FILE_BYTES) {
      while (
        staticCache.size > 0 &&
        (staticCache.size >= MAX_STATIC_CACHE_ENTRIES || cachedBytes + asset.totalBytes > MAX_STATIC_CACHE_BYTES)
      ) {
        const oldestKey = staticCache.keys().next().value
        if (oldestKey === undefined) break
        const oldest = staticCache.get(oldestKey)
        staticCache.delete(oldestKey)
        if (oldest) cachedBytes -= oldest.totalBytes
      }
      if (cachedBytes + asset.totalBytes <= MAX_STATIC_CACHE_BYTES) {
        staticCache.set(normalized, asset)
        cachedBytes += asset.totalBytes
      }
    }
    return asset
  }

  return async function standaloneHandler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const rawUrl = req.url ?? '/'
    const qIdx = rawUrl.indexOf('?')
    const rawPathname = qIdx < 0 ? rawUrl : rawUrl.slice(0, qIdx)
    setSecurityHeaders(res, rawPathname)

    if (rawPathname === '/api' || rawPathname.startsWith('/api/')) {
      try {
        const augmented = req as ApiRequest
        augmented.cookies = parseCookies(req.headers.cookie)
        if (augmented.body === undefined) {
          augmented.body = await readBody(req)
        }
        await handleApi(augmented, res)
      } catch (err) {
        if (err instanceof BodyTooLargeError) {
          sendJsonError(res, 413, '请求体过大', 'payload_too_large')
          return
        }
        console.error('[standalone] API 执行失败:', err)
        sendJsonError(res, 500, '服务端异常，请稍后重试', 'internal_error')
      }
      return
    }

    const method = (req.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      res.statusCode = 405
      res.setHeader('allow', 'GET, HEAD')
      res.end()
      return
    }

    let pathname: string
    try {
      pathname = rawPathname.includes('%') ? decodeURIComponent(rawPathname) : rawPathname
    } catch {
      res.statusCode = 400
      res.end('Bad Request')
      return
    }

    if (pathname.includes('\0')) {
      res.statusCode = 400
      res.end('Bad Request')
      return
    }

    const headOnly = method === 'HEAD'
    const normalized = pathname === '/' ? '/index.html' : pathname
    const asset = loadStaticAsset(normalized)
    if (asset) {
      sendCachedAsset(req, res, asset, headOnly)
      return
    }

    // 缺失的静态资源（含小游戏静态目录）直接返回 404，不回退到 SPA HTML。
    const ext = path.extname(pathname).toLowerCase()
    if (
      pathname.startsWith('/assets/') ||
      pathname.startsWith('/games-static/') ||
      ASSET_EXTENSIONS.has(ext)
    ) {
      res.statusCode = 404
      res.setHeader('content-type', 'text/plain; charset=utf-8')
      res.end(headOnly ? undefined : 'Not Found')
      return
    }

    const indexAsset = loadStaticAsset('/index.html')
    if (!indexAsset) {
      res.statusCode = 503
      res.setHeader('content-type', 'text/plain; charset=utf-8')
      res.end(headOnly ? undefined : 'Frontend bundle not found. Run npm run build first.')
      return
    }

    sendCachedAsset(req, res, indexAsset, headOnly)
  }
}

function loadLocalEnvIfPresent(): void {
  const envPath = path.resolve(process.cwd(), '.env.local')
  if (!process.env.DATABASE_URL && existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath)
  }
}

function isMainModule(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  return path.resolve(entry) === fileURLToPath(import.meta.url)
}

if (isMainModule()) {
  loadLocalEnvIfPresent()

  const port = Number.parseInt(process.env.PORT ?? '3000', 10)
  const host = process.env.HOST ?? '0.0.0.0'
  const handler = createStandaloneHandler()
  const server = createServer((req, res) => {
    void handler(req, res)
  })

  server.listen(port, host, () => {
    console.info(`[shibei-ledger] listening on http://${host}:${port}`)
  })

  const shutdown = (signal: string) => {
    console.info(`[shibei-ledger] received ${signal}, shutting down`)
    server.close(() => process.exit(0))
  }

  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}
