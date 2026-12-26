import type { DraftField, InvoiceDraft } from '@app/invoice-core'
import type { BulkConfirmSection } from './invoice-editor-bulk-confirm'

export type BulkConfirmationControl = {
  section: BulkConfirmSection
  eligibleCount: number
  onConfirm: () => void
}
export type GetBulkConfirmationControl = (
  section: BulkConfirmSection,
) => BulkConfirmationControl

export type ApplyInvoiceUpdate = (
  change: (current: InvoiceDraft) => InvoiceDraft,
) => void
export type BindInvoiceField = (
  path: string,
  field: DraftField<string | number>,
) => {
  path: string
  field: DraftField<string | number>
  onSelect: (path: string, field: DraftField<unknown>) => void
  selected: boolean
  invalid: boolean
  issue: string | undefined
  onConfirm: () => void
}
export type UpdateInvoiceField = (
  path: string,
  value: string,
  numeric?: boolean,
  percentage?: boolean,
) => void
export type SelectInvoiceField = (
  path: string,
  field: DraftField<unknown>,
) => void
