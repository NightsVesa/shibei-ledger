import type {
  CategoryChangeDto,
  CategoryShareDto,
  DailyPointDto,
  MemberDto,
  MonthTotalsDto,
  OwnerBreakdownItemDto,
  StatsComparisonDto,
  StatsResponse,
  TrendPointDto,
} from './contracts.ts'
import { LEDGER_SHARED_SCOPE, type TransactionKind } from './domain.ts'
import { addMonths, elapsedDaysInMonth, monthRange } from './period.ts'

export interface StatsGroup {
  memberId?: string | null
  memberName?: string | null
  month: string
  date: string
  kind: TransactionKind
  categoryId: string | null
  categoryName: string | null
  categoryIcon: string | null
  amountCents: number
  count: number
  maximumCents: number
  /** 这一组里单笔不超过 20 元的金额合计（非支出组为 0）。 */
  smallCents: number
}

interface Aggregate extends MonthTotalsDto {
  counts: StatsResponse['counts']
  largestExpenseCents: number
  largestIncomeCents: number
  smallExpenseCents: number
}

interface CategoryBucket {
  categoryId: string | null
  name: string
  icon: string | null
  amountCents: number
  count: number
}

function addToCategoryMap(map: Map<string | null, CategoryBucket>, group: StatsGroup): void {
  const existing = map.get(group.categoryId)
  if (existing) {
    existing.amountCents += group.amountCents
    existing.count += group.count
  } else {
    map.set(group.categoryId, {
      categoryId: group.categoryId,
      name: group.categoryName ?? '未分类',
      icon: group.categoryIcon,
      amountCents: group.amountCents,
      count: group.count,
    })
  }
}

function finalizeShares(map: Map<string | null, CategoryBucket>, total: number): CategoryShareDto[] {
  if (map.size === 0) return []
  const result: CategoryShareDto[] = []
  const invTotal = total > 0 ? 1 / total : 0
  for (const item of map.values()) {
    result.push({
      categoryId: item.categoryId,
      name: item.name,
      icon: item.icon,
      amountCents: item.amountCents,
      count: item.count,
      share: total > 0 ? item.amountCents * invTotal : 0,
    })
  }
  result.sort((a, b) => b.amountCents - a.amountCents || a.name.localeCompare(b.name))
  return result
}

function categoryChangesFromMaps(
  current: Map<string | null, CategoryBucket>,
  previous: Map<string | null, CategoryBucket>,
): CategoryChangeDto[] {
  const changes: CategoryChangeDto[] = []
  for (const prev of previous.values()) {
    const curr = current.get(prev.categoryId)
    const currCents = curr ? curr.amountCents : 0
    if (currCents !== prev.amountCents) {
      changes.push({
        categoryId: prev.categoryId,
        name: curr ? curr.name : prev.name,
        currentCents: currCents,
        previousCents: prev.amountCents,
      })
    }
  }
  for (const curr of current.values()) {
    if (!previous.has(curr.categoryId) && curr.amountCents !== 0) {
      changes.push({
        categoryId: curr.categoryId,
        name: curr.name,
        currentCents: curr.amountCents,
        previousCents: 0,
      })
    }
  }
  changes.sort(
    (a, b) =>
      Math.abs(b.currentCents - b.previousCents) - Math.abs(a.currentCents - a.previousCents) ||
      a.name.localeCompare(b.name),
  )
  return changes
}

function emptyAggregate(): Aggregate {
  return {
    expenseCents: 0,
    incomeCents: 0,
    balanceCents: 0,
    count: 0,
    counts: { expense: 0, income: 0, transfer: 0 },
    largestExpenseCents: 0,
    largestIncomeCents: 0,
    smallExpenseCents: 0,
  }
}

function accumulateAggregate(target: Aggregate, group: StatsGroup): void {
  target.count += group.count
  target.counts[group.kind] += group.count
  if (group.kind === 'expense') {
    target.expenseCents += group.amountCents
    target.smallExpenseCents += group.smallCents
    if (group.maximumCents > target.largestExpenseCents) {
      target.largestExpenseCents = group.maximumCents
    }
  } else if (group.kind === 'income') {
    target.incomeCents += group.amountCents
    if (group.maximumCents > target.largestIncomeCents) {
      target.largestIncomeCents = group.maximumCents
    }
  }
}

function monthTotals(total: Aggregate): MonthTotalsDto {
  return {
    expenseCents: total.expenseCents,
    incomeCents: total.incomeCents,
    balanceCents: total.incomeCents - total.expenseCents,
    count: total.count,
  }
}

interface OwnerOptions {
  includeOwnerBreakdown?: boolean
  members?: readonly Pick<MemberDto, 'id' | 'name' | 'archived'>[]
}

function parseYearMonth(ym: string): number {
  const year =
    (ym.charCodeAt(0) - 48) * 1000 +
    (ym.charCodeAt(1) - 48) * 100 +
    (ym.charCodeAt(2) - 48) * 10 +
    (ym.charCodeAt(3) - 48)
  const month = (ym.charCodeAt(5) - 48) * 10 + (ym.charCodeAt(6) - 48)
  return year * 12 + (month - 1)
}

/** 月合计包含已记录的未来日期，消费习惯和同期比较另按应用日期截取；单遍扫描完成全部聚合。 */
export function buildStats(
  groups: StatsGroup[],
  month: string,
  months: number,
  today: string,
  options: OwnerOptions = {},
): StatsResponse {
  const { from, to } = monthRange(month)
  const dayCount = (to.charCodeAt(8) - 48) * 10 + (to.charCodeAt(9) - 48)

  const previousMonth = addMonths(month, -1)
  const previousRange = monthRange(previousMonth)
  const prevFrom = previousRange.from
  const prevTo = previousRange.to

  const todayMonth = today.slice(0, 7)
  const canCompare = month <= todayMonth
  const isCurrent = month === todayMonth
  const matchedDays = isCurrent
    ? Math.min(
        (today.charCodeAt(8) - 48) * 10 + (today.charCodeAt(9) - 48),
        (prevTo.charCodeAt(8) - 48) * 10 + (prevTo.charCodeAt(9) - 48),
      )
    : 0
  const daySuffix = matchedDays < 10 ? `0${matchedDays}` : String(matchedDays)
  const compCurrTo = isCurrent ? `${month}-${daySuffix}` : to
  const compPrevTo = isCurrent ? `${previousMonth}-${daySuffix}` : prevTo

  const trendStart = addMonths(month, -(months - 1))
  const trendStartOrd = parseYearMonth(trendStart)

  const daily: DailyPointDto[] = new Array(dayCount)
  for (let day = 1; day <= dayCount; day += 1) {
    daily[day - 1] = {
      date: day < 10 ? `${month}-0${day}` : `${month}-${day}`,
      expenseCents: 0,
      incomeCents: 0,
    }
  }

  const monthlyTrend: TrendPointDto[] = new Array(months)
  for (let i = 0; i < months; i += 1) {
    monthlyTrend[i] = {
      month: addMonths(trendStart, i),
      expenseCents: 0,
      incomeCents: 0,
      balanceCents: 0,
    }
  }

  const totals = emptyAggregate()
  const previous = emptyAggregate()
  const compCurr = isCurrent ? emptyAggregate() : totals
  const compPrev = isCurrent ? emptyAggregate() : previous

  const currExpenseCats = new Map<string | null, CategoryBucket>()
  const currIncomeCats = new Map<string | null, CategoryBucket>()
  const compCurrExpenseCats = isCurrent ? new Map<string | null, CategoryBucket>() : currExpenseCats
  const compCurrIncomeCats = isCurrent ? new Map<string | null, CategoryBucket>() : currIncomeCats
  const compPrevExpenseCats = canCompare ? new Map<string | null, CategoryBucket>() : null
  const compPrevIncomeCats = canCompare ? new Map<string | null, CategoryBucket>() : null

  const collectOwners = options.includeOwnerBreakdown !== false
  const ownerMap = collectOwners ? new Map<string, OwnerBreakdownItemDto>() : null
  let sharedOwner: OwnerBreakdownItemDto | null = null
  let sawMemberId = false

  function ownerItemFor(ownerKey: string, label: string): OwnerBreakdownItemDto {
    let item = ownerMap!.get(ownerKey)
    if (!item) {
      item = {
        ownerKey,
        label,
        expenseCents: 0,
        incomeCents: 0,
        balanceCents: 0,
        expenseShare: 0,
        incomeShare: 0,
        count: 0,
      }
      ownerMap!.set(ownerKey, item)
    }
    return item
  }

  if (ownerMap) {
    for (const member of options.members ?? []) {
      if (!member.archived) ownerItemFor(member.id, member.name)
    }
    sharedOwner = ownerItemFor(LEDGER_SHARED_SCOPE, '共同')
  }

  let futureRecordCount = 0

  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i]!
    const date = group.date
    const kind = group.kind

    if (group.memberId !== undefined) sawMemberId = true

    // Monthly trend bucket (O(1) array indexing)
    const trendIdx = parseYearMonth(group.month) - trendStartOrd
    if (trendIdx >= 0 && trendIdx < months) {
      const point = monthlyTrend[trendIdx]!
      if (kind === 'expense') point.expenseCents += group.amountCents
      else if (kind === 'income') point.incomeCents += group.amountCents
    }

    // Current selected month
    if (date >= from && date <= to) {
      accumulateAggregate(totals, group)
      if (date > today) futureRecordCount += group.count

      const dayIdx = (date.charCodeAt(8) - 48) * 10 + (date.charCodeAt(9) - 48) - 1
      if (dayIdx >= 0 && dayIdx < dayCount) {
        const dp = daily[dayIdx]!
        if (kind === 'expense') dp.expenseCents += group.amountCents
        else if (kind === 'income') dp.incomeCents += group.amountCents
      }

      if (kind === 'expense') addToCategoryMap(currExpenseCats, group)
      else if (kind === 'income') addToCategoryMap(currIncomeCats, group)

      if (isCurrent && canCompare && date <= compCurrTo) {
        accumulateAggregate(compCurr, group)
        if (kind === 'expense') addToCategoryMap(compCurrExpenseCats, group)
        else if (kind === 'income') addToCategoryMap(compCurrIncomeCats, group)
      }

      if (ownerMap && group.memberId !== undefined) {
        const item =
          group.memberId === null
            ? sharedOwner!
            : ownerItemFor(group.memberId, group.memberName ?? group.memberId)
        item.count += group.count
        if (kind === 'expense') item.expenseCents += group.amountCents
        else if (kind === 'income') item.incomeCents += group.amountCents
      }
    } else if (date >= prevFrom && date <= prevTo) {
      // Previous month
      accumulateAggregate(previous, group)
      if (canCompare && date <= compPrevTo) {
        if (isCurrent) accumulateAggregate(compPrev, group)
        if (kind === 'expense') addToCategoryMap(compPrevExpenseCats!, group)
        else if (kind === 'income') addToCategoryMap(compPrevIncomeCats!, group)
      }
    }
  }

  totals.balanceCents = totals.incomeCents - totals.expenseCents
  previous.balanceCents = previous.incomeCents - previous.expenseCents
  for (let i = 0; i < months; i += 1) {
    const point = monthlyTrend[i]!
    point.balanceCents = point.incomeCents - point.expenseCents
  }

  const includeOwners =
    options.includeOwnerBreakdown ?? (options.members !== undefined || sawMemberId)
  let ownerBreakdown: OwnerBreakdownItemDto[] | undefined
  if (includeOwners && ownerMap) {
    const invExp = totals.expenseCents ? 1 / totals.expenseCents : 0
    const invInc = totals.incomeCents ? 1 / totals.incomeCents : 0
    ownerBreakdown = []
    for (const item of ownerMap.values()) {
      item.balanceCents = item.incomeCents - item.expenseCents
      item.expenseShare = totals.expenseCents ? item.expenseCents * invExp : 0
      item.incomeShare = totals.incomeCents ? item.incomeCents * invInc : 0
      ownerBreakdown.push(item)
    }
    ownerBreakdown.sort((a, b) => b.expenseCents - a.expenseCents)
  }

  let comparison: StatsComparisonDto | null = null
  if (canCompare && compPrev.counts.expense + compPrev.counts.income > 0) {
    comparison = {
      mode: isCurrent ? 'same-period' : 'full-month',
      currentFrom: from,
      currentTo: compCurrTo,
      previousFrom: prevFrom,
      previousTo: compPrevTo,
      current: monthTotals(compCurr),
      previous: monthTotals(compPrev),
      expenseChanges: categoryChangesFromMaps(compCurrExpenseCats, compPrevExpenseCats!),
      incomeChanges: categoryChangesFromMaps(compCurrIncomeCats, compPrevIncomeCats!),
    }
  }

  return {
    month,
    from,
    to,
    today,
    ...(ownerBreakdown !== undefined ? { ownerBreakdown } : {}),
    totals: monthTotals(totals),
    counts: totals.counts,
    largestExpenseCents: totals.largestExpenseCents,
    largestIncomeCents: totals.largestIncomeCents,
    smallExpenseCents: totals.smallExpenseCents,
    futureRecordCount,
    previous:
      previous.counts.expense + previous.counts.income > 0
        ? {
            month: previousMonth,
            expenseCents: previous.expenseCents,
            incomeCents: previous.incomeCents,
            balanceCents: previous.balanceCents,
          }
        : null,
    comparison,
    averageDailyExpenseCents: Math.round(
      totals.expenseCents / Math.max(1, elapsedDaysInMonth(month, today)),
    ),
    expenseByCategory: finalizeShares(currExpenseCats, totals.expenseCents),
    incomeByCategory: finalizeShares(currIncomeCats, totals.incomeCents),
    daily,
    monthlyTrend,
  }
}

