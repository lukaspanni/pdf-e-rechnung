import { createInvoiceDraft } from '@app/invoice-core'
import { describe, expect, it } from 'vitest'
import { reconcileRecoveredDraft } from './-reconcile-recovered-draft'
import { defaultExtractionSettings } from '@/lib/extraction-settings'

describe('reconcileRecoveredDraft', () => {
  it('retains contradictory fresh evidence against the saved confirmation', () => {
    const extracted = createInvoiceDraft()
    const recovered = createInvoiceDraft()
    const identity = `sha256:${'a'.repeat(64)}`
    extracted.documentIdentity = extracted.sourcePdfIdentity = identity
    recovered.documentIdentity = recovered.sourcePdfIdentity = identity
    extracted.number = { status: 'extracted', value: 'NEW' }
    recovered.number = {
      status: 'user-confirmed',
      value: 'OLD',
      extractedValue: 'OLD',
    }
    recovered.payment.reviewBinding = 'old-payment-review'
    recovered.zeroVatReviewBinding = 'old-vat-review'

    const result = reconcileRecoveredDraft(
      extracted,
      recovered,
      defaultExtractionSettings,
    )
    expect(result?.number).toMatchObject({
      value: 'OLD',
      competingEvidence: { value: 'NEW' },
    })
    expect(result?.payment.reviewBinding).toBeUndefined()
    expect(result?.zeroVatReviewBinding).toBeUndefined()
  })

  it('rejects a recovery without a matching source PDF identity', () => {
    expect(
      reconcileRecoveredDraft(
        createInvoiceDraft(),
        createInvoiceDraft(),
        defaultExtractionSettings,
      ),
    ).toBeNull()
    const extracted = createInvoiceDraft()
    const recovered = createInvoiceDraft()
    extracted.documentIdentity =
      extracted.sourcePdfIdentity = `sha256:${'a'.repeat(64)}`
    recovered.documentIdentity =
      recovered.sourcePdfIdentity = `sha256:${'b'.repeat(64)}`
    expect(
      reconcileRecoveredDraft(extracted, recovered, defaultExtractionSettings),
    ).toBeNull()
  })

  it('retains the saved buyer review requirement when fresh evidence matches', () => {
    const extracted = createInvoiceDraft()
    const recovered = createInvoiceDraft()
    const identity = `sha256:${'a'.repeat(64)}`
    extracted.documentIdentity = extracted.sourcePdfIdentity = identity
    recovered.documentIdentity = recovered.sourcePdfIdentity = identity
    extracted.buyer.name = { status: 'extracted', value: 'Buyer' }
    recovered.buyer.name = {
      status: 'user-edited',
      value: 'Buyer',
      reviewRequired: true,
    }
    const result = reconcileRecoveredDraft(
      extracted,
      recovered,
      defaultExtractionSettings,
    )
    expect(result?.buyer.name).toMatchObject({
      value: 'Buyer',
      reviewRequired: true,
    })
  })
})
