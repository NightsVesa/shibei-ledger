// @vitest-environment node
import { beforeEach, expect, test, vi } from 'vitest'
import collection from '../../server/members/index.ts'
import resource from '../../server/members/[id].ts'
import type { ApiRequest, ApiResponse } from '../../server/_lib/http.ts'

const { transaction, loadMember, tag } = vi.hoisted(() => ({
  transaction: vi.fn(), loadMember: vi.fn(),
  tag: vi.fn((parts: TemplateStringsArray, ...args: unknown[]) => ({ text: parts.join('?'), args })),
}))
vi.mock('../../server/_lib/auth.ts', () => ({ requireSession: vi.fn() }))
vi.mock('../../server/_lib/db.ts', async (original) => ({
  ...await original<typeof import('../../server/_lib/db.ts')>(),
  sql: () => Object.assign(tag, { transaction }),
}))
vi.mock('../../server/_lib/queries.ts', () => ({
  loadMember, loadMembers: async () => [member], loadPrimaryMemberId: async () => id,
}))
const id = '00000000-0000-4000-8000-000000000001'
const member = {
  id,
  name: '小贝',
  archived: false,
  transactionCount: 2,
  sortOrder: 10,
  theme: 'classic' as const,
  font: 'pixel' as const,
  hasBackgroundImage: false,
  backgroundImageVersion: null,
}

async function request(method: string, body?: unknown) {
  let data = ''
  const handler = ['GET', 'POST'].includes(method) ? collection : resource
  const res = { setHeader() {}, end(chunk: string) { data = chunk } } as unknown as ApiResponse
  await handler({ method, headers: {}, params: { id }, body } as unknown as ApiRequest, res)
  return { status: res.statusCode, ...JSON.parse(data) }
}

beforeEach(() => {
  transaction.mockReset().mockResolvedValue([[], [{ id }]])
  loadMember.mockReset().mockResolvedValue(member)
})

test('列表和增改删返回成员信息，删除先解除账户归属', async () => {
  expect(await request('GET')).toMatchObject({ members: [member], primaryMemberId: id })
  expect(await request('POST', { name: member.name })).toEqual({ status: 201, member })
  expect(await request('PATCH', { name: member.name, archived: false })).toEqual({ status: 200, member })
  expect(await request('DELETE')).toEqual({ status: 200, ok: true })
  expect(transaction.mock.lastCall?.[0]).toMatchObject([
    { text: expect.stringContaining('lock table members') },
    { text: expect.stringContaining("owner_kind = 'unassigned'") },
    { text: expect.stringContaining('delete from members') },
  ])
})

test('人数保护覆盖新增、恢复、归档和删除', async () => {
  transaction.mockResolvedValue([[], []])
  expect(await request('POST', { name: '新成员' })).toMatchObject({ status: 409, code: 'member_limit_reached' })
  expect(await request('PATCH', { archived: false })).toMatchObject({ status: 409, code: 'member_limit_reached' })
  expect(await request('PATCH', { archived: true })).toMatchObject({ status: 409, code: 'last_active_member' })
  expect(await request('DELETE')).toMatchObject({ status: 409, code: 'last_active_member' })
})

test('名称与账目引用冲突映射为 409', async () => {
  transaction.mockRejectedValueOnce({ code: '23505' }).mockRejectedValueOnce({ code: '23503' })
  expect(await request('POST', { name: '我' })).toMatchObject({ status: 409, code: 'duplicate_member' })
  expect(await request('DELETE')).toMatchObject({ status: 409, code: 'member_in_use' })
})

test('PATCH 支持更新成员的内置或远程推送主题与字体，拒绝非法格式', async () => {
  const themed = { ...member, theme: 'snow', font: 'kaiti' as const }
  loadMember.mockResolvedValueOnce(themed)
  expect(await request('PATCH', { theme: 'snow', font: 'kaiti' })).toEqual({ status: 200, member: themed })
  expect(transaction.mock.lastCall?.[0]).toMatchObject([
    { text: expect.stringContaining('lock table members') },
    { text: expect.stringContaining('theme = coalesce'), args: expect.arrayContaining(['snow', 'kaiti']) },
  ])

  const pushed = { ...member, theme: 'mid-autumn-2026' }
  loadMember.mockResolvedValueOnce(pushed)
  expect(await request('PATCH', { theme: 'mid-autumn-2026' })).toEqual({ status: 200, member: pushed })

  expect(await request('PATCH', { theme: 'Bad Theme!' })).toMatchObject({ status: 400, code: 'invalid_input' })
  expect(await request('PATCH', { theme: '-leading-dash' })).toMatchObject({ status: 400, code: 'invalid_input' })
  expect(await request('PATCH', { font: 'comic-sans' })).toMatchObject({ status: 400, code: 'invalid_input' })
})
