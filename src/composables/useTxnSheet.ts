/** 全局记账面板状态，由 AppShell 常驻挂载，切页不丢失输入。 */
import { ref } from 'vue'
import type { TransactionDto } from '@shared/contracts'
import type { TransactionKind } from '@shared/domain'

export interface TxnDraft {
  kind?: TransactionKind
  amountCents?: number
  categoryId?: string | null
  accountId?: string | null
  memberId?: string | null
  occurredOn?: string
  note?: string
}

const open = ref(false)
/** null = 新建；有值 = 编辑这一笔 */
const editing = ref<TransactionDto | null>(null)
/** 外部入口（如订阅手动续费）传入的新建预填草稿 */
const draft = ref<TxnDraft | null>(null)

/** 新建一笔（空白表单）。 */
export function openTxnSheet(): void {
  editing.value = null
  draft.value = null
  open.value = true
}

/** 带预填草稿打开新建面板（如订阅续费一键入账）。 */
export function openTxnSheetWithDraft(initial: TxnDraft): void {
  editing.value = null
  draft.value = initial
  open.value = true
}

/** 编辑已有账目，按原类型和金额回填。 */
export function openTxnSheetForEdit(transaction: TransactionDto): void {
  draft.value = null
  editing.value = transaction
  open.value = true
}

export function useTxnSheet() {
  return { open, editing, draft }
}
