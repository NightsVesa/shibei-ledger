import type { Router } from 'vue-router'

export function unlockLocation(fullPath: string) {
  return { name: 'unlock', query: fullPath === '/' ? {} : { next: fullPath } }
}

export function returnPath(router: Router, next: unknown): string {
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return '/'
  const target = router.resolve(next)
  if (target.name === 'unlock' || target.matched.some(record => record.redirect)) return '/'
  return target.fullPath
}
