<script setup lang="ts">
/** 每日账单。合计须响应分组数据更新，支出与收入分开显示，支持退款日双展示。 */
import { computed } from 'vue'
import ReceiptHead from '@/components/receipt/ReceiptHead.vue'
import ReceiptLine from '@/components/receipt/ReceiptLine.vue'
import ReceiptPaper from '@/components/receipt/ReceiptPaper.vue'
import ReceiptRule from '@/components/receipt/ReceiptRule.vue'
import ReceiptTotal from '@/components/receipt/ReceiptTotal.vue'
import { weekdayOfDateKey } from '@/lib/date'
import type { DayGroupDto, DayRefundDto, TransactionDto } from '@shared/contracts'

const props = defineProps<{ group: DayGroupDto; showOwner?: boolean }>()

const emit = defineEmits<{
  (e: 'pick', transaction: TransactionDto): void
  (e: 'pickRefund', refund: DayRefundDto): void
}>()

/** 票头：10月11日 周三 */
const title = computed(() => {
  const [, month, day] = props.group.date.split('-')
  return `${Number(month)}月${Number(day)}日 周${weekdayOfDateKey(props.group.date)}`
})

/** 单号使用完整年月日，同一天的小票保持同一个编号。 */
const code = computed(() => `NO.${props.group.date.replaceAll('-', '')}`)

const dayExpense = computed(() => props.group.expenseCents)
const dayIncome = computed(() => props.group.incomeCents)
const refundItems = computed(() => props.group.refundItems ?? [])

/** 当日无有效收支时的说明文案，区分纯转账、纯退款与已全退支出。 */
const zeroTotalCaption = computed(() => {
  const hasTransfers = props.group.items.some((item) => item.kind === 'transfer')
  const hasExpenses = props.group.items.some((item) => item.kind === 'expense')
  const hasRefundEntries = refundItems.value.length > 0
  if (hasExpenses) return '本日支出已全额退款'
  if (hasTransfers && hasRefundEntries) return '本日只有转账与退款，不计入当日收支'
  if (hasRefundEntries) return '本日只有退款，已抵扣原账单支出'
  return '本日只有转账，不计入收支'
})

function shortMonthDay(dateKey: string): string {
  const [, month, day] = dateKey.split('-')
  return `${month}/${day}`
}
</script>

<template>
  <ReceiptPaper flush>
    <div class="px-5 pt-4">
      <ReceiptHead align="between" :title="title" :code="code" />
    </div>

    <div class="px-5 pt-3">
      <ReceiptRule variant="solid" />
    </div>

    <div class="px-5 py-2">
      <button
        v-for="transaction in group.items"
        :key="transaction.id"
        v-memo="[
          transaction.amountCents,
          transaction.refundedCents,
          transaction.kind,
          transaction.categoryName,
          transaction.accountName,
          transaction.toAccountName,
          transaction.memberId,
          transaction.memberName,
          transaction.note,
          showOwner,
        ]"
        type="button"
        class="block w-full text-left transition-colors active:bg-paper-sunk"
        @click="emit('pick', transaction)"
      >
        <ReceiptLine
          :title="transaction.kind === 'transfer' ? '转账' : (transaction.categoryName ?? '未分类')"
          :owner="showOwner ? (transaction.memberId === null ? '共同' : transaction.memberName) : null"
          :account="
            transaction.kind === 'transfer'
              ? `${transaction.accountName ?? '—'} → ${transaction.toAccountName ?? '—'}`
              : transaction.accountName
          "
          :note="transaction.note || null"
          :amount-cents="transaction.amountCents"
          :refunded-cents="transaction.refundedCents"
          :kind="transaction.kind"
        />
      </button>

      <div v-if="group.items.length > 0 && refundItems.length > 0" class="my-1 border-t border-dashed border-rule-soft" />

      <button
        v-for="refund in refundItems"
        :key="`refund-${refund.id}`"
        v-memo="[
          refund.amountCents,
          refund.occurredOn,
          refund.transactionOccurredOn,
          refund.categoryName,
          refund.accountName,
          refund.memberId,
          refund.memberName,
          refund.note,
          refund.transactionNote,
          showOwner,
        ]"
        type="button"
        class="block w-full text-left transition-colors active:bg-paper-sunk"
        @click="emit('pickRefund', refund)"
      >
        <ReceiptLine
          variant="refund"
          :title="`退款 · ${refund.categoryName ?? '未分类'}`"
          :badge="`抵扣 ${shortMonthDay(refund.transactionOccurredOn)}`"
          :owner="showOwner ? (refund.memberId === null ? '共同' : refund.memberName) : null"
          :account="refund.accountName"
          :note="refund.note || refund.transactionNote || null"
          :amount-cents="refund.amountCents"
          kind="income"
        />
      </button>
    </div>

    <div class="px-5">
      <template v-if="!group.partial">
        <ReceiptRule variant="double" />
        <div class="pt-3">
          <!-- 一天里既有支出又有收入时两行分开列，因为它们本来就是两笔不同的加总。 -->
          <template v-if="dayIncome > 0 && dayExpense > 0">
            <ReceiptTotal label="当日支出" :amount-cents="dayExpense" sign="expense" />
            <div class="mt-1.5">
              <ReceiptTotal label="当日收入" :amount-cents="dayIncome" sign="income" />
            </div>
          </template>

          <ReceiptTotal v-else-if="dayIncome > 0" label="当日合计" :amount-cents="dayIncome" sign="income" />

          <ReceiptTotal v-else-if="dayExpense > 0" label="当日合计" :amount-cents="dayExpense" sign="expense" />

          <!-- 仅有转账、纯退款或全额退款时合计为零，不显示收支符号。 -->
          <template v-else>
            <ReceiptTotal label="当日合计" :amount-cents="0" sign="none" />
            <p class="mt-1.5 text-right text-[0.75rem] leading-snug text-ink-faint">
              {{ zeroTotalCaption }}
            </p>
          </template>
        </div>
      </template>

      <p v-else class="pt-3 pb-1 text-[0.75rem] leading-relaxed text-ink-faint">
        当天记录未加载完整，暂不显示合计。
      </p>
    </div>

    <div class="h-4"></div>
  </ReceiptPaper>
</template>
