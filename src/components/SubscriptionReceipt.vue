<script setup lang="ts">
/** 概览页订阅摘要区块：展示月均固定开销与最多 3 条即将扣费/试用到期提醒。 */
import { ChevronRight } from '@lucide/vue'
import { computed, inject } from 'vue'
import { routerKey } from 'vue-router'
import ReceiptRule from '@/components/receipt/ReceiptRule.vue'
import { formatSubscriptionCountdown, useSubscriptions } from '@/composables/useSubscriptions'
import { shortDateKey } from '@/lib/date'
import { formatYuan } from '@/lib/money'

const router = inject(routerKey, null)
const page = useSubscriptions()

const summary = computed(() => page.summary.value)
const hasRunning = computed(
  () => summary.value !== null && (summary.value.activeCount > 0 || summary.value.trialCount > 0),
)
const previewUpcoming = computed(() => page.upcoming.value.slice(0, 3))

function openSubscriptions(): void {
  void router?.push({ name: 'subscriptions' })
}
</script>

<template>
  <section v-if="hasRunning && summary" aria-label="订阅摘要" data-overview-subscriptions>
    <div class="flex items-baseline justify-between pt-3">
      <span class="receipt-label">订阅</span>
      <button
        type="button"
        class="machine inline-flex items-center gap-0.5 text-ink-soft hover:text-ink"
        @click="openSubscriptions"
      >
        <span>管理</span>
        <ChevronRight :size="12" aria-hidden="true" />
      </button>
    </div>

    <div class="pt-2.5">
      <ReceiptRule variant="perf" />
    </div>

    <div class="flex items-baseline justify-between gap-3 pt-3">
      <span class="text-[0.875rem] text-ink-soft">
        月均固定
        <span class="machine ml-1">
          {{ summary.activeCount }} 项生效<template v-if="summary.trialCount > 0"> · {{ summary.trialCount }} 项试用</template>
        </span>
      </span>
      <span class="num text-[0.9375rem] text-ink">¥{{ formatYuan(summary.monthlyTotalCents) }}</span>
    </div>

    <p v-if="summary.upcoming7dCents > 0" class="machine mt-1">
      未来 7 天待扣 ¥{{ formatYuan(summary.upcoming7dCents) }} · 年化 ¥{{ formatYuan(summary.annualTotalCents) }}
    </p>
    <p v-else class="machine mt-1">
      年化预估 ¥{{ formatYuan(summary.annualTotalCents) }}
    </p>

    <ul v-if="previewUpcoming.length > 0" class="mt-3 space-y-2 border-t border-rule-soft pt-3">
      <li
        v-for="sub in previewUpcoming"
        :key="sub.id"
        class="flex items-baseline justify-between gap-3 text-[0.8125rem]"
      >
        <button
          type="button"
          class="flex min-w-0 flex-1 items-baseline gap-2 text-left"
          @click="openSubscriptions"
        >
          <span class="truncate text-ink">{{ sub.name }}</span>
          <span
            class="shrink-0 text-[0.75rem]"
            :class="sub.isOverdueTrial ? 'alert' : 'text-ink-faint'"
          >
            {{ formatSubscriptionCountdown(sub) }}
            <template v-if="sub.nextBillingOn"> · {{ shortDateKey(sub.nextBillingOn) }}</template>
          </span>
        </button>
        <span class="num shrink-0 text-ink">¥{{ formatYuan(sub.amountCents) }}</span>
      </li>
    </ul>

    <div class="pt-4">
      <ReceiptRule variant="perf" />
    </div>
  </section>
</template>
