<script setup lang="ts">
/** 账目编辑面板，金额、分类、账户与日期分栏显示。 */
import { ChevronRight, RotateCcw, Trash2 } from '@lucide/vue'
import OwnerPicker from '@/components/OwnerPicker.vue'
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import AccountPicker from '@/components/AccountPicker.vue'
import CategoryPicker from '@/components/CategoryPicker.vue'
import DateField from '@/components/DateField.vue'
import NumberPad from '@/components/NumberPad.vue'
import SegmentedControl from '@/components/SegmentedControl.vue'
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
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { online } from '@/lib/offline'
import { vAmountChange } from '@/lib/motion'
import { toDateKey } from '@/lib/date'
import { centsToInputValue, formatYuan, parseYuanToCents, sanitizeAmountInput } from '@/lib/money'
import { queries } from '@/lib/queries'
import { openRefundSheet, useTxnSheet } from '@/composables/useTxnSheet'
import { useLedgerStore } from '@/stores/ledger'
import type { TransactionKind } from '@shared/domain'
import { hasRefunds, isFullyRefunded, netAmountCentsOf, refundedCentsOf } from '@shared/refunds'

const { open, editing, draft } = useTxnSheet()
const ledger = useLedgerStore()

const kind = ref<TransactionKind>('expense')
const memberId = ref<string | null>(null)
const ownerTouched = ref(false)
const deviceDefault = computed(() => ledger.deviceMemberId ?? ledger.activeMembers[0]?.id ?? null)

function inferOwner() {
  if (ownerTouched.value || editing.value) return
  const account = accountId.value ? ledger.accountById.get(accountId.value) : null
  const category = kind.value === 'expense' ? selectedCategory.value : null
  const parent = category?.parentId ? ledger.categoryById.get(category.parentId) : null
  if (account?.ownerKind === 'shared' || category?.defaultShared || parent?.defaultShared) memberId.value = null
  else if (account?.ownerKind === 'member' && ledger.activeMembers.some((m) => m.id === account.memberId)) {
    memberId.value = account.memberId
  } else memberId.value = deviceDefault.value
}

function pickOwner(id: string | null) {
  ownerTouched.value = true
  memberId.value = id
}

const amountInput = ref('')
const amountPristine = ref(false)
const categoryId = ref<string | null>(null)
const accountId = ref<string | null>(null)
const toAccountId = ref<string | null>(null)
const draftCategoryByKind: Record<'expense' | 'income', string | null> = { expense: null, income: null }
let draftToAccountId: string | null = null
const occurredOn = ref(toDateKey(new Date()))
const note = ref('')

const saving = ref(false)
const confirmingDelete = ref(false)
const blockedDialogOpen = ref(false)

const categoryPickerOpen = ref(false)
const accountPickerOpen = ref(false)
const transferPickerOpen = ref(false)

const KINDS: { value: TransactionKind; label: string }[] = [
  { value: 'expense', label: '支出' },
  { value: 'income', label: '收入' },
  { value: 'transfer', label: '转账' },
]

/** 缓存上次使用的账户；账户不可用时回退到首个可选账户。 */
const LAST_ACCOUNT_KEY = 'shibei:last-account'

function readLastAccountId(): string | null {
  try {
    const stored = localStorage.getItem(LAST_ACCOUNT_KEY)
    if (stored === null) return null
    return ledger.activeAccounts.some((account) => account.id === stored) ? stored : null
  } catch {
    // 存储不可用时不影响记账。
    return null
  }
}

function rememberAccountId(id: string): void {
  try {
    localStorage.setItem(LAST_ACCOUNT_KEY, id)
  } catch {
    /* 同上 */
  }
}

// 打开时初始化

watch(open, (isOpen, _, onCleanup) => {
  // 子面板是平级节点，关闭主面板时须同步关闭，避免残留。
  if (!isOpen) {
    draft.value = null
    categoryPickerOpen.value = false
    accountPickerOpen.value = false
    transferPickerOpen.value = false
    confirmingDelete.value = false
    blockedDialogOpen.value = false
    return
  }

  window.addEventListener('keydown', onAmountKeydown)
  onCleanup(() => window.removeEventListener('keydown', onAmountKeydown))

  draftCategoryByKind.expense = editing.value?.kind === 'expense' ? editing.value.categoryId : null
  draftCategoryByKind.income = editing.value?.kind === 'income' ? editing.value.categoryId : null
  draftToAccountId = editing.value?.kind === 'transfer' ? editing.value.toAccountId : null
  ownerTouched.value = false
  memberId.value = editing.value ? editing.value.memberId : deviceDefault.value
  if (editing.value) {
    const txn = editing.value
    kind.value = txn.kind
    amountInput.value = centsToInputValue(txn.amountCents)
    amountPristine.value = true
    categoryId.value = txn.categoryId
    accountId.value = txn.accountId
    toAccountId.value = txn.toAccountId
    occurredOn.value = txn.occurredOn
    note.value = txn.note
    void ledger.ensure()
    return
  }

  const prefill = draft.value
  kind.value = prefill?.kind ?? 'expense'
  amountInput.value = prefill?.amountCents ? centsToInputValue(prefill.amountCents) : ''
  amountPristine.value = Boolean(prefill?.amountCents)
  categoryId.value = prefill?.categoryId ?? null
  toAccountId.value = null
  occurredOn.value = prefill?.occurredOn ?? toDateKey(new Date())
  note.value = prefill?.note ?? ''
  if (prefill && 'memberId' in prefill) {
    memberId.value = prefill.memberId ?? null
    ownerTouched.value = true
  }

  // 先取一次。数据已经加载好时它就是同步可用的，界面不会闪一下「未选择」。
  accountId.value = prefill?.accountId ?? readLastAccountId() ?? ledger.activeAccounts[0]?.id ?? null

  // 账户加载后仅补齐未选择的默认值，不覆盖用户选择。
  void ledger.ensure().then(() => {
    if (!open.value || editing.value) return
    if (!ownerTouched.value && memberId.value === null && !categoryId.value) memberId.value = deviceDefault.value
    if (accountId.value === null) {
      accountId.value = readLastAccountId() ?? ledger.activeAccounts[0]?.id ?? null
    }
  })
})

/** 仅在用户主动切换时保存草稿，避免打开另一笔账时覆盖回填值。 */
function onKindChange(next: TransactionKind): void {
  if (next === kind.value) return
  if (editingHasRefunds.value && next !== 'expense') {
    toast.error('已有退款记录的支出不能更改类型，请先删除退款记录')
    return
  }
  if (kind.value === 'transfer') draftToAccountId = toAccountId.value
  else draftCategoryByKind[kind.value] = categoryId.value

  kind.value = next
  if (next === 'transfer') {
    categoryId.value = null
    toAccountId.value = draftToAccountId
    accountId.value ??= readLastAccountId() ?? ledger.activeAccounts[0]?.id ?? null
  } else {
    toAccountId.value = null
    const id = draftCategoryByKind[next]
    categoryId.value = id && ledger.categoryById.get(id)?.kind === next ? id : null
  }
  inferOwner()
}

// 金额

function normalizeAmount(raw: string): string {
  const value = sanitizeAmountInput(raw)
  return value.startsWith('.') ? `0${value}` : value
}

function onPadInput(value: string): void {
  const pristine = amountPristine.value
  amountPristine.value = false
  if (value === '__clear__') {
    amountInput.value = ''
  } else if (value === '__backspace__') {
    amountInput.value = amountInput.value.slice(0, -1)
  } else {
    amountInput.value = normalizeAmount(pristine ? value : amountInput.value + value)
  }
}

function onAmountInput(event: Event): void {
  const target = event.target as HTMLInputElement
  const raw = target.value
  const value = normalizeAmount(raw)
  amountPristine.value = false
  amountInput.value = value
  if (raw !== value) {
    // 规范化全角数字等输入时，保留光标在被修改的数字之后。
    const cursor = normalizeAmount(raw.slice(0, target.selectionStart ?? raw.length)).length
    target.value = value
    target.setSelectionRange(cursor, cursor)
  }
}

function onAmountKeydown(event: KeyboardEvent): void {
  if (!open.value || categoryPickerOpen.value || accountPickerOpen.value || transferPickerOpen.value
    || confirmingDelete.value || blockedDialogOpen.value) return
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return
  if (!/^[0-9.０-９．]$/.test(event.key) && event.key !== 'Backspace') return
  if (document.querySelector('[data-slot="popover-content"][data-state="open"]')) return
  event.preventDefault()
  onPadInput(event.key === 'Backspace' ? '__backspace__' : event.key.normalize('NFKC'))
}

const amountCents = computed(() => parseYuanToCents(amountInput.value) ?? 0)
const amountDisplay = computed(() => (amountInput.value === '' ? '0.00' : amountInput.value))
const amountEmpty = computed(() => amountInput.value === '' || amountCents.value === 0)

// 分类显示

const selectedCategory = computed(() =>
  categoryId.value === null ? null : (ledger.categoryById.get(categoryId.value) ?? null),
)

const categoryPath = computed(() => {
  const category = selectedCategory.value
  if (!category) return null
  if (category.parentId === null) return category.name
  const parent = ledger.categoryById.get(category.parentId)
  return parent ? `${parent.name} › ${category.name}` : category.name
})

// 账户显示

const accountName = computed(() =>
  accountId.value === null ? null : (ledger.accountById.get(accountId.value)?.name ?? null),
)

const toAccountName = computed(() =>
  toAccountId.value === null ? null : (ledger.accountById.get(toAccountId.value)?.name ?? null),
)

function onTransferOutPicked(id: string): void {
  accountId.value = id
  // 转出改成转入账户时，把转入清掉而不是让它变成一个相等的非法值
  if (toAccountId.value === id) toAccountId.value = null
}

function onTransferInPicked(id: string): void {
  toAccountId.value = id
  if (accountId.value === id) accountId.value = null
}

const editingRefundedCents = computed(() => (editing.value ? refundedCentsOf(editing.value) : 0))
const editingHasRefunds = computed(() => (editing.value ? hasRefunds(editing.value) : false))
const editingRefundCount = computed(() => editing.value?.refunds?.length ?? 0)
const editingFullyRefunded = computed(() => (editing.value ? isFullyRefunded(editing.value) : false))
const editingNetCents = computed(() => (editing.value ? netAmountCentsOf(editing.value) : 0))
const canOpenRefund = computed(() => editing.value !== null && editing.value.kind === 'expense' && kind.value === 'expense')

// 可提交性

/** 支出与收入须选择分类，确保统计与预算归属明确。 */
const canSave = computed(() => {
  if (amountCents.value <= 0) return false
  if (editingHasRefunds.value && amountCents.value < editingRefundedCents.value) return false
  if (kind.value === 'transfer') {
    return (
      accountId.value !== null && toAccountId.value !== null && accountId.value !== toAccountId.value
    )
  }
  return categoryId.value !== null
})

/** 提交被拦下的原因，改由弹窗说明。 */
const blockedReason = computed(() => {
  if (editingHasRefunds.value && amountCents.value > 0 && amountCents.value < editingRefundedCents.value) {
    return `支出金额不能小于已退款总额（¥${formatYuan(editingRefundedCents.value)}）。`
  }
  if (kind.value === 'transfer') {
    if (!toAccountName.value) return '转账需要选择转入账户。'
    if (accountId.value === toAccountId.value) return '转出与转入不能是同一个账户。'
  }
  return null
})

/** 有原因可说明时按钮保持可点，点击后弹窗说明。 */
const saveDisabled = computed(
  () => saving.value || (!canSave.value && blockedReason.value === null),
)

// 提交

async function save(): Promise<void> {
  if (saving.value) return
  if (!canSave.value) {
    if (blockedReason.value !== null) blockedDialogOpen.value = true
    return
  }
  saving.value = true

  const payload = {
    kind: kind.value,
    memberId: ledger.members.length ? memberId.value : undefined,
    amountCents: amountCents.value,
    occurredOn: occurredOn.value,
    categoryId: kind.value === 'transfer' ? null : categoryId.value,
    accountId: accountId.value,
    toAccountId: kind.value === 'transfer' ? toAccountId.value : null,
    note: note.value.trim(),
  }

  try {
    if (editing.value) {
      await queries.updateTransaction(editing.value.id, {
        kind: payload.kind,
        memberId: payload.memberId,
        amountCents: payload.amountCents,
        occurredOn: payload.occurredOn,
        categoryId: payload.categoryId,
        accountId: payload.accountId,
        toAccountId: payload.toAccountId,
        note: payload.note,
      })
      toast.success(online.value ? '已修改' : '已修改，联网后同步')
    } else {
      await queries.createTransaction(payload)
      toast.success(online.value ? '已记下' : '已记下，联网后同步')
    }

    ledger.touch()
    if (accountId.value !== null) rememberAccountId(accountId.value)
    open.value = false
  } catch (err) {
    toast.error(err instanceof ApiError ? err.message : '保存失败，请稍后重试。')
  } finally {
    saving.value = false
  }
}

async function remove(): Promise<void> {
  if (!editing.value) return
  saving.value = true
  try {
    await queries.deleteTransaction(editing.value.id)
    toast.success('已删除')
    ledger.touch()
    confirmingDelete.value = false
    open.value = false
  } catch (err) {
    toast.error(err instanceof ApiError ? err.message : '删除失败，请稍后重试。')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Sheet :open="open" @update:open="open = $event">
    <SheetContent
      side="bottom"
      class="flex flex-col gap-0 p-0 pb-[env(safe-area-inset-bottom)]"
    >
      <SheetHeader class="px-5 pt-4 pb-0 pr-14 text-left">
        <SheetTitle class="sr-only">{{ editing ? '修改这笔' : '记一笔' }}</SheetTitle>
        <SheetDescription class="sr-only">填写金额与分类，然后保存到账簿</SheetDescription>

        <SegmentedControl
          :model-value="kind" :options="KINDS" label="记账类型" id-prefix="txn"
          @update:model-value="onKindChange"
        />
      </SheetHeader>

      <!-- 分录行：事由在左，金额在右-->
      <div class="px-5 pt-1">
        <div class="flex items-baseline justify-between gap-4">
          <!-- 支出 / 收入：选分类 -->
          <button
            v-if="kind !== 'transfer'"
            type="button"
            class="flex min-w-0 items-baseline gap-1 pb-1.5 text-left"
            @click="categoryPickerOpen = true"
          >
            <span
              class="truncate text-[1rem]"
              :class="categoryPath ? 'text-ink' : 'text-ink-faint'"
            >
              {{ categoryPath ?? '选择分类' }}
            </span>
            <ChevronRight
              :size="14"
              :stroke-width="2"
              class="shrink-0 text-ink-faint"
              aria-hidden="true"
            />
          </button>

          <!-- 转账：上方选转入，下方仅保留转出与日期，与收支共用相同版面。 -->
          <button
            v-else
            type="button"
            class="flex min-w-0 items-baseline gap-1 pb-1.5 text-left"
            :aria-label="`转入账户：${toAccountName ?? '未选择'}`"
            @click="transferPickerOpen = true"
          >
            <span class="truncate text-[1rem]" :class="toAccountName ? 'text-ink' : 'text-ink-faint'">
              {{ toAccountName ?? '选择转入账户' }}
            </span>
            <ChevronRight
              :size="14"
              :stroke-width="2"
              class="shrink-0 text-ink-faint"
              aria-hidden="true"
            />
          </button>

          <input
            v-amount-change="amountDisplay"
            type="text"
            inputmode="decimal"
            autocomplete="off"
            placeholder="0.00"
            aria-label="金额（元）"
            :value="amountInput"
            :style="{ width: `${Math.max(4, amountDisplay.length) + 0.75}ch` }"
            class="num max-w-[65%] shrink-0 bg-transparent text-right text-[2rem] leading-none font-medium tracking-tight placeholder:text-ink-faint focus-visible:shadow-[inset_0_-2px_0_var(--ink)] focus-visible:outline-none"
            :class="amountEmpty ? 'text-ink-faint' : 'text-ink'"
            @input="onAmountInput"
            @focus="amountPristine = false"
            @keydown.enter="save"
          />
        </div>

        <div class="perf mt-3"></div>

        <input
          v-model="note"
          type="text"
          maxlength="60"
          placeholder="备注"
          aria-label="备注"
          class="w-full bg-transparent py-2.5 text-base text-ink placeholder:text-ink-faint focus-visible:shadow-[inset_0_-2px_0_var(--ink)] focus-visible:outline-none"
          @keydown.enter="save"
        />
      </div>

      <!-- 字段：标签在上、值在下-->
      <div class="grid grid-cols-2 border-t border-rule-soft">
        <button
          type="button"
          class="border-r border-rule-soft px-5 py-2.5 text-left transition-colors active:bg-paper-sunk"
          @click="accountPickerOpen = true"
        >
          <span class="receipt-label block">
            {{ kind === 'transfer' ? '转出' : '账户' }}
          </span>
          <span
            class="mt-1 block truncate text-[0.9375rem] leading-snug"
            :class="accountName ? 'text-ink' : 'text-ink-faint'"
          >
            {{ accountName ?? '未选择' }}
          </span>
        </button>

        <div class="px-5 py-2.5">
          <span class="receipt-label block">日期</span>
          <div class="mt-1">
            <DateField v-model="occurredOn" />
          </div>
        </div>
      </div>

      <OwnerPicker v-if="ledger.members.length" :model-value="memberId" class="border-t border-rule-soft px-5 py-1.5"
        @update:model-value="pickOwner" />

      <!-- 退款入口（仅编辑支出账目时显示） -->
      <button
        v-if="canOpenRefund && editing"
        type="button"
        class="flex w-full items-center justify-between gap-2 border-t border-rule-soft px-5 py-2.5 text-left transition-colors active:bg-paper-sunk"
        @click="openRefundSheet(editing)"
      >
        <span class="flex min-w-0 items-center gap-1.5">
          <RotateCcw :size="14" :stroke-width="1.9" class="shrink-0 text-ink-soft" aria-hidden="true" />
          <span v-if="editingHasRefunds" class="truncate text-[0.8125rem] text-ink">
            {{ editingFullyRefunded ? '已全额退款' : `已退 ¥${formatYuan(editingRefundedCents)}` }}
            <span class="text-ink-faint">
              （{{ editingRefundCount > 0 ? `${editingRefundCount} 笔 · ` : '' }}实付 ¥{{ formatYuan(editingNetCents) }}）
            </span>
          </span>
          <span v-else class="truncate text-[0.8125rem] text-ink-soft">
            退款
            <span class="text-ink-faint"> · 支持全额或部分退款</span>
          </span>
        </span>
        <span class="flex shrink-0 items-center gap-0.5 text-[0.75rem] text-ink">
          <span>{{ editingHasRefunds ? '管理' : '发起退款' }}</span>
          <ChevronRight :size="14" :stroke-width="2" class="text-ink-faint" aria-hidden="true" />
        </span>
      </button>

      <!-- 收银机键盘-->
      <NumberPad @input="onPadInput" />

      <!-- 提交：黑块白字-->
      <div class="flex items-center gap-2 border-t border-ink px-5 py-3">
        <Button
          v-if="editing"
          variant="ghost"
          size="icon"
          class="shrink-0 text-ink"
          aria-label="删除这一笔"
          @click="confirmingDelete = true"
        >
          <Trash2 :size="18" :stroke-width="1.75" aria-hidden="true" />
        </Button>

        <Button class="flex-1" size="lg" :disabled="saveDisabled" @click="save">
          {{ saving ? '正在保存' : editing ? '保存修改' : '记下这笔' }}
        </Button>
      </div>
    </SheetContent>
  </Sheet>

  <CategoryPicker
    v-model:open="categoryPickerOpen"
    :kind="kind === 'income' ? 'income' : 'expense'"
    :selected-id="categoryId"
    @select="categoryId = $event; inferOwner()"
  />

  <AccountPicker
    v-model:open="accountPickerOpen"
    :title="kind === 'transfer' ? '选择转出账户' : '选择账户'"
    :selected-id="accountId"
    :exclude-id="kind === 'transfer' ? toAccountId : null"
    @select="kind === 'transfer' ? onTransferOutPicked($event) : (accountId = $event); inferOwner()"
  />

  <AccountPicker
    v-model:open="transferPickerOpen"
    title="选择转入账户"
    :selected-id="toAccountId"
    :exclude-id="accountId"
    @select="onTransferInPicked"
  />

  <Dialog v-model:open="confirmingDelete">
    <DialogContent class="max-w-[20rem]">
      <DialogHeader>
        <DialogTitle class="font-mono font-medium">删除这一笔？</DialogTitle>
        <DialogDescription class="text-[0.875rem] leading-relaxed text-ink-soft">
          <template v-if="editingHasRefunds">
            这笔账目包含 {{ editingRefundCount }} 笔退款（共 ¥{{ formatYuan(editingRefundedCents) }}），删除后退款记录也会一并删除，相关账户的余额会随之调整。
          </template>
          <template v-else>
            删除后不可恢复，相关账户的余额会随之调整。
          </template>
        </DialogDescription>
      </DialogHeader>
      <DialogFooter class="flex-row justify-end gap-2">
        <Button variant="outline" @click="confirmingDelete = false">取消</Button>
        <Button variant="destructive" :disabled="saving" @click="remove">删除</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <Dialog v-model:open="blockedDialogOpen">
    <DialogContent class="max-w-[20rem]">
      <DialogHeader>
        <DialogTitle class="font-mono font-medium">还不能保存</DialogTitle>
        <DialogDescription class="text-[0.875rem] leading-relaxed text-ink-soft">
          {{ blockedReason }}
        </DialogDescription>
      </DialogHeader>
      <DialogFooter class="flex-row justify-end">
        <Button @click="blockedDialogOpen = false">知道了</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
