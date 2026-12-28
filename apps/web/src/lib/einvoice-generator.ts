import type { VerifiedInvoice } from '@app/invoice-core'

export type PdfaValidationStatus = 'passed' | 'skipped' | 'disabled'

export interface EInvoiceGenerator {
  generate: (
    pdf: Uint8Array,
    invoice: VerifiedInvoice,
    options?: { skipPdfaValidation: boolean },
  ) => Promise<{ pdf: Uint8Array; pdfaValidation: PdfaValidationStatus }>
}
