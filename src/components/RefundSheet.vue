<script setup lang="ts">
/** 退款管理面板：支持单笔支出的全额退款、多次部分退款、修改与撤销。 */
import { RotateCcw, Trash2 } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import AccountPicker from '@/components/AccountPicker.vue'
import DateField from '@/components/DateField.vue'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { useRefundSheet } from '@/composables/useTxnSheet'
import { ApiError } from '@/lib/api'
import { toDateKey } from '@/lib/date'
import { centsToInputValue, formatYuan, parseYuanToCents, sanitizeAmountInput } from '@/lib/money'
import { online } from '@/lib/offline'
import { queries } from '@/lib/queries'
import { useLedgerStore } from '@/stores/ledger'
import type { TransactionRefundDto } from '@shared/contracts'
import { netAmountCentsOf, refundableCentsOf, refundedCentsOf } from '@shared/refunds'

const { open, target, focusRefundId, syncTarget } = useRefundSheet()
const ledger = useLedgerStore()

const editingRefundId = ref<string | null>(null)
const amountInput = ref('')
const occurredOn = ref(toDateKey(new Date()))
const accountId = ref<string | null>(null)
const note = ref('')

const saving = ref(false)
const accountPickerOpen = ref(false)
const confirmingDelete = ref(false)

const refunds = computed<TransactionRefundDto[]>(() => target.value?.refunds ?? [])
const refundedCents = computed(() => (target.value ? refundedCentsOf(target.value) : 0))
const remainingCents = computed(() => (target.value ? refundableCentsOf(target.value) : 0))
const netCents = computed(() => (target.value ? netAmountCentsOf(target.value) : 0))

const editingRefund = computed(() =>
  editingRefundId.value ? (refunds.value.find((item) => item.id === editingRefundId.value) ?? null) : null,
)

/** 当前表单允许输入的最大退款金额（编辑态包含本笔原有金额）。 */
const maxAllowedCents = computed(() =>
  remainingCents.value + (editingRefund.value?.amountCents ?? 0),
)

const amountCents = computed(() => parseYuanToCents(amountInput.value) ?? 0)
const exceedsLimit = computed(() => amountCents.value > maxAllowedCents.value)

const orderTitle = computed(() => {
  const txn = target.value
  if (!txn) return ''
  if (txn.parentCategoryName && txn.categoryName) return `${txn.parentCategoryName} › ${txn.categoryName}`
  return txn.categoryName ?? '未分类'
})

const accountName = computed(() => {
  if (accountId.value === null) return null
  return (
    ledger.accountById.get(accountId.value)?.name
    ?? editingRefund.value?.accountName
    ?? target.value?.accountName
    ?? null
  )
})

const showForm = computed(() => editingRefund.value !== null || remainingCents.value > 0)

const canSubmit = computed(() => {
  if (!target.value || saving.value || !online.value) return false
  if (amountCents.value <= 0 || exceedsLimit.value) return false
  return true
})

function resetForCreate(): void {
  editingRefundId.value = null
  amountInput.value = ''
  occurredOn.value = toDateKey(new Date())
  accountId.value = target.value?.accountId ?? null
  note.value = ''
}

function selectRefundForEdit(refund: TransactionRefundDto): void {
  editingRefundId.value = refund.id
  amountInput.value = centsToInputValue(refund.amountCents)
  occurredOn.value = refund.occurredOn
  accountId.value = refund.accountId
  note.value = refund.note
}

function fillRemaining(): void {
  if (maxAllowedCents.value <= 0) return
  amountInput.value = centsToInputValue(maxAllowedCents.value)
}

function onAmountInput(event: Event): void {
  const input = event.target as HTMLInputElement
  const normalized = sanitizeAmountInput(input.value)
  const value = normalized.startsWith('.') ? `0${normalized}` : normalized
  amountInput.value = value
  if (input.value !== value) input.value = value
}

watch(open, (isOpen) => {
  if (!isOpen) {
    accountPickerOpen.value = false
    confirmingDelete.value = false
    editingRefundId.value = null
    return
  }

  void ledger.ensure()

  const focused = focusRefundId.value
    ? (refunds.value.find((item) => item.id === focusRefundId.value) ?? null)
    : null
  if (focused) selectRefundForEdit(focused)
  else resetForCreate()
})

async function afterRefundMutation(updated: typeof target.value): Promise<void> {
  if (updated) syncTarget(updated)
  await ledger.refresh()
  ledger.touch()
}

async function submit(): Promise<void> {
  const txn = target.value
  if (!txn || !canSubmit.value) return

  saving.value = true
  try {
    if (editingRefund.value) {
      const res = await queries.updateRefund(txn.id, editingRefund.value.id, {
        amountCents: amountCents.value,
        occurredOn: occurredOn.value,
        accountId: accountId.value,
        note: note.value.trim(),
      })
      await afterRefundMutation(res.transaction)
      toast.success('已修改退款')
      resetForCreate()
    } else {
      const res = await queries.createRefund(txn.id, {
        amountCents: amountCents.value,
        occurredOn: occurredOn.value,
        accountId: accountId.value,
        note: note.value.trim(),
      })
      await afterRefundMutation(res.transaction)
      toast.success(refundableCentsOf(res.transaction) === 0 ? '已全额退款' : '已记录退款')
      resetForCreate()
    }
  } catch (err) {
    toast.error(err instanceof ApiError ? err.message : '退款保存失败，请稍后重试。')
  } finally {
    saving.value = false
  }
}

async function removeRefund(): Promise<void> {
  const txn = target.value
  const current = editingRefund.value
  if (!txn || !current || saving.value) return

  saving.value = true
  try {
    const res = await queries.deleteRefund(txn.id, current.id)
    confirmingDelete.value = false
    await afterRefundMutation(res.transaction)
    toast.success('已撤销退款')
    resetForCreate()
  } catch (err) {
    toast.error(err instanceof ApiError ? err.message : '撤销退款失败，请稍后重试。')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Sheet :open="open" @update:open="open = $event">
    <SheetContent
      side="bottom"
      class="flex max-h-[88dvh] flex-col gap-0 p-0 pb-[env(safe-area-inset-bottom)]"
    >
      <SheetHeader class="border-b border-rule-soft px-5 pt-4 pb-3 pr-14 text-left">
        <SheetTitle class="flex items-center gap-1.5 font-mono text-[0.9375rem] font-medium text-ink">
          <RotateCcw :size="15" :stroke-width="2" aria-hidden="true" />
          <span>退款管理</span>
        </SheetTitle>
        <SheetDescription class="truncate text-[0.75rem] text-ink-soft">
          {{ orderTitle }} · {{ target?.occurredOn }}
          <template v-if="target?.note"> · {{ target.note }}</template>
        </SheetDescription>
      </SheetHeader>

      <div v-if="target" class="flex-1 overflow-y-auto">
        <!-- 原订单退款进度条 -->
        <dl class="grid grid-cols-3 border-b border-rule-soft bg-paper-sunk/40 px-5 py-3">
          <div>
            <dt class="receipt-label">原支出</dt>
            <dd class="num mt-1 text-[0.9375rem] text-ink">{{ formatYuan(target.amountCents) }}</dd>
          </div>
          <div class="text-center">
            <dt class="receipt-label">已退款</dt>
            <dd class="num mt-1 text-[0.9375rem] text-ink">{{ formatYuan(refundedCents) }}</dd>
          </div>
          <div class="text-right">
            <dt class="receipt-label">实付净额</dt>
            <dd class="num mt-1 text-[0.9375rem] font-medium text-ink">{{ formatYuan(netCents) }}</dd>
          </div>
        </dl>

        <!-- 已有退款明细 -->
        <section v-if="refunds.length > 0" class="border-b border-rule-soft px-5 py-3">
          <div class="flex items-center justify-between">
            <span class="receipt-label">退款明细（{{ refunds.length }} 笔）</span>
            <button
              v-if="editingRefund && remainingCents > 0"
              type="button"
              class="machine text-ink underline underline-offset-2"
              @click="resetForCreate"
            >
              改为新增退款
            </button>
          </div>

          <ul class="mt-2 space-y-1.5">
            <li v-for="item in refunds" :key="item.id">
              <button
                type="button"
                class="flex w-full items-baseline justify-between gap-3 border px-3 py-2 text-left transition-colors"
                :class="
                  editingRefundId === item.id
                    ? 'border-ink bg-paper-sunk'
                    : 'border-rule-soft active:bg-paper-sunk'
                "
                @click="selectRefundForEdit(item)"
              >
                <div class="min-w-0 flex-1">
                  <p class="truncate text-[0.8125rem] text-ink">
                    <span>{{ item.occurredOn }}</span>
                    <span v-if="item.accountName" class="text-ink-soft"> · {{ item.accountName }}</span>
                  </p>
                  <p v-if="item.note" class="mt-0.5 truncate text-[0.75rem] text-ink-faint">
                    {{ item.note }}
                  </p>
                </div>
                <span class="num shrink-0 text-[0.875rem] text-ink">+{{ formatYuan(item.amountCents) }}</span>
              </button>
            </li>
          </ul>
        </section>

        <!-- 新增 / 编辑退款表单 -->
        <section v-if="showForm" class="px-5 py-4">
          <div class="flex items-center justify-between gap-2">
            <span class="receipt-label">
              {{ editingRefund ? '修改这笔退款' : '新增退款' }}
            </span>
            <button
              v-if="!editingRefund && remainingCents > 0"
              type="button"
              class="machine border border-ink px-2 py-0.5 text-[0.75rem] text-ink transition-colors active:bg-ink active:text-paper"
              @click="fillRemaining"
            >
              {{ refundedCents === 0 ? '全额退款' : `退剩余 ${formatYuan(remainingCents)}` }}
            </button>
          </div>

          <div class="mt-3 flex items-baseline justify-between gap-3 border-b border-rule-soft pb-2">
            <span class="text-[0.875rem] text-ink-soft">退款金额</span>
            <input
              type="text"
              inputmode="decimal"
              autocomplete="off"
              placeholder="0.00"
              aria-label="退款金额（元）"
              :value="amountInput"
              class="num w-40 bg-transparent text-right text-[1.5rem] leading-none font-medium text-ink placeholder:text-ink-faint focus-visible:outline-none"
              @input="onAmountInput"
              @keydown.enter="submit"
            />
          </div>

          <p v-if="exceedsLimit" class="mt-1.5 text-[0.75rem] text-destructive">
            超出可退金额上限（最多可退 ¥{{ formatYuan(maxAllowedCents) }}）
          </p>
          <p v-else class="mt-1.5 text-[0.75rem] text-ink-faint">
            最多可退 ¥{{ formatYuan(maxAllowedCents) }}，退款将抵扣原支出并退回所选账户
          </p>

          <div class="mt-3 grid grid-cols-2 border-y border-rule-soft">
            <button
              type="button"
              class="border-r border-rule-soft py-2.5 pr-3 text-left transition-colors active:bg-paper-sunk"
              @click="accountPickerOpen = true"
            >
              <span class="receipt-label block">入账账户</span>
              <span
                class="mt-1 block truncate text-[0.875rem] leading-snug"
                :class="accountName ? 'text-ink' : 'text-ink-faint'"
              >
                {{ accountName ?? '未选择' }}
              </span>
            </button>

            <div class="py-2.5 pl-3">
              <span class="receipt-label block">退款日期</span>
              <div class="mt-1">
                <DateField v-model="occurredOn" />
              </div>
            </div>
          </div>

          <input
            v-model="note"
            type="text"
            maxlength="120"
            placeholder="退款备注（选填，如退货、补差价）"
            aria-label="退款备注"
            class="mt-2 w-full bg-transparent py-2 text-[0.875rem] text-ink placeholder:text-ink-faint focus-visible:shadow-[inset_0_-2px_0_var(--ink)] focus-visible:outline-none"
            @keydown.enter="submit"
          />

          <p v-if="!online" class="mt-2 text-[0.75rem] text-ink-soft">
            当前离线，联网后才能新增、修改或撤销退款。
          </p>
        </section>

        <p v-else class="px-5 py-6 text-center text-[0.8125rem] text-ink-soft">
          该笔支出已全额退款，点击上方退款记录可修改或撤销。
        </p>
      </div>

      <div v-if="showForm" class="flex items-center gap-2 border-t border-ink px-5 py-3">
        <Button
          v-if="editingRefund"
          variant="ghost"
          size="icon"
          class="shrink-0 text-ink"
          aria-label="删除这笔退款"
          :disabled="saving || !online"
          @click="confirmingDelete = true"
        >
          <Trash2 :size="18" :stroke-width="1.75" aria-hidden="true" />
        </Button>

        <Button class="flex-1" size="lg" :disabled="!canSubmit" @click="submit">
          {{ saving ? '正在保存' : editingRefund ? '保存退款修改' : '确认退款' }}
        </Button>
      </div>
    </SheetContent>
  </Sheet>

  <AccountPicker
    v-model:open="accountPickerOpen"
    title="选择退款入账账户"
    :selected-id="accountId"
    @select="accountId = $event"
  />

  <Dialog v-model:open="confirmingDelete">
    <DialogContent class="max-w-[20rem]">
      <DialogHeader>
        <DialogTitle class="font-mono font-medium">撤销这笔退款？</DialogTitle>
        <DialogDescription class="text-[0.875rem] leading-relaxed text-ink-soft">
          撤销后将恢复原支出的净额，并从退款入账账户扣回对应余额。
        </DialogDescription>
      </DialogHeader>
      <DialogFooter class="flex-row justify-end gap-2">
        <Button variant="outline" @click="confirmingDelete = false">取消</Button>
        <Button variant="destructive" :disabled="saving" @click="removeRefund">撤销</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
