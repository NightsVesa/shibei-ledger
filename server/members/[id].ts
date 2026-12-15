import { sql } from '../_lib/db.ts'
import { loadMember } from '../_lib/queries.ts'
import { ApiError, json, parseBody, route } from '../_lib/route.ts'
import { memberUpdateSchema, pathId } from '../_lib/validators.ts'
import { limitError, writeMembers } from './index.ts'

const lastError = () => new ApiError(409, '至少保留一位活跃成员', 'last_active_member')

export default route({
  PATCH: async (req, res) => {
    const id = pathId(req)
    const { name, sortOrder, archived, theme, font } = parseBody(req, memberUpdateSchema)
    const updated = await writeMembers([sql()`
      update members set name = coalesce(${name ?? null}, name),
        sort_order = coalesce(${sortOrder ?? null}::integer, sort_order),
        theme = coalesce(${theme ?? null}, theme),
        font = coalesce(${font ?? null}, font),
        archived_at = case ${archived ?? null}::boolean when true then now() when false then null else archived_at end,
        updated_at = now()
      where id = ${id} and case ${archived ?? null}::boolean
        when true then exists (select 1 from members where archived_at is null and id <> ${id})
        when false then (select count(*) from members where archived_at is null and id <> ${id}) < 6
        else true end
      returning id
    `])
    const member = await loadMember(id)
    if (!updated) throw archived ? lastError() : limitError()
    json(res, 200, { member })
  },
  DELETE: async (req, res) => {
    const id = pathId(req)
    const q = sql()
    // SET NULL 不能单独满足账户归属约束。删除受阻时账户更新随事务回滚。
    const deleted = await writeMembers([
      q`update accounts set owner_kind = 'unassigned', member_id = null, updated_at = now()
        where member_id = ${id} and exists (select 1 from members where archived_at is null and id <> ${id})`,
      q`delete from members where id = ${id}
        and exists (select 1 from members where archived_at is null and id <> ${id}) returning id`,
    ])
    if (!deleted) {
      await loadMember(id)
      throw lastError()
    }
    json(res, 200, { ok: true })
  },
})
