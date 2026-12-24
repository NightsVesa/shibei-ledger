<script setup lang="ts">
import { ref } from 'vue'
import { Plus } from '@lucide/vue'
import MemberSheet from '@/components/MemberSheet.vue'
import ReceiptRule from '@/components/receipt/ReceiptRule.vue'
import { useLedgerStore } from '@/stores/ledger'
import type { MemberDto } from '@shared/contracts'

const ledger = useLedgerStore()
const open = ref(false)
const sheetMounted = ref(false)
const selected = ref<MemberDto | null>(null)
function edit(member: MemberDto | null) {
  selected.value = member
  sheetMounted.value = true
  open.value = true
}
</script>

<template>
  <section class="px-5 py-4">
    <div class="mb-3 flex items-center justify-between">
      <h2 class="font-mono text-[0.9375rem] font-medium text-ink">账簿成员</h2>
      <button v-if="ledger.activeMembers.length < 6" class="flex items-center gap-1 text-xs text-ink-soft"
        type="button" @click="edit(null)"><Plus :size="13" aria-hidden="true" />添加</button>
    </div>
    <ReceiptRule variant="solid" />
    <button v-for="member in ledger.members" :key="member.id" type="button"
      class="flex w-full items-center gap-2 border-b border-rule-soft py-3 text-left text-sm"
      @click="edit(member)">
      <span class="flex-1 truncate">{{ member.name }}</span>
      <span v-if="member.archived" class="text-xs text-ink-faint">已归档</span>
      <span class="num text-xs text-ink-soft">{{ member.transactionCount }} 笔</span>
    </button>
    <fieldset v-if="ledger.activeMembers.length" class="mt-4">
      <legend class="receipt-label">这台设备默认记账人</legend>
      <div class="mt-2 flex flex-wrap gap-2">
        <label v-for="m in ledger.activeMembers" :key="m.id" class="flex max-w-full items-center gap-2 py-1 pr-3 text-sm">
          <input type="radio" name="device-member" class="accent-ink" :checked="ledger.deviceMemberId === m.id"
            @change="ledger.setDeviceMember(m.id)" />
          <span class="truncate">{{ m.name }}</span>
        </label>
      </div>
    </fieldset>
    <details class="mt-3 text-xs leading-relaxed text-ink-soft">
      <summary class="cursor-pointer">快捷指令双人配置</summary>
      <p class="mt-2 break-words">在请求体中添加 defaultMember，值填本机成员的昵称或 ID。账户和分类的共同设置优先生效。</p>
      <p class="mt-1">固定记为共同开销时，添加 <code>"owner": "shared"</code>，或设置请求头 <code>X-Shibei-Owner: shared</code>。</p>
    </details>
    <MemberSheet v-if="sheetMounted" v-model:open="open" :member="selected" />
  </section>
</template>
