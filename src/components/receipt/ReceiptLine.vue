<script setup lang="ts">
/** 账目明细。金额右对齐，账户与备注在左侧说明行显示；支出支持退款净额与标记。 */
import { computed } from 'vue'
import { formatYuan } from '@/lib/money'
import type { TransactionKind } from '@shared/domain'

const props = withDefaults(
  defineProps<{
    /** 品名（分类名，或「转账」/「退款 · 分类」） */
    title: string
    /** 次级信息：归属 */
    owner?: string | null
    /** 次级信息：账户。转账时是「转出 → 转入」。 */
    account?: string | null
    /** 次级信息：备注 */
    note?: string | null
    /** 无符号金额，单位为整数分，显示符号由 kind 决定。 */
    amountCents: number
    kind: TransactionKind
    /** 支出账目的已退款总额（分） */
    refundedCents?: number
    /** 可选行内小票状态徽章（如「已退 100.00」「已全退」「抵扣 04/28」） */
    badge?: string | null
    /** refund 表示退款日双展示条目，不以收入粗体呈现 */
    variant?: 'transaction' | 'refund'
  }>(),
  {
    refundedCents: 0,
    badge: null,
    variant: 'transaction',
  },
)

const effectiveRefunded = computed(() =>
  props.variant === 'transaction' && props.kind === 'expense'
    ? Math.min(Math.abs(props.amountCents), Math.max(0, props.refundedCents ?? 0))
    : 0,
)

const displayNetCents = computed(() =>
  props.variant === 'transaction' && props.kind === 'expense'
    ? Math.max(0, Math.abs(props.amountCents) - effectiveRefunded.value)
    : Math.abs(props.amountCents),
)

const isFullRefund = computed(
  () => props.variant === 'transaction' && props.kind === 'expense'
    && props.amountCents > 0 && effectiveRefunded.value >= props.amountCents,
)

/** 支出显示净额（全退显示 0.00），收入显示加号，转账不带符号，退款日条目柔和显示加号。 */
const amountText = computed(() => {
  if (props.variant === 'refund') return `+${formatYuan(Math.abs(props.amountCents))}`
  if (props.kind === 'transfer') return formatYuan(Math.abs(props.amountCents))
  if (props.kind === 'expense') {
    return displayNetCents.value === 0 ? '0.00' : `\u2212${formatYuan(displayNetCents.value)}`
  }
  return `+${formatYuan(Math.abs(props.amountCents))}`
})

const amountClass = computed(() => {
  if (props.variant === 'refund') return 'text-ink-soft'
  if (isFullRefund.value) return 'text-ink-faint'
  if (props.kind === 'income') return 'font-medium'
  return ''
})

const statusBadge = computed(() => {
  if (props.badge) return props.badge
  if (effectiveRefunded.value <= 0) return null
  return isFullRefund.value ? '已全退' : `已退 ${formatYuan(effectiveRefunded.value)}`
})

/** 说明行：按归属、账户、备注、原金额排列，忽略空项。 */
const detail = computed(() => {
  const parts: string[] = []
  if (props.owner) parts.push(props.owner)
  if (props.account) parts.push(props.account)
  if (props.note) parts.push(props.note)
  if (effectiveRefunded.value > 0) parts.push(`原 ${formatYuan(Math.abs(props.amountCents))}`)
  return parts.join(' · ')
})
</script>

<template>
  <div class="py-1.5">
    <div class="flex items-baseline gap-2">
      <div class="flex min-w-0 flex-1 items-baseline gap-1.5">
        <span
          class="truncate text-[0.9375rem] leading-snug"
          :class="variant === 'refund' || isFullRefund ? 'text-ink-soft' : ''"
        >
          {{ title }}
        </span>
        <span
          v-if="statusBadge"
          class="shrink-0 border border-rule px-1 py-px font-mono text-[0.625rem] leading-tight text-ink-soft"
        >
          {{ statusBadge }}
        </span>
      </div>
      <span
        class="num shrink-0 text-[0.9375rem] leading-snug"
        :class="amountClass"
      >
        {{ amountText }}
      </span>
    </div>

    <p v-if="detail" class="mt-0.5 truncate text-[0.75rem] leading-snug text-ink-faint">
      {{ detail }}
    </p>
  </div>
</template>
