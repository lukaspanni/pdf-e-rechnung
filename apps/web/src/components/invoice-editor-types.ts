import type { DraftField, InvoiceDraft } from '@app/invoice-core'
import type { BulkConfirmNonLineSection } from './invoice-editor-bulk-confirm'

type BulkConfirmationControlFields = {
  eligibleCount: number
  onConfirm: () => void
}

export type BulkConfirmationControl = BulkConfirmationControlFields &
  (
    | { section: 'lines'; lineIndex: number }
    | { section: 'lines'; lineIndex?: never; eligibleCount: 0 }
    | { section: BulkConfirmNonLineSection }
  )

export type GetBulkConfirmationControl = {
  (section: 'lines', lineIndex: number): BulkConfirmationControl
  (section: BulkConfirmNonLineSection): BulkConfirmationControl
}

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
