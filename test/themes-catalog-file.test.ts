// @vitest-environment node
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { validateThemeFeed } from '../shared/themes.ts'

describe('官方主题清单 themes/catalog.json 校验', () => {
  test('格式合法、无被拒绝条目且无重复主题 ID', () => {
    const rawText = readFileSync(path.resolve(process.cwd(), 'themes/catalog.json'), 'utf8')
    const parsed: unknown = JSON.parse(rawText)
    const result = validateThemeFeed(parsed)

    expect(
      result.rejected,
      result.rejected.map((item) => `${item.id ?? `#${item.index}`}: ${item.error}`).join('\n'),
    ).toEqual([])

    const ids = result.themes.map((item) => item.id)
    expect(new Set(ids).size, 'themes/catalog.json 中存在重复的主题 ID').toBe(ids.length)
  })
})
