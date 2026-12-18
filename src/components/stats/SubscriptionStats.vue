<script setup lang="ts">
/** 统计页订阅开销小票：展示月均/年化固定开销、占当月支出比例、周期拆分与 Top 排行。 */
import { ChevronRight } from '@lucide/vue'
import { computed, inject } from 'vue'
import { routerKey } from 'vue-router'
import InkBar from '@/components/receipt/InkBar.vue'
import ReceiptHead from '@/components/receipt/ReceiptHead.vue'
import ReceiptPaper from '@/components/receipt/ReceiptPaper.vue'
import ReceiptRule from '@/components/receipt/ReceiptRule.vue'
import { useSubscriptions } from '@/composables/useSubscriptions'
import { monthPeriodLabel } from '@/lib/date'
import { formatYuan } from '@/lib/money'
import type { StatsResponse } from '@shared/contracts'
import { SUBSCRIPTION_CYCLE_SHORT_LABELS } from '@shared/domain'

const props = defineProps<{ stats: StatsResponse }>()

const router = inject(routerKey, null)
const page = useSubscriptions()

const summary = computed(() => page.summary.value)
const activeItems = computed(() =>
  page.items.value
    .filter((item) => item.status === 'active')
    .sort((a, b) => b.monthlyCents - a.monthlyCents),
)
const topItems = computed(() => activeItems.value.slice(0, 5))

const expenseShare = computed(() => {
  if (!summary.value || props.stats.totals.expenseCents <= 0) return null
  return summary.value.monthlyTotalCents / props.stats.totals.expenseCents
})

const sharePercentText = computed(() =>
  expenseShare.value === null ? '—' : `${Math.round(expenseShare.value * 100)}%`,
)

function openSubscriptions(): void {
  void router?.push({ name: 'subscriptions' })
}
</script>

<template>
  <ReceiptPaper v-if="summary && summary.activeCount > 0" data-stats-subscriptions>
    <ReceiptHead title="订阅开销" :subtitle="monthPeriodLabel(stats.month)" align="between">
      <template #aside>
        <button
          type="button"
          class="machine inline-flex items-center gap-0.5 text-ink-soft hover:text-ink"
          @click="openSubscriptions"
        >
          <span>查看全部</span>
          <ChevronRight :size="12" aria-hidden="true" />
        </button>
      </template>
    </ReceiptHead>
    <ReceiptRule class="mt-3" variant="perf" />

    <dl class="space-y-2 pt-3 text-[0.875rem]">
      <div class="flex items-baseline justify-between gap-3">
        <dt class="text-ink-soft">月均固定开销（{{ summary.activeCount }} 项）</dt>
        <dd class="num font-medium text-ink">¥{{ formatYuan(summary.monthlyTotalCents) }}</dd>
      </div>
      <div class="flex items-baseline justify-between gap-3">
        <dt class="text-ink-soft">年度预测总额</dt>
        <dd class="num text-ink">¥{{ formatYuan(summary.annualTotalCents) }}</dd>
      </div>
      <div class="flex items-baseline justify-between gap-3">
        <dt class="text-ink-soft">占本月总支出</dt>
        <dd class="num text-ink">{{ sharePercentText }}</dd>
      </div>
    </dl>

    <div v-if="expenseShare !== null" class="mt-2">
      <InkBar
        :height="5"
        :value="Math.min(1, expenseShare)"
        :label="`订阅月均开销占本月总支出 ${sharePercentText}`"
      />
    </div>

    <template v-if="summary.cycleBreakdown.length > 0">
      <ReceiptRule class="mt-4" variant="solid" />
      <div class="pt-3">
        <p class="receipt-label mb-2">按计费周期</p>
        <ul class="space-y-1.5 text-[0.8125rem]">
          <li
            v-for="bucket in summary.cycleBreakdown"
            :key="bucket.cycle"
            class="flex items-baseline justify-between gap-3"
          >
            <span class="text-ink-soft">
              {{ SUBSCRIPTION_CYCLE_SHORT_LABELS[bucket.cycle] }} · {{ bucket.count }} 项
            </span>
            <span class="num text-ink">
              月均 ¥{{ formatYuan(bucket.monthlyCents) }}
              <span class="text-ink-faint">/ 年 ¥{{ formatYuan(bucket.annualCents) }}</span>
            </span>
          </li>
        </ul>
      </div>
    </template>

    <template v-if="topItems.length > 0">
      <ReceiptRule class="mt-4" variant="solid" />
      <div class="pt-3">
        <p class="receipt-label mb-2">月均排行</p>
        <ul class="space-y-2 text-[0.8125rem]">
          <li
            v-for="(item, index) in topItems"
            :key="item.id"
            class="flex items-baseline gap-2"
          >
            <span class="machine shrink-0 text-[0.6875rem]">{{ String(index + 1).padStart(2, '0') }}</span>
            <span class="min-w-0 flex-1 truncate text-ink">{{ item.name }}</span>
            <span class="machine shrink-0">{{ SUBSCRIPTION_CYCLE_SHORT_LABELS[item.billingCycle] }}</span>
            <span class="num shrink-0 text-ink">¥{{ formatYuan(item.monthlyCents) }}/月</span>
          </li>
        </ul>
      </div>
    </template>

    <details class="mt-4 text-[0.75rem] text-ink-soft">
      <summary class="min-h-8 cursor-pointer">查看计算方式</summary>
      <p class="machine py-2 leading-relaxed">
        仅统计当前视角下「生效中」订阅，按周期折算为月均与年化金额；试用中、暂停与已取消订阅不计入。占比 = 订阅月均开销 ÷ 本月总支出。
      </p>
    </details>
  </ReceiptPaper>
</template>
