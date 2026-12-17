/** GET /api/themes/catalog —— 返回内置与远程合并校验后的声明式主题目录。 */
import { json, queryValue, route } from '../_lib/route.ts'
import { loadThemeCatalog } from '../_lib/theme-catalog.ts'

export default route({
  GET: async (req, res) => {
    const force = queryValue(req, 'refresh') === '1'
    const catalog = await loadThemeCatalog({ force })
    json(res, 200, catalog)
  },
})
