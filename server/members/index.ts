import { sql, isUniqueViolation, isReferenceViolation } from '../_lib/db.ts'
import { loadMember, loadMembers, loadPrimaryMemberId } from '../_lib/queries.ts'
import { ApiError, json, parseBody, route } from '../_lib/route.ts'
import { memberCreateSchema } from '../_lib/validators.ts'

export const limitError = () => new ApiError(409, '最多保留 6 位活跃成员', 'member_limit_reached')

// 先串行化成员写操作，再用后续语句的新快照检查人数，避免并发突破上下限。
export async function writeMembers(operations: ReturnType<ReturnType<typeof sql>>[]) {
  const q = sql()
  try {
    const rows = await q.transaction<false, false>([q`lock table members in share row exclusive mode`, ...operations])
    return rows.at(-1)?.[0]?.id as string | undefined
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiError(409, '已有同名成员', 'duplicate_member')
    if (isReferenceViolation(error)) throw new ApiError(409, '成员仍有关联流水或周期规则，请改为归档', 'member_in_use')
    throw error
  }
}

export default route({
  GET: async (_req, res) => {
    const [members, primaryMemberId] = await Promise.all([loadMembers(), loadPrimaryMemberId()])
    json(res, 200, { members, primaryMemberId })
  },
  POST: async (req, res) => {
    const { name } = parseBody(req, memberCreateSchema)
    const id = await writeMembers([sql()`
      insert into members (name, sort_order)
      select ${name}, coalesce(max(sort_order), 0) + 10 from members
      having count(*) filter (where archived_at is null) < 6
      returning id
    `])
    if (!id) throw limitError()
    json(res, 201, { member: await loadMember(id) })
  },
})
