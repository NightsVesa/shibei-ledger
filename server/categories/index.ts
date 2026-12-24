/** 两级分类树与分类新建。 */
import type { CategoriesResponse, CategoryDto, CategoryNodeDto } from '../../shared/contracts.ts'
import { and, eq, isNull } from 'drizzle-orm'
import { categories } from '../../db/schema.ts'
import { db, isUniqueViolation, sql } from '../_lib/db.ts'
import { categoryDtoFrom, loadCategory } from '../_lib/queries.ts'
import { ApiError, json, parseBody, route } from '../_lib/route.ts'
import { categoryCreateSchema } from '../_lib/validators.ts'

export async function loadAllCategories(includeArchived = false): Promise<CategoryDto[]> {
  const rows = await db()
    .select()
    .from(categories)
    .where(includeArchived ? undefined : isNull(categories.archivedAt))
    .orderBy(categories.sortOrder, categories.createdAt)

  // 映射器在 _lib/queries.ts，与 loadCategory 放在一起：
  // 同一个形状要在列表与写操作后回读两处出现。
  return rows.map(categoryDtoFrom)
}

/** 沿父级关系归入一级分类（O(C) 单遍分组），兼容直接写库产生的额外层级。 */
export function buildTree(all: CategoryDto[]): { expense: CategoryNodeDto[]; income: CategoryNodeDto[] } {
  const byId = new Map<string, CategoryDto>()
  for (let i = 0; i < all.length; i += 1) {
    byId.set(all[i]!.id, all[i]!)
  }

  function rootOf(category: CategoryDto): CategoryDto {
    let current = category
    // 层数上限只是防御循环引用，正常不会走到
    for (let depth = 0; depth < 8; depth += 1) {
      if (current.parentId === null) return current
      const parent = byId.get(current.parentId)
      // 父级缺失（被删或未加载）时把自己当根，同样是为了不丢
      if (!parent) return current
      current = parent
    }
    return current
  }

  const childrenByRoot = new Map<string, CategoryNodeDto['children']>()
  const expense: CategoryNodeDto[] = []
  const income: CategoryNodeDto[] = []

  for (let i = 0; i < all.length; i += 1) {
    const c = all[i]!
    if (c.parentId === null) {
      const children: CategoryNodeDto['children'] = []
      childrenByRoot.set(c.id, children)
      const node: CategoryNodeDto = {
        id: c.id,
        name: c.name,
        icon: c.icon,
        isSystem: c.isSystem,
        defaultShared: c.defaultShared,
        children,
      }
      if (c.kind === 'expense') expense.push(node)
      else income.push(node)
    }
  }

  for (let i = 0; i < all.length; i += 1) {
    const c = all[i]!
    if (c.parentId === null) continue
    const root = rootOf(c)
    if (root.kind !== c.kind) continue
    const bucket = childrenByRoot.get(root.id)
    if (bucket) {
      bucket.push({ id: c.id, name: c.name, isSystem: c.isSystem, defaultShared: c.defaultShared })
    }
  }

  return { expense, income }
}

export default route({
  GET: async (_req, res) => {
    const all = await loadAllCategories(true)
    const payload: CategoriesResponse = { tree: buildTree(all.filter((row) => !row.archived)), all }
    json(res, 200, payload)
  },

  POST: async (req, res) => {
    const input = parseBody(req, categoryCreateSchema)

    let parentId: string | null = null

    if (input.parentId != null) {
      const [parent] = await db()
        .select({ id: categories.id, kind: categories.kind, parentId: categories.parentId })
        .from(categories)
        .where(and(eq(categories.id, input.parentId), isNull(categories.archivedAt)))

      if (!parent) throw new ApiError(400, '上级分类不存在', 'parent_not_found')
      if (parent.kind !== input.kind) {
        throw new ApiError(400, '子分类必须与上级同属支出或收入', 'kind_mismatch')
      }
      // 拒绝第三层：parent 自己已经是子分类
      if (parent.parentId !== null) {
        throw new ApiError(
          400,
          '分类最多两级。需要更细的区分时，请用备注，而不是再套一层。',
          'too_deep',
        )
      }
      parentId = parent.id
    }

    // 同级重名在这里给一句人话，而不是让唯一索引抛出 23505
    const duplicate = await db()
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          eq(categories.kind, input.kind),
          eq(categories.name, input.name),
          isNull(categories.archivedAt),
          parentId === null ? isNull(categories.parentId) : eq(categories.parentId, parentId),
        ),
      )

    if (duplicate.length > 0) {
      throw new ApiError(409, `同一层级下已经有「${input.name}」了`, 'duplicate_category')
    }

    // 未指定排序时追加到末尾；Neon 查询模板不支持嵌套，分支分别执行。
    let sortOrder = input.sortOrder
    if (sortOrder === 0) {
      const rows = (parentId === null
        ? await sql()`
            select coalesce(max(sort_order), 0) as max_sort
            from categories
            where parent_id is null and kind = ${input.kind}
          `
        : await sql()`
            select coalesce(max(sort_order), 0) as max_sort
            from categories
            where parent_id = ${parentId} and kind = ${input.kind}
          `) as unknown as Array<{ max_sort: number }>
      sortOrder = Number(rows[0]?.max_sort ?? 0) + 10
    }

    const [created] = await db()
      .insert(categories)
      .values({
        name: input.name,
        kind: input.kind,
        parentId,
        icon: input.icon ?? null,
        sortOrder,
        defaultShared: input.defaultShared,
        isSystem: false,
      })
      .returning({ id: categories.id })
      .catch((err: unknown) => {
        // 唯一索引处理预检后的并发重名。
        if (isUniqueViolation(err)) {
          throw new ApiError(409, `同一层级下已经有「${input.name}」了`, 'duplicate_category')
        }
        throw err
      })

    // 回读完整分类，保持写操作响应契约一致。
    json(res, 201, { category: created ? await loadCategory(created.id) : null })
  },
})
