import { applySellerProfile, clearExportReviews } from '@app/invoice-core'
import type { InvoiceDraft } from '@app/invoice-core'
import type { ExtractionSettings } from '@/lib/extraction-settings'
import {
  localCalendarDate,
  reconcileInvoiceDefaults,
} from '@/lib/invoice-defaults'

export function reconcileRecoveredDraft(
  extracted: InvoiceDraft | null,
  recovered: InvoiceDraft,
  settings: ExtractionSettings,
): InvoiceDraft | null {
  if (
    !extracted?.sourcePdfIdentity ||
    extracted.sourcePdfIdentity !== recovered.sourcePdfIdentity ||
    extracted.documentIdentity !== recovered.documentIdentity
  )
    return null
  return clearExportReviews(
    applySellerProfile(
      reconcileInvoiceDefaults(
        extracted,
        recovered,
        settings,
        localCalendarDate(new Date()),
      ),
      settings.sellerProfile ?? {},
    ),
  )
}
