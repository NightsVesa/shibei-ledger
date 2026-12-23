/** 退款口径辅助函数：前后端与离线引擎共用，确保净支出计算一致。 */
import type { TransactionKind } from './domain.ts'

export interface RefundableLike {
  kind: TransactionKind
  amountCents: number
  refundedCents?: number
  refunds?: ReadonlyArray<{ amountCents: number }>
}

/** 计算已退款总额（分）。非支出类型恒为 0；优先取明细求和，无明细时回退 refundedCents。 */
export function refundedCentsOf(txn: RefundableLike): number {
  if (txn.kind !== 'expense') return 0
  if (Array.isArray(txn.refunds)) {
    const sum = txn.refunds.reduce((acc, item) => acc + Math.max(0, item.amountCents), 0)
    if (sum > 0 || txn.refundedCents === undefined) return Math.min(txn.amountCents, sum)
  }
  const raw = txn.refundedCents ?? 0
  if (!Number.isFinite(raw) || raw <= 0) return 0
  return Math.min(txn.amountCents, Math.trunc(raw))
}

/** 支出按净额参与统计（恒 >= 0）；收入与转账返回原金额。 */
export function netAmountCentsOf(txn: RefundableLike): number {
  if (txn.kind !== 'expense') return txn.amountCents
  return Math.max(0, txn.amountCents - refundedCentsOf(txn))
}

/** 剩余可退金额（分）。非支出类型恒为 0。 */
export function refundableCentsOf(txn: RefundableLike): number {
  if (txn.kind !== 'expense') return 0
  return Math.max(0, txn.amountCents - refundedCentsOf(txn))
}

/** 是否已发生退款（含部分与全额退款）。 */
export function hasRefunds(txn: RefundableLike): boolean {
  return refundedCentsOf(txn) > 0
}

/** 是否已全额退款。 */
export function isFullyRefunded(txn: RefundableLike): boolean {
  return txn.kind === 'expense' && txn.amountCents > 0 && refundedCentsOf(txn) >= txn.amountCents
}
