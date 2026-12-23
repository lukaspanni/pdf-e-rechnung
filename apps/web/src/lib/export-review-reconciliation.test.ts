import { describe, expect, it } from 'vitest'
import { confirmPaymentReview, confirmZeroVatReview } from '@app/invoice-core'
import { reviewedProfileDraft } from '../../../../packages/invoice-core/test/reviewed-profile-fixture'
import { reconcileExtraction } from './reconcile-extraction'

describe('export review across extraction', () => {
  it('preserves entry but requires fresh review after a same-document rerun', () => {
    let current = reviewedProfileDraft()
    current.documentIdentity = 'synthetic-1'
    current.payment.printedPayable = { value: 35700, status: 'user-edited' }
    current = confirmPaymentReview(current)
    current = confirmZeroVatReview(current)
    const extracted = structuredClone(current)
    const result = reconcileExtraction(extracted, current)
    expect(result.payment.printedPayable?.value).toBe(35700)
    expect(result.payment.reviewBinding).toBeUndefined()
    expect(result.zeroVatReviewBinding).toBeUndefined()
  })

  it('does not transfer values or reviews to a different document', () => {
    let current = reviewedProfileDraft()
    current.documentIdentity = 'synthetic-1'
    current.payment.printedPayable = { value: 35700, status: 'user-edited' }
    current = confirmPaymentReview(current)
    const extracted = reviewedProfileDraft()
    extracted.documentIdentity = 'synthetic-2'
    const result = reconcileExtraction(extracted, current)
    expect(result.payment.printedPayable).toBeUndefined()
    expect(result.payment.reviewBinding).toBeUndefined()
  })
})
