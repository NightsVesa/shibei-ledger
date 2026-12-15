// @vitest-environment node
import { beforeEach, expect, test, vi } from 'vitest'
import handler from '../../server/members/background.ts'
import type { ApiRequest, ApiResponse } from '../../server/_lib/http.ts'

const { tag, loadMember, loadMemberBackground } = vi.hoisted(() => ({
  tag: vi.fn(),
  loadMember: vi.fn(),
  loadMemberBackground: vi.fn(),
}))

vi.mock('../../server/_lib/auth.ts', () => ({ requireSession: vi.fn() }))
vi.mock('../../server/_lib/db.ts', async (original) => ({
  ...(await original<typeof import('../../server/_lib/db.ts')>()),
  sql: () => tag,
}))
vi.mock('../../server/_lib/queries.ts', () => ({
  loadMember,
  loadMemberBackground,
}))

const id = '00000000-0000-4000-8000-000000000001'
const version = '2026-12-15T08:00:00.000Z'
const sampleDataUrl = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='
const member = {
  id,
  name: '我',
  archived: false,
  transactionCount: 1,
  sortOrder: 10,
  theme: 'classic' as const,
  font: 'pixel' as const,
  hasBackgroundImage: true,
  backgroundImageVersion: version,
}

async function request(method: string, body?: unknown) {
  let data = ''
  const res = { setHeader() {}, end(chunk: string) { data = chunk } } as unknown as ApiResponse
  await handler({ method, headers: {}, params: { id }, body } as unknown as ApiRequest, res)
  return { status: res.statusCode, ...JSON.parse(data) }
}

beforeEach(() => {
  tag.mockReset().mockResolvedValue([{ id, background_image_updated_at: new Date(version) }])
  loadMember.mockReset().mockResolvedValue(member)
  loadMemberBackground.mockReset().mockResolvedValue({ backgroundImage: sampleDataUrl, version })
})

test('支持读取、保存与清除成员自定义背景图', async () => {
  expect(await request('GET')).toEqual({ status: 200, backgroundImage: sampleDataUrl, version })
  expect(await request('POST', { backgroundImage: sampleDataUrl })).toEqual({ status: 200, member, version })

  const cleared = { ...member, hasBackgroundImage: false, backgroundImageVersion: null }
  loadMember.mockResolvedValueOnce(cleared)
  expect(await request('DELETE')).toEqual({ status: 200, member: cleared })
})

test('拒绝非位图 Data URL、SVG 注入与超大体积图片', async () => {
  expect(await request('POST', { backgroundImage: 'data:image/svg+xml;base64,PHN2Zz4=' })).toMatchObject({
    status: 400,
    code: 'invalid_input',
  })
  expect(await request('POST', { backgroundImage: 'https://example.com/bg.png' })).toMatchObject({
    status: 400,
    code: 'invalid_input',
  })
  expect(await request('POST', { backgroundImage: `data:image/jpeg;base64,${'A'.repeat(600_000)}` })).toMatchObject({
    status: 400,
    code: 'invalid_input',
  })
  expect(tag).not.toHaveBeenCalled()
})

test('成员不存在时保存和清除返回 404', async () => {
  tag.mockResolvedValueOnce([]).mockResolvedValueOnce([])
  expect(await request('POST', { backgroundImage: sampleDataUrl })).toMatchObject({
    status: 404,
    code: 'member_not_found',
  })
  expect(await request('DELETE')).toMatchObject({
    status: 404,
    code: 'member_not_found',
  })
})
