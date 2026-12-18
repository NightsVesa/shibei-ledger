/** 订阅数据读取与提醒文案工具，供订阅页、概览、统计与设置页共享缓存。 */
import { computed, toValue, watch, type MaybeRefOrGetter } from 'vue'
import type { SubscriptionDto, SubscriptionsResponse } from '@shared/contracts'
import type { LedgerScope } from '@shared/domain'
import { useResource } from '@/composables/useResource'
import { queries } from '@/lib/queries'
import { useLedgerStore } from '@/stores/ledger'

export interface SubscriptionsSnapshot {
  scope: LedgerScope
  result: SubscriptionsResponse
}

export function useSubscriptions(source?: MaybeRefOrGetter<LedgerScope>) {
  const ledger = useLedgerStore()
  const scope = computed<LedgerScope>(() => (source ? toValue(source) : ledger.currentScope))
  const cacheKey = () => `subscriptions:${scope.value}`

  const page = useResource<SubscriptionsSnapshot>(async () => {
    const requested = scope.value
    return { scope: requested, result: await queries.subscriptions(requested) }
  }, cacheKey)

  const view = computed<SubscriptionsResponse | null>(() =>
    page.error.value === null && page.data.value?.scope === scope.value
      ? page.data.value.result
      : null,
  )

  const items = computed<SubscriptionDto[]>(() => view.value?.subscriptions ?? [])
  const summary = computed(() => view.value?.summary ?? null)
  const upcoming = computed<SubscriptionDto[]>(() =>
    items.value.filter((item) => item.isUpcoming),
  )

  watch([scope, () => ledger.revision], () => void page.load(), { immediate: true })

  return { ...page, scope, view, items, summary, upcoming }
}

/** 续费 / 试用到期倒计时短标签。 */
export function formatSubscriptionCountdown(
  sub: Pick<SubscriptionDto, 'status' | 'daysUntilBilling' | 'isOverdueTrial'>,
): string | null {
  if (sub.daysUntilBilling === null) return null
  if (sub.isOverdueTrial) {
    const overdue = Math.abs(sub.daysUntilBilling)
    return `试用已超 ${overdue} 天`
  }
  if (sub.status === 'trial') {
    if (sub.daysUntilBilling === 0) return '今日试用结束'
    if (sub.daysUntilBilling === 1) return '明天试用结束'
    return `试用剩 ${sub.daysUntilBilling} 天`
  }
  if (sub.daysUntilBilling === 0) return '今日扣费'
  if (sub.daysUntilBilling === 1) return '明天扣费'
  return `${sub.daysUntilBilling} 天后`
}
