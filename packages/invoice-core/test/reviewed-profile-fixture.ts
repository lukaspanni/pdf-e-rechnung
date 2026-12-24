import {
  applySellerProfile,
  confirmDraftField,
  confirmPaymentReview,
  createInvoiceDraft,
  editDraftField,
  verifyInvoiceDraft,
} from '../src/index'
import { mockInvoice } from '../src/mock-invoice'
import { SAMPLE_PDF_IDENTITY } from './reviewed-payload-fixture'

/** Synthetic fixture: only the seller and account originate in a profile. */
export function reviewedProfileDraft(includeBic = true) {
  const draft = createInvoiceDraft()
  draft.documentIdentity = SAMPLE_PDF_IDENTITY
  draft.sourcePdfIdentity = SAMPLE_PDF_IDENTITY
  const set = <T>(value: T) => ({ value, status: 'user-confirmed' as const })
  draft.number = set(mockInvoice.number)
  draft.issueDate = set(mockInvoice.issueDate)
  draft.deliveryDate = set(mockInvoice.deliveryDate)
  draft.dueDate = set(mockInvoice.payment.dueDate!)
  draft.currency = set(mockInvoice.currency)
  draft.buyer = {
    name: set(mockInvoice.buyer.name),
    street: set(mockInvoice.buyer.street),
    postalCode: set(mockInvoice.buyer.postalCode),
    city: set(mockInvoice.buyer.city),
    countryCode: set(mockInvoice.buyer.countryCode),
  }
  draft.lines = mockInvoice.lines.map((line) => ({
    description: set(line.description),
    quantity: set(line.quantity),
    unitCode: set(line.unitCode),
    unitPriceMinor: set(line.unitPriceMinor),
    netAmountMinor: set(line.netAmountMinor),
    vatRateBasisPoints: set(line.vatRateBasisPoints),
  }))
  draft.vatBreakdown = mockInvoice.vatBreakdown.map((vat) => ({
    rateBasisPoints: set(vat.rateBasisPoints),
    taxableAmountMinor: set(vat.taxableAmountMinor),
    taxAmountMinor: set(vat.taxAmountMinor),
  }))
  draft.netTotalMinor = set(mockInvoice.netTotalMinor)
  draft.taxTotalMinor = set(mockInvoice.taxTotalMinor)
  draft.grossTotalMinor = set(mockInvoice.grossTotalMinor)
  const proposed = applySellerProfile(draft, {
    ...mockInvoice.seller,
    iban: mockInvoice.payment.iban,
    ...(includeBic && mockInvoice.payment.bic
      ? { bic: mockInvoice.payment.bic }
      : {}),
  })
  proposed.seller.name = confirmDraftField(proposed.seller.name)
  proposed.seller.street = confirmDraftField(proposed.seller.street)
  proposed.seller.postalCode = confirmDraftField(proposed.seller.postalCode)
  proposed.seller.city = confirmDraftField(proposed.seller.city)
  proposed.seller.countryCode = confirmDraftField(proposed.seller.countryCode)
  proposed.seller.vatId = confirmDraftField(proposed.seller.vatId!)
  proposed.payment.iban = confirmDraftField(proposed.payment.iban)
  if (includeBic && proposed.payment.bic)
    proposed.payment.bic = confirmDraftField(proposed.payment.bic)
  return proposed
}

export function reviewedProfileInvoice(includeBic = true) {
  const draft = reviewedProfileDraft(includeBic)
  draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
  return verifyInvoiceDraft(confirmPaymentReview(draft))
}

/** Synthetic, fully reviewed invoice with two independent VAT rates. */
export function reviewedMixedRateDraft() {
  const draft = reviewedProfileDraft()
  const set = <T>(value: T) => ({ value, status: 'user-confirmed' as const })
  draft.lines = [
    {
      description: set('Synthetic service A'),
      quantity: set(1),
      unitCode: set('C62'),
      unitPriceMinor: set(10000),
      netAmountMinor: set(10000),
      vatRateBasisPoints: set(1900),
    },
    {
      description: set('Synthetic service B'),
      quantity: set(1),
      unitCode: set('C62'),
      unitPriceMinor: set(5000),
      netAmountMinor: set(5000),
      vatRateBasisPoints: set(700),
    },
  ]
  draft.vatBreakdown = [
    {
      rateBasisPoints: set(1900),
      taxableAmountMinor: set(10000),
      taxAmountMinor: set(1900),
    },
    {
      rateBasisPoints: set(700),
      taxableAmountMinor: set(5000),
      taxAmountMinor: set(350),
    },
  ]
  draft.netTotalMinor = set(15000)
  draft.taxTotalMinor = set(2250)
  draft.grossTotalMinor = set(17250)
  draft.payment.printedPayable = editDraftField({ status: 'missing' }, 17250)
  return confirmPaymentReview(draft)
}
