import { describe, expect, it } from 'vitest'
import {
  confirmPaymentReview,
  confirmZeroVatReview,
  editDraftField,
  verifyInvoiceDraft,
} from '@app/invoice-core'
import { reviewedProfileDraft } from '../../../../packages/invoice-core/test/reviewed-profile-fixture'
import { reconcileExtraction } from './reconcile-extraction'

describe('export review across extraction', () => {
  it('preserves entry and reviews after an identical same-PDF rerun', () => {
    let current = reviewedProfileDraft()
    current.payment.printedPayable = editDraftField(
      { status: 'missing' },
      35700,
    )
    current = confirmPaymentReview(current)
    current = confirmZeroVatReview(current)
    const extracted = structuredClone(current)
    // These fixture lines are manually entered, not PDF extraction results.
    extracted.lines = []
    const result = reconcileExtraction(extracted, current)
    expect(result.payment.printedPayable?.value).toBe(35700)
    expect(result.payment.reviewBinding).toBe(current.payment.reviewBinding)
    expect(result.zeroVatReviewBinding).toBe(current.zeroVatReviewBinding)
  })

  it('does not transfer values or reviews to a different document', () => {
    let current = reviewedProfileDraft()
    current.documentIdentity = 'synthetic-1'
    current.payment.printedPayable = editDraftField(
      { status: 'missing' },
      35700,
    )
    current = confirmPaymentReview(current)
    const extracted = reviewedProfileDraft()
    extracted.documentIdentity = 'synthetic-2'
    const result = reconcileExtraction(extracted, current)
    expect(result.payment.printedPayable).toBeUndefined()
    expect(result.payment.reviewBinding).toBeUndefined()
  })

  it('reconciles conflicting evidence without an identity but cannot authorize export', () => {
    let current = reviewedProfileDraft()
    delete current.documentIdentity
    delete current.sourcePdfIdentity
    current.payment.printedPayable = editDraftField(
      { status: 'missing' },
      35700,
    )
    current = confirmPaymentReview(current)
    const extracted = reviewedProfileDraft()
    delete extracted.documentIdentity
    delete extracted.sourcePdfIdentity
    extracted.payment.iban = {
      value: 'DE00123456789012345678',
      status: 'uncertain',
      source: {
        page: 1,
        sourceText: 'IBAN synthetic',
        sourceItemIds: ['account'],
      },
    }
    const result = reconcileExtraction(extracted, current)
    expect(result.payment.iban.value).toBe(current.payment.iban.value)
    expect(result.payment.iban.competingEvidence?.value).toBe(
      'DE00123456789012345678',
    )
    expect(result.payment.reviewBinding).toBeUndefined()
    expect(() => verifyInvoiceDraft(result)).toThrow()
  })
})
