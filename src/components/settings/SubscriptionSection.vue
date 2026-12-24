<script setup lang="ts">
/** 设置页订阅管理入口区块：摘要展示、快速添加与跳转独立管理页。 */
import { ChevronRight, Plus } from '@lucide/vue'
import { computed, inject, ref } from 'vue'
import { routerKey } from 'vue-router'
import SubscriptionSheet from '@/components/SubscriptionSheet.vue'
import { Button } from '@/components/ui/button'
import { useSubscriptions } from '@/composables/useSubscriptions'
import { formatYuan } from '@/lib/money'
import { useLedgerStore } from '@/stores/ledger'

const router = inject(routerKey, null)
const ledger = useLedgerStore()
const page = useSubscriptions(() => 'all')

const sheetOpen = ref(false)
const sheetMounted = ref(false)
const summary = computed(() => page.summary.value)

function openCreate(): void {
  sheetMounted.value = true
  sheetOpen.value = true
}

function afterChange(): void {
  ledger.touch()
  void page.load()
}

function openSubscriptions(): void {
  void router?.push({ name: 'subscriptions' })
}
</script>

<template>
  <div data-settings-subscriptions>
    <div class="px-5 pt-4">
      <div class="flex items-baseline justify-between gap-3">
        <h2 class="font-mono text-[0.9375rem] font-medium text-ink">订阅管理</h2>
        <button
          type="button"
          class="-my-2 flex min-h-6 items-center gap-1 py-2 text-[0.75rem] text-ink-soft"
          @click="openCreate"
        >
          <Plus :size="13" :stroke-width="2" aria-hidden="true" />
          添加
        </button>
      </div>
    </div>

    <div class="px-5 pt-3">
      <div class="h-px bg-rule-soft" role="separator" aria-hidden="true" />
    </div>

    <div v-if="page.error.value" class="px-5 py-4">
      <p class="alert text-[0.8125rem]">{{ page.error.value }}</p>
      <Button variant="outline" size="sm" class="mt-3" @click="page.load()">重试</Button>
    </div>

    <p v-else-if="page.initial.value || summary === null" class="px-5 py-4 text-[0.8125rem] text-ink-faint">
      正在加载订阅…
    </p>

    <div v-else class="px-5 py-3 pb-4">
      <button
        type="button"
        class="flex w-full items-center justify-between gap-3 py-1 text-left transition-colors active:bg-paper-sunk"
        @click="openSubscriptions"
      >
        <span class="min-w-0 flex-1">
          <span class="block text-[0.9375rem] text-ink">
            <template v-if="summary.activeCount > 0 || summary.trialCount > 0">
              月均 ¥{{ formatYuan(summary.monthlyTotalCents) }}
            </template>
            <template v-else>管理定期付费与会员订阅</template>
          </span>
          <span class="machine mt-0.5 block">
            <template v-if="summary.activeCount > 0 || summary.trialCount > 0">
              {{ summary.activeCount }} 项生效
              <template v-if="summary.trialCount > 0"> · {{ summary.trialCount }} 项试用</template>
              <template v-if="summary.upcomingCount > 0"> · {{ summary.upcomingCount }} 项近期提醒</template>
            </template>
            <template v-else>
              追踪续费倒计时、年化成本，可联动周期记账自动入账
            </template>
          </span>
        </span>
        <ChevronRight :size="15" class="shrink-0 text-ink-faint" aria-hidden="true" />
      </button>
    </div>

    <SubscriptionSheet
      v-if="sheetMounted"
      v-model:open="sheetOpen"
      :subscription="null"
      @saved="afterChange"
      @deleted="afterChange"
    />
  </div>
</template>
