<script setup lang="ts">
import { computed } from 'vue'
import { useLedgerStore } from '@/stores/ledger'

const props = defineProps<{ modelValue: string | null; account?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [id: string | null] }>()
const ledger = useLedgerStore()
const options = computed(() => [
  ...(props.account ? [{ id: 'unassigned', name: '不限' }] : []),
  ...ledger.members.filter((m) => !m.archived || m.id === props.modelValue)
    .map((m) => ({ id: m.id, name: m.archived ? m.name + '（已归档）' : m.name })),
  { id: null, name: '共同' },
])
</script>

<template>
  <div class="flex items-center gap-3">
    <span class="receipt-label shrink-0">{{ account ? '账户归属' : '归属' }}</span>
    <div role="radiogroup" :aria-label="account ? '账户归属' : '归属'" class="flex min-w-0 gap-1 overflow-x-auto">
      <button v-for="option in options" :key="option.id ?? 'shared'" type="button" role="radio"
        :aria-checked="modelValue === option.id" :title="option.name"
        class="max-w-36 shrink-0 truncate rounded-sm border px-3 py-1.5 text-[0.8125rem]"
        :class="modelValue === option.id ? 'border-ink bg-ink text-paper' : 'border-rule-soft text-ink-soft'"
        @click="emit('update:modelValue', option.id)">
        {{ option.name }}
      </button>
    </div>
  </div>
</template>
