/** 全局记账面板与退款面板状态，由 AppShell 常驻挂载，切页不丢失输入。 */
import { ref } from 'vue'
import { toast } from 'vue-sonner'
import { ApiError } from '@/lib/api'
import { queries } from '@/lib/queries'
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

const refundOpen = ref(false)
const refundTarget = ref<TransactionDto | null>(null)
const refundFocusId = ref<string | null>(null)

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

/** 打开指定支出账目的退款管理面板。 */
export function openRefundSheet(transaction: TransactionDto, focusRefundId: string | null = null): void {
  refundTarget.value = transaction
  refundFocusId.value = focusRefundId
  refundOpen.value = true
}

/** 按原账目 ID 读取后打开退款管理面板（用于跨月退款日条目点击）。 */
export async function openRefundSheetByTransactionId(
  transactionId: string,
  focusRefundId: string | null = null,
): Promise<void> {
  try {
    const transaction = await queries.transaction(transactionId)
    if (!transaction) {
      toast.error('找不到对应的原支出账目，可能已被删除。')
      return
    }
    openRefundSheet(transaction, focusRefundId)
  } catch (err) {
    toast.error(err instanceof ApiError ? err.message : '读取原账目失败，请稍后重试。')
  }
}

/** 退款写操作成功后同步刷新退款面板与正在编辑的原账目。 */
export function syncRefundTarget(transaction: TransactionDto): void {
  if (refundTarget.value?.id === transaction.id) refundTarget.value = transaction
  if (editing.value?.id === transaction.id) editing.value = transaction
}

export function useTxnSheet() {
  return { open, editing, draft }
}

export function useRefundSheet() {
  return {
    open: refundOpen,
    target: refundTarget,
    focusRefundId: refundFocusId,
    syncTarget: syncRefundTarget,
  }
}
