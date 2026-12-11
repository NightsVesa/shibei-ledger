<script setup lang="ts">
import { ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ApiError } from '@/lib/api'
import { queries } from '@/lib/queries'
import { useLedgerStore } from '@/stores/ledger'
import type { MemberDto } from '@shared/contracts'

const props = defineProps<{ open: boolean; member: MemberDto | null }>()
const emit = defineEmits<{ 'update:open': [value: boolean] }>()
const ledger = useLedgerStore()
const name = ref('')
const saving = ref(false)
const confirming = ref(false)
watch(() => props.open, (open) => {
  if (!open) return
  name.value = props.member?.name ?? ''
  confirming.value = false
})

async function save(action: 'save' | 'archive' | 'delete') {
  if (saving.value) return
  const member = props.member
  saving.value = true
  try {
    if (!member) await queries.createMember({ name: name.value.trim() })
    else if (action === 'delete') await queries.deleteMember(member.id)
    else await queries.updateMember(member.id, action === 'archive'
      ? { archived: !member.archived } : { name: name.value.trim() })
    await ledger.refresh()
    ledger.touch()
    toast.success(action === 'delete' ? '已删除成员' : '已保存')
    emit('update:open', false)
  } catch (error) {
    toast.error(error instanceof ApiError ? error.message : '操作失败，请稍后重试。')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Sheet :open="open" @update:open="emit('update:open', $event)">
    <SheetContent side="bottom" class="gap-0 p-0 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <SheetHeader class="page-x pt-5 pb-3 text-left">
        <SheetTitle class="font-mono text-base">{{ member ? '编辑成员' : '添加成员' }}</SheetTitle>
        <SheetDescription>成员共用账簿，改名后历史账目同步显示新昵称。</SheetDescription>
      </SheetHeader>
      <div class="page-x space-y-3">
        <label class="receipt-label" for="member-name">昵称</label>
        <Input id="member-name" v-model="name" maxlength="40" placeholder="输入昵称" />
        <Button class="w-full" :disabled="saving || !name.trim()" @click="save('save')">
          {{ member ? '保存修改' : '添加成员' }}
        </Button>
        <div v-if="member" class="flex gap-2">
          <Button variant="outline" class="flex-1" :disabled="saving" @click="save('archive')">
            {{ member.archived ? '恢复成员' : '归档成员' }}
          </Button>
          <Button variant="ghost" class="alert" :disabled="saving" @click="confirming = !confirming">
            {{ confirming ? '取消删除' : '删除成员' }}
          </Button>
        </div>
        <template v-if="confirming">
          <p class="text-sm text-ink-soft">删除后无法恢复，关联账户将改为不限。有流水或周期规则的成员可归档。</p>
          <Button variant="destructive" class="w-full" :disabled="saving" @click="save('delete')">确认删除</Button>
        </template>
      </div>
    </SheetContent>
  </Sheet>
</template>
