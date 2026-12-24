/** 缓存仅用于请求前展示，故障不阻断加载；退出登录时须清空。 */

/** 版本前缀。改了 payload 结构就升它，旧缓存自然失效。 */
const PREFIX = 'shibei.cache.v1.'

/** 限制单条缓存大小，避免同步存储阻塞主线程。 */
const MAX_ENTRY_BYTES = 192 * 1024

/** 最多留几条。超出时丢最旧的。 */
const MAX_ENTRIES = 8

interface Envelope<T> {
  /** 写入时间，毫秒 */
  at: number
  value: T
}

interface MemoryMirrorEntry {
  raw: string
  envelope: Envelope<unknown>
}

/** L1 内存镜像：按 raw 文本比对命中时跳过 JSON.parse，外部直接修改或清空 localStorage 自动失效。 */
const memoryMirror = new Map<string, MemoryMirrorEntry>()

/** localStorage 在隐私模式、被策略禁用、或跨源 iframe 里会抛异常 */
function storage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function listKeys(store: Storage): string[] {
  const keys: string[] = []
  try {
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i)
      if (key?.startsWith(PREFIX)) keys.push(key)
    }
  } catch {
    return []
  }
  return keys
}

function parseEntry<T>(store: Storage, fullKey: string, raw: string): Envelope<T> | null {
  const cached = memoryMirror.get(fullKey)
  if (cached && cached.raw === raw) {
    return cached.envelope as Envelope<T>
  }

  let parsed: Envelope<T>
  try {
    parsed = JSON.parse(raw) as Envelope<T>
  } catch {
    memoryMirror.delete(fullKey)
    return null
  }

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    typeof parsed.at !== 'number' ||
    !('value' in parsed)
  ) {
    memoryMirror.delete(fullKey)
    try {
      store.removeItem(fullKey)
    } catch {
      /* 忽略 */
    }
    return null
  }

  memoryMirror.set(fullKey, { raw, envelope: parsed })
  return parsed
}

/** 读取缓存，损坏数据按无缓存处理。 */
export function readCache<T>(key: string): T | null {
  const store = storage()
  if (!store) return null

  const fullKey = PREFIX + key
  let raw: string | null
  try {
    raw = store.getItem(fullKey)
  } catch {
    memoryMirror.delete(fullKey)
    return null
  }
  if (!raw) {
    memoryMirror.delete(fullKey)
    return null
  }

  const parsed = parseEntry<T>(store, fullKey, raw)
  return parsed ? parsed.value : null
}

/** 写入时间；没有缓存或坏数据时返回 null。给「多久以前」的提示用。 */
export function cachedAt(key: string): number | null {
  const store = storage()
  if (!store) return null

  const fullKey = PREFIX + key
  let raw: string | null
  try {
    raw = store.getItem(fullKey)
  } catch {
    return null
  }
  if (!raw) {
    memoryMirror.delete(fullKey)
    return null
  }

  const parsed = parseEntry<unknown>(store, fullKey, raw)
  return parsed ? parsed.at : null
}

/** 配额不足时删除旧缓存再重试，失败不阻断应用。 */
export function writeCache(key: string, value: unknown): void {
  const store = storage()
  if (!store) return

  const at = Date.now()
  let payload: string
  try {
    payload = JSON.stringify({ at, value } satisfies Envelope<unknown>)
  } catch {
    // 循环引用之类：不该发生，但发生了也不该炸
    return
  }
  if (payload.length > MAX_ENTRY_BYTES) return

  const fullKey = PREFIX + key
  const put = () => {
    store.setItem(fullKey, payload)
    memoryMirror.set(fullKey, { raw: payload, envelope: { at, value } })
  }

  try {
    put()
  } catch {
    evictOldest(store)
    try {
      put()
    } catch {
      memoryMirror.delete(fullKey)
      // 还是不行就放弃
    }
  }

  trimTo(store, MAX_ENTRIES)
}

function evictOldest(store: Storage): void {
  const entries = listKeys(store).map((full) => {
    let at = 0
    try {
      const raw = store.getItem(full)
      const cached = raw ? memoryMirror.get(full) : undefined
      if (cached && cached.raw === raw) {
        at = cached.envelope.at
      } else if (raw) {
        at = (JSON.parse(raw) as Envelope<unknown>)?.at ?? 0
      }
    } catch {
      at = 0
    }
    return { full, at }
  })
  entries.sort((a, b) => a.at - b.at)
  for (const entry of entries.slice(0, Math.max(1, entries.length - MAX_ENTRIES + 1))) {
    memoryMirror.delete(entry.full)
    try {
      store.removeItem(entry.full)
    } catch {
      /* 忽略 */
    }
  }
}

function trimTo(store: Storage, max: number): void {
  const keys = listKeys(store)
  if (keys.length <= max) return
  evictOldest(store)
}

/** 按资源前缀清理缓存，省略前缀时清空全部资源。 */
export function clearResourceCache(prefix = ''): void {
  const match = PREFIX + prefix
  for (const key of memoryMirror.keys()) {
    if (key.startsWith(match)) memoryMirror.delete(key)
  }
  const store = storage()
  if (!store) return
  for (const key of listKeys(store)) {
    if (key.startsWith(match)) {
      try {
        store.removeItem(key)
      } catch {
        /* 忽略 */
      }
    }
  }
}

/** 只给测试用：当前缓存了几条 */
export function cacheEntryCount(): number {
  const store = storage()
  return store ? listKeys(store).length : 0
}
