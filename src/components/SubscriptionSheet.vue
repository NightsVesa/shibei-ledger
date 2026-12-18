<script setup lang="ts">
/** 订阅新建与编辑面板：支持周期换算预览、试用期、提前提醒与自动入账联动。 */
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import AccountPicker from '@/components/AccountPicker.vue'
import CategoryPicker from '@/components/CategoryPicker.vue'
import DateField from '@/components/DateField.vue'
import OwnerPicker from '@/components/OwnerPicker.vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { ApiError } from '@/lib/api'
import { toDateKey } from '@/lib/date'
import { ICON_LABELS, resolveIcon, SUBSCRIPTION_ICON_NAMES, type IconName } from '@/lib/icons'
import { centsToInputValue, formatYuan, parseYuanToCents } from '@/lib/money'
import { queries } from '@/lib/queries'
import { catchUpWarning, describeSchedule } from '@/lib/schedule'
import { useLedgerStore } from '@/stores/ledger'
import type { SubscriptionDto } from '@shared/contracts'
import {
  SUBSCRIPTION_CYCLE_SHORT_LABELS,
  SUBSCRIPTION_CYCLES,
  SUBSCRIPTION_STATUS_LABELS,
  SUBSCRIPTION_STATUSES,
  type SubscriptionCycle,
  type SubscriptionStatus,
} from '@shared/domain'
import {
  subscriptionAnnualCents,
  subscriptionMonthlyCents,
  subscriptionToRecurrence,
} from '@shared/subscriptions'

const props = defineProps<{ open: boolean; subscription: SubscriptionDto | null }>()

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'saved', subscription: SubscriptionDto): void
  (e: 'deleted', id: string): void
}>()

const ledger = useLedgerStore()

const name = ref('')
const icon = ref<IconName>('Repeat')
const memberId = ref<string | null>(null)
const amount = ref('')
const billingCycle = ref<SubscriptionCycle>('monthly')
const status = ref<SubscriptionStatus>('active')
const startedOn = ref(toDateKey(new Date()))
const trialEndsOn = ref<string | null>(null)
const remindDaysBefore = ref<number | null>(3)
const categoryId = ref<string | null>(null)
const accountId = ref<string | null>(null)
const autoRecord = ref(false)
const url = ref('')
const note = ref('')

const saving = ref(false)
const categoryPickerOpen = ref(false)
const accountPickerOpen = ref(false)

const isEdit = computed(() => props.subscription !== null)

const REMIND_OPTIONS: ReadonlyArray<{ label: string; value: number | null }> = [
  { label: '不提醒', value: null },
  { label: '当天', value: 0 },
  { label: '1 天前', value: 1 },
  { label: '3 天前', value: 3 },
  { label: '7 天前', value: 7 },
  { label: '14 天前', value: 14 },
]

/** 新建订阅时优先匹配内置的「订阅会员」支出分类。 */
function findDefaultSubscriptionCategoryId(): string | null {
  for (const node of ledger.tree.expense) {
    for (const child of node.children) {
      if (child.name === '订阅会员') return child.id
    }
  }
  return null
}

function addDays(dateKey: string, days: number): string {
  const ms = Date.parse(`${dateKey}T00:00:00Z`) + days * 86_400_000
  return new Date(ms).toISOString().slice(0, 10)
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    void ledger.ensure()
    const sub = props.subscription
    const today = toDateKey(new Date())

    if (sub) {
      name.value = sub.name
      icon.value = (SUBSCRIPTION_ICON_NAMES.includes(sub.icon as IconName)
        ? sub.icon
        : 'Repeat') as IconName
      memberId.value = sub.memberId
      amount.value = centsToInputValue(sub.amountCents)
      billingCycle.value = sub.billingCycle
      status.value = sub.status
      startedOn.value = sub.startedOn
      trialEndsOn.value = sub.trialEndsOn
      remindDaysBefore.value = sub.remindDaysBefore
      categoryId.value = sub.categoryId
      accountId.value = sub.accountId
      autoRecord.value = sub.autoRecord
      url.value = sub.url ?? ''
      note.value = sub.note
    } else {
      name.value = ''
      icon.value = 'Repeat'
      memberId.value = ledger.currentScope === 'shared'
        ? null
        : ledger.currentScope !== 'all'
          ? ledger.currentScope
          : ledger.deviceMemberId ?? ledger.activeMembers[0]?.id ?? null
      amount.value = ''
      billingCycle.value = 'monthly'
      status.value = 'active'
      startedOn.value = today
      trialEndsOn.value = addDays(today, 7)
      remindDaysBefore.value = 3
      categoryId.value = findDefaultSubscriptionCategoryId()
      accountId.value = null
      autoRecord.value = false
      url.value = ''
      note.value = ''
    }
  },
)

watch(status, (next) => {
  if (next === 'trial' && !trialEndsOn.value) {
    trialEndsOn.value = addDays(toDateKey(new Date()), 7)
  }
})

const amountCents = computed(() => parseYuanToCents(amount.value))

const monthlyPreview = computed(() =>
  amountCents.value && amountCents.value > 0
    ? subscriptionMonthlyCents(amountCents.value, billingCycle.value)
    : null,
)

const annualPreview = computed(() =>
  amountCents.value && amountCents.value > 0
    ? subscriptionAnnualCents(amountCents.value, billingCycle.value)
    : null,
)

const categoryName = computed(() => {
  for (const node of ledger.tree.expense) {
    if (node.id === categoryId.value) return node.name
    const child = node.children.find((c) => c.id === categoryId.value)
    if (child) return `${node.name} › ${child.name}`
  }
  return null
})

const accountName = computed(
  () => ledger.accounts.find((a) => a.id === accountId.value)?.name ?? null,
)

const linkedScheduleText = computed(() => {
  const anchor = status.value === 'trial' && trialEndsOn.value ? trialEndsOn.value : startedOn.value
  return describeSchedule(subscriptionToRecurrence(billingCycle.value, anchor))
})

const autoRecordWarning = computed(() => {
  if (!autoRecord.value || status.value !== 'active') return null
  const today = toDateKey(new Date())
  const perYear =
    billingCycle.value === 'weekly'
      ? 52
      : billingCycle.value === 'monthly'
        ? 12
        : billingCycle.value === 'quarterly'
          ? 4
          : billingCycle.value === 'semiannual'
            ? 2
            : 1
  return catchUpWarning(startedOn.value, today, perYear)
})

const canSave = computed(() => {
  if (saving.value) return false
  if (name.value.trim().length === 0) return false
  if (amountCents.value === null || amountCents.value <= 0) return false
  if (status.value === 'trial' && !trialEndsOn.value) return false
  return true
})

async function save(): Promise<void> {
  if (!canSave.value || amountCents.value === null) return
  saving.value = true

  const payload = {
    name: name.value.trim(),
    icon: icon.value,
    memberId: ledger.members.length ? memberId.value : undefined,
    amountCents: amountCents.value,
    billingCycle: billingCycle.value,
    status: status.value,
    startedOn: startedOn.value,
    trialEndsOn: status.value === 'trial' ? trialEndsOn.value : null,
    remindDaysBefore: remindDaysBefore.value,
    categoryId: categoryId.value,
    accountId: accountId.value,
    autoRecord: autoRecord.value,
    url: url.value.trim() || null,
    note: note.value.trim(),
  }

  try {
    const result = props.subscription
      ? await queries.updateSubscription(props.subscription.id, payload)
      : await queries.createSubscription(payload)

    if (result.subscription) emit('saved', result.subscription)
    toast.success(isEdit.value ? '订阅已更新' : '订阅已添加')
    emit('update:open', false)
  } catch (err) {
    toast.error(err instanceof ApiError ? err.message : '保存失败，请重试')
  } finally {
    saving.value = false
  }
}

async function convertTrialToActive(): Promise<void> {
  if (!props.subscription) return
  saving.value = true
  const today = toDateKey(new Date())
  try {
    const result = await queries.updateSubscription(props.subscription.id, {
      status: 'active',
      startedOn: props.subscription.trialEndsOn ?? today,
      trialEndsOn: null,
    })
    if (result.subscription) emit('saved', result.subscription)
    toast.success('已转为正式订阅')
    emit('update:open', false)
  } catch (err) {
    toast.error(err instanceof ApiError ? err.message : '操作失败，请重试')
  } finally {
    saving.value = false
  }
}

async function remove(): Promise<void> {
  if (!props.subscription) return
  saving.value = true
  try {
    await queries.deleteSubscription(props.subscription.id)
    emit('deleted', props.subscription.id)
    toast.success('订阅已删除，历史已入账流水保留')
    emit('update:open', false)
  } catch (err) {
    toast.error(err instanceof ApiError ? err.message : '删除失败，请重试')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Sheet :open="open" @update:open="emit('update:open', $event)">
    <SheetContent side="bottom" class="max-h-[92dvh] overflow-y-auto">
      <SheetHeader>
        <SheetTitle>{{ isEdit ? '编辑订阅' : '新增订阅' }}</SheetTitle>
        <SheetDescription class="sr-only">填写订阅服务与扣费信息</SheetDescription>
      </SheetHeader>

      <div class="space-y-5 px-4 pt-2 pb-6">
        <!-- 服务名 -->
        <div>
          <label class="receipt-label" for="sub-name">订阅服务</label>
          <Input
            id="sub-name"
            v-model="name"
            maxlength="60"
            placeholder="例如：iCloud+、B站大会员、ChatGPT Plus"
            class="mt-2"
          />
        </div>

        <!-- 图标 -->
        <div>
          <span class="receipt-label">图标</span>
          <div class="mt-2 grid grid-cols-6 gap-1.5">
            <button
              v-for="nameOption in SUBSCRIPTION_ICON_NAMES"
              :key="nameOption"
              type="button"
              class="flex h-9 items-center justify-center border transition-colors"
              :class="
                icon === nameOption
                  ? 'border-ink bg-ink text-paper'
                  : 'border-rule-soft text-ink-soft active:bg-paper-sunk'
              "
              :aria-label="ICON_LABELS[nameOption]"
              :aria-pressed="icon === nameOption"
              @click="icon = nameOption"
            >
              <component :is="resolveIcon(nameOption)" :size="16" :stroke-width="1.75" aria-hidden="true" />
            </button>
          </div>
        </div>

        <!-- 金额与换算 -->
        <div>
          <label class="receipt-label" for="sub-amount">每期金额</label>
          <div class="mt-2 flex items-baseline gap-2 border-b-2 border-ink pb-2">
            <span class="font-mono text-[1.375rem] leading-none text-ink-soft">¥</span>
            <Input
              id="sub-amount"
              v-model="amount"
              inputmode="decimal"
              placeholder="0.00"
              class="num h-auto flex-1 border-0 bg-transparent px-0 text-[1.75rem] leading-none shadow-none focus-visible:ring-0"
            />
          </div>
          <p v-if="monthlyPreview !== null && annualPreview !== null" class="machine mt-1.5">
            折合每月 ¥{{ formatYuan(monthlyPreview) }} · 每年 ¥{{ formatYuan(annualPreview) }}
          </p>
        </div>

        <!-- 计费周期 -->
        <div>
          <span class="receipt-label">计费周期</span>
          <div class="mt-2 grid grid-cols-5 gap-1.5">
            <Button
              v-for="cycle in SUBSCRIPTION_CYCLES"
              :key="cycle"
              size="sm"
              class="px-1 text-[0.75rem]"
              :variant="billingCycle === cycle ? 'default' : 'outline'"
              @click="billingCycle = cycle"
            >
              {{ SUBSCRIPTION_CYCLE_SHORT_LABELS[cycle] }}
            </Button>
          </div>
        </div>

        <!-- 状态 -->
        <div>
          <span class="receipt-label">当前状态</span>
          <div class="mt-2 grid grid-cols-4 gap-1.5">
            <Button
              v-for="item in SUBSCRIPTION_STATUSES"
              :key="item"
              size="sm"
              class="px-1 text-[0.75rem]"
              :variant="status === item ? 'default' : 'outline'"
              @click="status = item"
            >
              {{ SUBSCRIPTION_STATUS_LABELS[item] }}
            </Button>
          </div>
          <Button
            v-if="isEdit && subscription?.status === 'trial'"
            variant="outline"
            size="sm"
            class="mt-2 w-full"
            :disabled="saving"
            @click="convertTrialToActive"
          >
            试用结束，转为正式订阅
          </Button>
        </div>

        <OwnerPicker v-if="ledger.members.length" v-model="memberId" />

        <!-- 分类、账户、日期 -->
        <div class="divide-y divide-rule-soft border-y border-rule-soft">
          <button
            type="button"
            class="flex w-full items-center justify-between gap-3 py-3 text-left"
            @click="categoryPickerOpen = true"
          >
            <span class="receipt-label">支出分类</span>
            <span class="text-[0.9375rem]" :class="categoryName ? 'text-ink' : 'text-ink-faint'">
              {{ categoryName ?? '选择分类（可选）' }}
            </span>
          </button>

          <button
            type="button"
            class="flex w-full items-center justify-between gap-3 py-3 text-left"
            @click="accountPickerOpen = true"
          >
            <span class="receipt-label">扣费账户</span>
            <span class="text-[0.9375rem]" :class="accountName ? 'text-ink' : 'text-ink-faint'">
              {{ accountName ?? '选择账户（可选）' }}
            </span>
          </button>

          <div class="flex items-center justify-between gap-3 py-3">
            <span class="receipt-label">{{ status === 'trial' ? '开始试用日' : '基准扣费日' }}</span>
            <DateField v-model="startedOn" />
          </div>

          <div v-if="status === 'trial'" class="flex items-center justify-between gap-3 py-3">
            <span class="receipt-label">试用到期日</span>
            <DateField
              :model-value="trialEndsOn ?? startedOn"
              @update:model-value="trialEndsOn = $event"
            />
          </div>
        </div>

        <!-- 提醒设置 -->
        <div>
          <span class="receipt-label">应用内提醒</span>
          <div class="mt-2 grid grid-cols-3 gap-1.5">
            <button
              v-for="opt in REMIND_OPTIONS"
              :key="String(opt.value)"
              type="button"
              class="h-8 border text-[0.75rem] transition-colors"
              :class="
                remindDaysBefore === opt.value
                  ? 'border-ink bg-ink text-paper'
                  : 'border-rule-soft text-ink-soft active:bg-paper-sunk'
              "
              @click="remindDaysBefore = opt.value"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>

        <!-- 自动入账联动 -->
        <div class="border-y border-rule-soft py-3">
          <div class="flex items-center justify-between gap-3">
            <div>
              <label class="receipt-label block" for="sub-auto-record">到期自动入账</label>
              <p class="mt-1 text-[0.75rem] leading-relaxed text-ink-faint">
                同步维护周期记账（{{ linkedScheduleText }}），暂停或取消时自动停用
              </p>
            </div>
            <Switch id="sub-auto-record" v-model="autoRecord" />
          </div>
          <p v-if="autoRecordWarning" class="alert mt-2 text-[0.8125rem]">
            {{ autoRecordWarning }}
          </p>
        </div>

        <!-- 可选网址与备注 -->
        <div class="divide-y divide-rule-soft border-b border-rule-soft">
          <div class="flex items-center justify-between gap-3 py-3">
            <label class="receipt-label shrink-0" for="sub-url">管理链接</label>
            <Input
              id="sub-url"
              v-model="url"
              type="url"
              placeholder="https://（可选）"
              class="h-auto max-w-[65%] border-0 bg-transparent px-0 text-right text-[0.875rem] shadow-none focus-visible:ring-0"
            />
          </div>
          <div class="flex items-center justify-between gap-3 py-3">
            <label class="receipt-label shrink-0" for="sub-note">备注</label>
            <Input
              id="sub-note"
              v-model="note"
              placeholder="账号、套餐说明（可选）"
              class="h-auto max-w-[65%] border-0 bg-transparent px-0 text-right text-[0.875rem] shadow-none focus-visible:ring-0"
            />
          </div>
        </div>

        <div class="flex gap-2 pt-1">
          <Button
            v-if="isEdit"
            variant="destructive"
            class="flex-1"
            :disabled="saving"
            @click="remove"
          >
            删除
          </Button>
          <Button class="flex-[2]" :disabled="!canSave" @click="save">
            {{ saving ? '保存中…' : isEdit ? '保存修改' : '添加订阅' }}
          </Button>
        </div>
      </div>
    </SheetContent>
  </Sheet>

  <CategoryPicker
    v-model:open="categoryPickerOpen"
    kind="expense"
    :selected-id="categoryId"
    @select="
      (id) => {
        categoryId = id
        categoryPickerOpen = false
      }
    "
  />

  <AccountPicker
    v-model:open="accountPickerOpen"
    title="扣费账户"
    :selected-id="accountId"
    @select="
      (id) => {
        accountId = id
        accountPickerOpen = false
      }
    "
  />
</template>
