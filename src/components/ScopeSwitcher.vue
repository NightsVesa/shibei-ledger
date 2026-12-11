<script setup lang="ts">
import { computed, ref } from 'vue'
import { useLedgerStore } from '@/stores/ledger'

const ledger = useLedgerStore()
const group = ref<HTMLElement>()
const options = computed(() => [
  { id: 'all', name: '全部' },
  ...ledger.members.filter((m) => !m.archived || m.id === ledger.currentScope),
  { id: 'shared', name: '共同' },
])

function move(event: KeyboardEvent, index: number) {
  const n = options.value.length
  let next: number
  switch (event.key) {
    case 'ArrowLeft': next = (index + n - 1) % n; break
    case 'ArrowRight': next = (index + 1) % n; break
    case 'Home': next = 0; break
    case 'End': next = n - 1; break
    default: return
  }
  event.preventDefault()
  group.value?.querySelectorAll('button')[next]?.focus()
  ledger.setScope(options.value[next]!.id)
}
</script>

<template>
  <div v-if="ledger.activeMembers.length > 1" ref="group" role="radiogroup" aria-label="账簿视角"
    class="mx-2 mb-4 flex flex-wrap gap-0.5 rounded-md border border-ink/20 bg-paper p-0.5">
    <button v-for="(option, index) in options" :key="option.id" type="button" role="radio"
      :aria-checked="ledger.currentScope === option.id" :tabindex="ledger.currentScope === option.id ? 0 : -1"
      :title="option.name" class="h-8 min-w-12 flex-1 basis-12 truncate rounded-[4px] px-2 text-[0.8125rem] transition-colors"
      :class="ledger.currentScope === option.id ? 'bg-ink text-paper' : 'text-ink-soft active:bg-paper-sunk'"
      @click="ledger.setScope(option.id)" @keydown="move($event, index)">
      {{ option.name }}
    </button>
  </div>
</template>
