<script setup lang="ts">
/** 独立订阅管理页：月均/年化汇总、即将扣费/试用提醒、状态筛选与快捷续费记账。 */
import { ArrowLeft, ExternalLink, Plus, Repeat } from '@lucide/vue'
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import ReceiptFoot from '@/components/receipt/ReceiptFoot.vue'
import ReceiptHead from '@/components/receipt/ReceiptHead.vue'
import ReceiptPaper from '@/components/receipt/ReceiptPaper.vue'
import ReceiptRule from '@/components/receipt/ReceiptRule.vue'
import ReceiptTotal from '@/components/receipt/ReceiptTotal.vue'
import ScopeSwitcher from '@/components/ScopeSwitcher.vue'
import SubscriptionSheet from '@/components/SubscriptionSheet.vue'
import { Button } from '@/components/ui/button'
import { formatSubscriptionCountdown, useSubscriptions } from '@/composables/useSubscriptions'
import { openTxnSheetWithDraft } from '@/composables/useTxnSheet'
import { shortDateKey, toDateKey } from '@/lib/date'
import { resolveIcon } from '@/lib/icons'
import { formatYuan } from '@/lib/money'
import { useLedgerStore } from '@/stores/ledger'
import type { SubscriptionDto } from '@shared/contracts'
import { SUBSCRIPTION_CYCLE_SHORT_LABELS, SUBSCRIPTION_STATUS_LABELS } from '@shared/domain'

type FilterKey = 'running' | 'all' | 'active' | 'trial' | 'paused' | 'cancelled'

const router = useRouter()
const ledger = useLedgerStore()
const page = useSubscriptions()

const filter = ref<FilterKey>('running')
const sheetOpen = ref(false)
const editing = ref<SubscriptionDto | null>(null)

const FILTERS: ReadonlyArray<{ key: FilterKey; label: string }> = [
  { key: 'running', label: '在用' },
  { key: 'all', label: '全部' },
  { key: 'active', label: '生效中' },
  { key: 'trial', label: '试用中' },
  { key: 'paused', label: '已暂停' },
  { key: 'cancelled', label: '已取消' },
]

const allScope = computed(() => ledger.currentScope === 'all')
const scopeLabel = computed(() =>
  allScope.value ? '全部视角' : ledger.ownerLabel(ledger.currentScope),
)

const filtered = computed(() => {
  const list = page.items.value
  switch (filter.value) {
    case 'running':
      return list.filter((item) => item.status === 'active' || item.status === 'trial')
    case 'all':
      return list
    default:
      return list.filter((item) => item.status === filter.value)
  }
})

function openSheet(sub: SubscriptionDto | null): void {
  editing.value = sub
  sheetOpen.value = true
}

function afterChange(): void {
  ledger.touch()
  void page.load()
}

function recordOnce(sub: SubscriptionDto): void {
  openTxnSheetWithDraft({
    kind: 'expense',
    amountCents: sub.amountCents,
    categoryId: sub.categoryId,
    accountId: sub.accountId,
    memberId: sub.memberId,
    occurredOn: toDateKey(new Date()),
    note: sub.name,
  })
}

function goBack(): void {
  if (window.history.length > 1) router.back()
  else void router.push({ name: 'overview' })
}

onMounted(() => {
  void ledger.ensure()
})
</script>

<template>
  <div class="px-3 pt-4 pb-6">
    <header class="mb-3 flex items-center justify-between gap-3 px-2">
      <button
        type="button"
        class="counter-ink flex min-h-8 items-center gap-1.5 font-mono text-[0.9375rem] font-medium tracking-[0.06em]"
        @click="goBack"
      >
        <ArrowLeft :size="16" :stroke-width="2" aria-hidden="true" />
        <span>订阅管理</span>
      </button>
      <button
        type="button"
        class="counter-ink flex min-h-8 items-center gap-1 text-[0.8125rem]"
        @click="openSheet(null)"
      >
        <Plus :size="14" :stroke-width="2" aria-hidden="true" />
        <span>添加订阅</span>
      </button>
    </header>

    <ScopeSwitcher />

    <div class="space-y-6">
      <!-- 汇总小票 -->
      <ReceiptPaper>
        <ReceiptHead title="订阅清单" :subtitle="scopeLabel" align="between">
          <template #aside>
            <span v-if="page.summary.value" class="machine">
              {{ page.summary.value.activeCount }} 项生效
              <template v-if="page.summary.value.trialCount > 0">
                · {{ page.summary.value.trialCount }} 项试用
              </template>
            </span>
          </template>
        </ReceiptHead>

        <ReceiptRule class="mt-3" variant="perf" />

        <div v-if="page.error.value" class="py-5">
          <p class="alert text-[0.8125rem]">{{ page.error.value }}</p>
          <Button variant="outline" size="sm" class="mt-3" @click="page.load()">重试</Button>
        </div>

        <p v-else-if="page.initial.value || page.summary.value === null" class="machine py-6 text-center">
          正在加载订阅…
        </p>

        <template v-else>
          <div class="pt-3">
            <ReceiptTotal
              label="月均固定开销"
              :amount-cents="page.summary.value.monthlyTotalCents"
              sign="none"
              variant="reverse"
            />
          </div>

          <dl class="mt-3 space-y-2 text-[0.875rem]">
            <div class="flex items-baseline justify-between gap-3">
              <dt class="text-ink-soft">年化预估</dt>
              <dd class="num text-ink">¥{{ formatYuan(page.summary.value.annualTotalCents) }}</dd>
            </div>
            <div class="flex items-baseline justify-between gap-3">
              <dt class="text-ink-soft">未来 7 天待扣</dt>
              <dd class="num text-ink">¥{{ formatYuan(page.summary.value.upcoming7dCents) }}</dd>
            </div>
            <div class="flex items-baseline justify-between gap-3">
              <dt class="text-ink-soft">未来 30 天待扣</dt>
              <dd class="num text-ink">¥{{ formatYuan(page.summary.value.upcoming30dCents) }}</dd>
            </div>
            <div
              v-if="page.summary.value.trialCount > 0"
              class="flex items-baseline justify-between gap-3"
            >
              <dt class="text-ink-soft">试用转正预估（月均）</dt>
              <dd class="num text-ink-soft">¥{{ formatYuan(page.summary.value.trialMonthlyCents) }}</dd>
            </div>
          </dl>

          <template v-if="allScope && page.summary.value.ownerBreakdown.length > 1">
            <ReceiptRule class="mt-3" variant="solid" />
            <div class="pt-3">
              <p class="receipt-label mb-2">成员分摊（月均）</p>
              <ul class="space-y-1.5 text-[0.8125rem]">
                <li
                  v-for="row in page.summary.value.ownerBreakdown"
                  :key="row.ownerKey"
                  class="flex items-baseline justify-between gap-3"
                >
                  <span class="truncate text-ink-soft">
                    {{ row.label }} · {{ row.count }} 项
                  </span>
                  <span class="num shrink-0 text-ink">
                    ¥{{ formatYuan(row.monthlyCents) }}
                    <span class="text-ink-faint">({{ Math.round(row.share * 100) }}%)</span>
                  </span>
                </li>
              </ul>
            </div>
          </template>
        </template>
      </ReceiptPaper>

      <!-- 即将续费 / 试用到期提醒 -->
      <ReceiptPaper v-if="page.upcoming.value.length > 0" flush>
        <div class="px-5 pt-4">
          <div class="flex items-baseline justify-between gap-3">
            <h2 class="font-mono text-[0.9375rem] font-medium text-ink">即将扣费与到期提醒</h2>
            <span class="machine">{{ page.upcoming.value.length }} 项</span>
          </div>
        </div>

        <div class="px-5 pt-3">
          <ReceiptRule variant="solid" />
        </div>

        <div class="divide-y divide-rule-soft px-5 py-1 pb-4" data-subscription-upcoming>
          <div
            v-for="sub in page.upcoming.value"
            :key="sub.id"
            class="flex items-center justify-between gap-3 py-3"
          >
            <button
              type="button"
              class="flex min-w-0 flex-1 items-center gap-2.5 text-left transition-colors active:bg-paper-sunk"
              @click="openSheet(sub)"
            >
              <component
                :is="resolveIcon(sub.icon)"
                :size="16"
                :stroke-width="1.75"
                class="shrink-0 text-ink"
                aria-hidden="true"
              />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[0.9375rem] font-medium text-ink">
                  {{ sub.name }}
                </span>
                <span class="mt-0.5 block text-[0.75rem]" :class="sub.isOverdueTrial ? 'alert' : 'text-ink-soft'">
                  {{ formatSubscriptionCountdown(sub) }}
                  <template v-if="sub.nextBillingOn"> · {{ shortDateKey(sub.nextBillingOn) }}</template>
                  <template v-if="sub.autoRecord"> · 自动入账</template>
                </span>
              </span>
            </button>

            <div class="flex shrink-0 flex-col items-end gap-1">
              <span class="num text-[0.9375rem] font-medium text-ink">
                ¥{{ formatYuan(sub.amountCents) }}
              </span>
              <button
                v-if="!sub.autoRecord"
                type="button"
                class="machine underline decoration-rule decoration-1 underline-offset-2"
                @click="recordOnce(sub)"
              >
                记一笔
              </button>
            </div>
          </div>
        </div>
      </ReceiptPaper>

      <!-- 订阅列表 -->
      <ReceiptPaper flush>
        <div class="px-5 pt-4">
          <div class="flex items-baseline justify-between gap-3">
            <h2 class="font-mono text-[0.9375rem] font-medium text-ink">全部订阅</h2>
            <span class="machine">{{ filtered.length }} 项</span>
          </div>

          <div class="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="订阅状态筛选">
            <button
              v-for="tab in FILTERS"
              :key="tab.key"
              type="button"
              role="tab"
              :aria-selected="filter === tab.key"
              class="border px-2 py-1 text-[0.75rem] transition-colors"
              :class="
                filter === tab.key
                  ? 'border-ink bg-ink text-paper'
                  : 'border-rule-soft text-ink-soft active:bg-paper-sunk'
              "
              @click="filter = tab.key"
            >
              {{ tab.label }}
            </button>
          </div>
        </div>

        <div class="px-5 pt-3">
          <ReceiptRule variant="solid" />
        </div>

        <div v-if="page.items.value.length === 0 && !page.initial.value" class="px-5 py-6 text-center">
          <Repeat :size="20" :stroke-width="1.5" class="mx-auto text-ink-faint" aria-hidden="true" />
          <p class="mt-2 text-[0.875rem] text-ink-soft">还没有记录任何订阅</p>
          <p class="mt-1 text-[0.75rem] text-ink-faint">
            记录云存储、影音会员、AI 工具等定期扣费，掌握每月固定支出
          </p>
          <Button variant="outline" size="sm" class="mt-4" @click="openSheet(null)">
            <Plus :size="14" aria-hidden="true" />
            添加第一个订阅
          </Button>
        </div>

        <p
          v-else-if="filtered.length === 0 && !page.initial.value"
          class="px-5 py-6 text-center text-[0.8125rem] text-ink-faint"
        >
          当前筛选下暂无订阅
        </p>

        <div v-else class="divide-y divide-rule-soft px-5 py-1 pb-4" data-subscription-list>
          <div v-for="sub in filtered" :key="sub.id" class="py-3">
            <div class="flex items-start gap-3">
              <button
                type="button"
                class="flex min-w-0 flex-1 items-start gap-2.5 text-left transition-colors active:bg-paper-sunk"
                @click="openSheet(sub)"
              >
                <component
                  :is="resolveIcon(sub.icon)"
                  :size="16"
                  :stroke-width="1.6"
                  class="mt-0.5 shrink-0"
                  :class="sub.status === 'active' || sub.status === 'trial' ? 'text-ink-soft' : 'text-ink-faint'"
                  aria-hidden="true"
                />
                <span class="min-w-0 flex-1">
                  <span
                    class="flex items-center gap-1.5 text-[0.9375rem] leading-snug"
                    :class="sub.status === 'active' || sub.status === 'trial' ? 'text-ink' : 'text-ink-faint'"
                  >
                    <span class="truncate">{{ sub.name }}</span>
                    <span
                      v-if="sub.status !== 'active'"
                      class="shrink-0 border border-rule px-1 py-0.5 text-[0.6875rem] leading-none"
                    >
                      {{ SUBSCRIPTION_STATUS_LABELS[sub.status] }}
                    </span>
                    <span
                      v-if="sub.autoRecord && (sub.status === 'active' || sub.status === 'trial')"
                      class="shrink-0 border border-rule-soft px-1 py-0.5 text-[0.6875rem] leading-none text-ink-soft"
                    >
                      自动
                    </span>
                  </span>

                  <span class="machine mt-1 block">
                    {{ SUBSCRIPTION_CYCLE_SHORT_LABELS[sub.billingCycle] }}
                    <template v-if="allScope && ledger.members.length > 0">
                      · {{ ledger.ownerLabel(sub.memberId) || sub.memberName || '共同' }}
                    </template>
                    <template v-if="sub.nextBillingOn">
                      · {{ sub.status === 'trial' ? '到期' : '下次' }} {{ shortDateKey(sub.nextBillingOn) }}
                    </template>
                    <template v-else-if="sub.cancelledOn">
                      · 已于 {{ shortDateKey(sub.cancelledOn) }} 取消
                    </template>
                    <template v-if="sub.accountName"> · {{ sub.accountName }}</template>
                  </span>
                </span>
              </button>

              <div class="flex shrink-0 flex-col items-end gap-1">
                <span
                  class="num text-[0.9375rem]"
                  :class="sub.status === 'active' || sub.status === 'trial' ? 'text-ink' : 'text-ink-faint'"
                >
                  ¥{{ formatYuan(sub.amountCents) }}
                </span>
                <span class="machine">
                  <template v-if="sub.billingCycle !== 'monthly'">
                    月均 ¥{{ formatYuan(sub.monthlyCents) }}
                  </template>
                  <template v-else-if="formatSubscriptionCountdown(sub)">
                    {{ formatSubscriptionCountdown(sub) }}
                  </template>
                </span>
              </div>
            </div>

            <div
              v-if="(!sub.autoRecord && (sub.status === 'active' || sub.status === 'trial')) || sub.url"
              class="mt-2 flex items-center justify-end gap-3"
            >
              <a
                v-if="sub.url"
                :href="sub.url"
                target="_blank"
                rel="noopener noreferrer"
                class="machine inline-flex items-center gap-1 underline decoration-rule decoration-1 underline-offset-2"
              >
                管理页
                <ExternalLink :size="11" aria-hidden="true" />
              </a>
              <button
                v-if="!sub.autoRecord && (sub.status === 'active' || sub.status === 'trial')"
                type="button"
                class="machine underline decoration-rule decoration-1 underline-offset-2"
                @click="recordOnce(sub)"
              >
                记一笔续费
              </button>
            </div>
          </div>
        </div>

        <div class="px-5 pt-2 pb-4">
          <ReceiptFoot
            code="SUBSCRIPTIONS"
            greeting="固定开销，心中有数"
            :lines="['暂停与已取消订阅不计入月均开销']"
          />
        </div>
      </ReceiptPaper>
    </div>

    <SubscriptionSheet
      v-model:open="sheetOpen"
      :subscription="editing"
      @saved="afterChange"
      @deleted="afterChange"
    />
  </div>
</template>
