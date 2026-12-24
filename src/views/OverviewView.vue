<script setup lang="ts">
/** 月度概览。支出为负、收入为正，黑底白字突出结余。 */
import { Gamepad2 } from '@lucide/vue'
import { computed, inject, onMounted, ref, watch } from 'vue'
import { routerKey } from 'vue-router'
import MemberStats from '@/components/stats/MemberStats.vue'
import ReceiptFoot from '@/components/receipt/ReceiptFoot.vue'
import ReceiptHead from '@/components/receipt/ReceiptHead.vue'
import ReceiptLine from '@/components/receipt/ReceiptLine.vue'
import BudgetReceipt from '@/components/BudgetReceipt.vue'
import SubscriptionReceipt from '@/components/SubscriptionReceipt.vue'
import ReceiptPaper from '@/components/receipt/ReceiptPaper.vue'
import ReceiptRule from '@/components/receipt/ReceiptRule.vue'
import ReceiptTotal from '@/components/receipt/ReceiptTotal.vue'
import ScopeSwitcher from '@/components/ScopeSwitcher.vue'
import MonthSwitcher from '@/components/MonthSwitcher.vue'
import ThemeCampaignBanner from '@/components/ThemeCampaignBanner.vue'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { openTxnSheetForEdit } from '@/composables/useTxnSheet'
import type { SummaryResponse } from '@shared/contracts'
import { readCache } from '@/lib/resource-cache'
import { useResource } from '@/composables/useResource'
import { useActiveGuard } from '@/composables/useActiveGuard'
import { receiptCode, toMonthKey } from '@/lib/date'
import { formatYuan, formatYuanWithSymbol } from '@/lib/money'
import { queries } from '@/lib/queries'
import { useLedgerStore } from '@/stores/ledger'

const router = inject(routerKey, null)
const ledger = useLedgerStore()

function openGames(): void {
  void router?.push({ name: 'games' })
}

const month = ref(toMonthKey(new Date()))

/** 票面上列出的最近几笔。概览要回答的是「这个月怎么样」，不是流水全貌。 */
const RECENT = 5

/** 月份与响应绑定，防止切换月份时展示旧月数据。 */
const page = useResource(
  async () => {
    const requested = month.value
    const scope = ledger.currentScope
    const summary = await queries.summary(requested, RECENT, scope)
    return { month: requested, scope, summary }
  },
  // 缓存键包含月份与最近账目数量。
  () => `summary:${month.value}:${RECENT}:${ledger.currentScope}`,
)

const current = computed(() => {
  const data = page.data.value
  if (data?.month === month.value && data.scope === ledger.currentScope) return data
  // 升级前的概览缓存只有总账，首次加载时可沿用，不能带入成员视角。
  if (page.initial.value && ledger.currentScope === 'all') {
    const legacy = readCache<{ month: string; summary: SummaryResponse }>(`summary:${month.value}:${RECENT}`)
    if (legacy?.month === month.value) return legacy
  }
  return null
})

const loadingCurrent = computed(() => current.value === null && page.error.value === null)

const summary = computed(() => current.value?.summary ?? null)
const totals = computed(() => summary.value?.totals ?? null)
const recent = computed(() => summary.value?.recent ?? [])

/** 已经是本月时，抬头不写「本月」二字 —— 票头写的是这张票覆盖的期间 */
const isCurrentMonth = computed(() => month.value === toMonthKey(new Date()))

const year = computed(() => Number(month.value.slice(0, 4)))
const monthNumber = computed(() => Number(month.value.slice(5, 7)))

/** 票头副标题：2026 年 10 月 月结单 */
const all = computed(() => ledger.currentScope === 'all')
const scopeName = computed(() => all.value ? '全部' : ledger.ownerLabel(ledger.currentScope))
const netWorth = computed(() => ledger.netWorthForScope(ledger.currentScope))
const subtitle = computed(() =>
  `${year.value} 年 ${monthNumber.value} 月${all.value ? '' : ' · ' + scopeName.value}`,
)

/** 账单编号由月份生成，保证同一月份的编号与条码稳定。 */
const code = computed(() => `月结单 NO.${receiptCode(month.value)}`)

const averageLabel = computed(() => {
  const cents = summary.value?.averageDailyExpenseCents
  if (cents === undefined) return null
  // 一笔都没有时它没有分母，「日均支出 0.00」会被读成一个算出来的结果
  if (summary.value?.totals.count === 0) return null
  return formatYuan(cents)
})

/** 零不加号：「−0.00」与「+0.00」都是零，而负零看起来像算错了。 */
function signedYuan(cents: number, sign: string): string {
  return (cents === 0 ? '' : sign) + formatYuan(cents)
}

/** 页脚的机器信息行 */
const footLines = computed(() => {
  if (totals.value === null) return []
  const lines = [
    isCurrentMonth.value ? `本月共 ${totals.value.count} 笔` : `共 ${totals.value.count} 笔`,
  ]
  if (averageLabel.value !== null) lines.push(`日均支出 ${averageLabel.value}`)
  return lines
})

const { runWhenActive } = useActiveGuard()

function reload(): void {
  runWhenActive(() => { void page.load() })
}

watch([month, () => ledger.currentScope, () => ledger.revision], reload, { immediate: true })

/** 净资产依赖账户数据，进入概览时须确保已加载。 */
onMounted(() => {
  void ledger.ensure()
})
</script>

<template>
  <div class="px-3 pt-4 pb-6">
    <div class="mb-3 flex items-center justify-between px-2">
      <div class="flex items-center gap-3">
        <span class="machine counter-ink-soft">{{ isCurrentMonth ? '本月' : '历史' }}</span>
        <button
          type="button"
          class="machine counter-ink-soft inline-flex items-center gap-1 underline decoration-rule decoration-1 underline-offset-2 transition-colors hover:text-ink"
          @click="openGames"
        >
          <Gamepad2 :size="13" :stroke-width="1.8" aria-hidden="true" />
          <span>小游戏</span>
        </button>
      </div>
      <MonthSwitcher v-model="month" />
    </div>

    <ScopeSwitcher />
    <ThemeCampaignBanner />
    <button v-if="ledger.activeMembers.length <= 1 && ledger.currentScope !== 'all'" type="button"
      class="machine counter-ink-soft mx-2 mb-3 py-1 underline" @click="ledger.setScope('all')">
      {{ ledger.ownerLabel(ledger.currentScope) }} · 返回全部
    </button>

    <ReceiptPaper :key="month">
      <ReceiptHead title="拾贝记账" :subtitle="subtitle" :code="code" />

      <div class="mt-4">
        <ReceiptRule variant="perf" />
      </div>

      <!-- 加载中：用与真实版面同形的骨架，加载完成后整页不会跳动 -->
      <template v-if="loadingCurrent">
        <div class="space-y-2 py-4" aria-busy="true">
          <div class="flex justify-between gap-3">
            <Skeleton class="h-4 w-10" />
            <Skeleton class="h-4 w-24" />
          </div>
          <div class="flex justify-between gap-3">
            <Skeleton class="h-4 w-10" />
            <Skeleton class="h-4 w-28" />
          </div>
        </div>
        <ReceiptRule variant="double" />
        <div class="py-3">
          <Skeleton class="h-7 w-full" />
        </div>
        <span class="sr-only">正在加载概览</span>
      </template>

      <div v-else-if="page.error.value" class="py-5">
        <p class="text-[0.8125rem] leading-relaxed text-ink">{{ page.error.value }}</p>
        <Button variant="outline" size="sm" class="mt-3" @click="reload">重试</Button>
      </div>

      <template v-else-if="totals">
        <!-- 支出为负、收入为正：两行加起来正好是下面的结余 -->
        <div class="py-3">
          <div class="flex items-baseline justify-between gap-3">
            <span class="text-[0.9375rem]">支出</span>
            <span class="num text-[0.9375rem]">{{ signedYuan(totals.expenseCents, '\u2212') }}</span>
          </div>
          <div class="mt-2 flex items-baseline justify-between gap-3">
            <span class="text-[0.9375rem]">收入</span>
            <span class="num text-[0.9375rem] font-medium">
              {{ signedYuan(totals.incomeCents, '+') }}
            </span>
          </div>
        </div>

        <ReceiptRule variant="double" />

        <div class="pt-3">
          <ReceiptTotal
            label="结余"
            :amount-cents="totals.balanceCents"
            :sign="totals.balanceCents < 0 ? 'expense' : 'none'"
            variant="reverse"
          />
        </div>

        <MemberStats v-if="all && summary?.ownerBreakdown?.length" compact
          :month="month" :items="summary.ownerBreakdown" side="expense" />

        <div class="pt-4">
          <ReceiptRule variant="perf" />
        </div>

        <!-- 最近几笔 -->
        <div class="pt-3">
          <p class="receipt-label text-center">最近几笔</p>
        </div>

        <p v-if="recent.length === 0" class="py-5 text-center text-[0.8125rem] text-ink-faint">
          暂无账目
        </p>

        <div v-else class="pt-1">
          <button
            v-for="transaction in recent"
            :key="transaction.id"
            type="button"
            class="block w-full text-left transition-colors active:bg-paper-sunk"
            @click="openTxnSheetForEdit(transaction)"
          >
            <ReceiptLine
              :title="transaction.kind === 'transfer' ? '转账' : (transaction.categoryName ?? '未分类')"
              :owner="all ? ledger.ownerLabel(transaction.memberId) || transaction.memberName : null"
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
        </div>

        <BudgetReceipt v-if="all" :month="month" />
        <SubscriptionReceipt />

        <div
          v-if="netWorth !== 0"
          class="flex items-baseline justify-between pt-3"
        >
          <span class="machine">{{ scopeName }}账户净资产</span>
          <span class="num text-[0.8125rem] text-ink-soft">
            {{ formatYuanWithSymbol(netWorth) }}
          </span>
        </div>
      </template>

      <div class="pt-4">
        <ReceiptFoot :code="receiptCode(month)" :lines="footLines" />
      </div>
    </ReceiptPaper>
  </div>
</template>
