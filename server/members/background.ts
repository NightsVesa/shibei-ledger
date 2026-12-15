import { sql } from '../_lib/db.ts'
import { loadMember, loadMemberBackground } from '../_lib/queries.ts'
import { ApiError, json, parseBody, route } from '../_lib/route.ts'
import { memberBackgroundSchema, pathId } from '../_lib/validators.ts'

export default route({
  GET: async (req, res) => {
    const id = pathId(req)
    json(res, 200, await loadMemberBackground(id))
  },
  POST: async (req, res) => {
    const id = pathId(req)
    const { backgroundImage } = parseBody(req, memberBackgroundSchema)
    const rows = (await sql()`
      update members
      set background_image = ${backgroundImage},
          background_image_updated_at = now(),
          updated_at = now()
      where id = ${id}
      returning id, background_image_updated_at
    `) as unknown as { id: string; background_image_updated_at: Date | string }[]
    const updated = rows[0]
    if (!updated) throw new ApiError(404, '成员不存在', 'member_not_found')
    const member = await loadMember(id)
    const version =
      member.backgroundImageVersion ??
      (updated.background_image_updated_at instanceof Date
        ? updated.background_image_updated_at.toISOString()
        : String(updated.background_image_updated_at))
    json(res, 200, { member, version })
  },
  DELETE: async (req, res) => {
    const id = pathId(req)
    const rows = (await sql()`
      update members
      set background_image = null,
          background_image_updated_at = null,
          updated_at = now()
      where id = ${id}
      returning id
    `) as unknown as { id: string }[]
    if (!rows[0]) throw new ApiError(404, '成员不存在', 'member_not_found')
    json(res, 200, { member: await loadMember(id) })
  },
})
