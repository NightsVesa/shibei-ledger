<script setup lang="ts">
import { computed } from 'vue'
import type { OwnerBreakdownItemDto } from '@shared/contracts'
import { formatPercent, sideAmount, type StatsSide } from '@/lib/statistics'
import { formatSignedYuan, formatYuanWithSymbol } from '@/lib/money'
import { monthPeriodLabel } from '@/lib/date'
import { useLedgerStore } from '@/stores/ledger'
import InkBar from '@/components/receipt/InkBar.vue'
import ReceiptHead from '@/components/receipt/ReceiptHead.vue'
import ReceiptRule from '@/components/receipt/ReceiptRule.vue'

const props = defineProps<{
  items: OwnerBreakdownItemDto[]
  side: StatsSide
  month: string
  compact?: boolean
}>()
const ledger = useLedgerStore()
const name = computed(() => props.side === 'expense' ? '支出' : '收入')
const rows = computed(() => props.items.map((item) => ({
  ...item,
  amount: sideAmount(item, props.side),
  share: props.side === 'expense' ? item.expenseShare : item.incomeShare,
})).sort((a, b) => b.amount - a.amount))
</script>

<template>
  <section aria-label="成员汇总">
    <div v-if="compact" class="flex items-baseline justify-between pt-4">
      <h2 class="receipt-label">成员汇总</h2>
      <span class="machine">支出占比</span>
    </div>
    <template v-else>
      <ReceiptHead :title="`成员${name}对比`" :subtitle="monthPeriodLabel(month)" align="between" />
      <ReceiptRule class="mt-3" variant="perf" />
    </template>
    <button v-for="row in rows" :key="row.ownerKey" type="button"
      class="block w-full pt-3 pb-1 text-left active:bg-paper-sunk"
      @click="ledger.setScope(row.ownerKey)">
      <span class="flex items-baseline gap-2 text-[0.8125rem]">
        <span class="min-w-0 flex-1 truncate" :title="row.label">{{ row.label }}</span>
        <span class="machine shrink-0">{{ row.count }} 笔</span>
        <span class="num shrink-0">{{ formatYuanWithSymbol(row.amount) }}</span>
        <span class="num w-14 shrink-0 text-right text-xs text-ink-soft">{{ formatPercent(row.share) }}</span>
      </span>
      <InkBar class="mt-1.5" :height="compact ? 4 : 6" :value="row.share"
        :label="`${row.label}${name}占比 ${formatPercent(row.share)}`" />
      <span v-if="!compact" class="machine mt-1 block text-right">结余 {{ formatSignedYuan(row.balanceCents) }}</span>
    </button>
  </section>
</template>
