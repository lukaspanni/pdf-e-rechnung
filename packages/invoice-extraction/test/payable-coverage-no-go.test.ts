import { describe, expect, it } from 'vitest'
import {
  confirmPaymentReview,
  editDraftField,
  verifyInvoiceDraft,
} from '@app/invoice-core'
import { reviewedProfileDraft } from '../../invoice-core/test/reviewed-profile-fixture'
import { runInvoiceExtraction } from '../src/runner'

const pdf = new Uint8Array([37, 80, 68, 70, 45, 1])
const box = (x: number, y: number) => ({ x, y, width: 40, height: 10 })

function reviewedWithTerms(terms: string) {
  let draft = reviewedProfileDraft()
  draft.payment.terms = editDraftField(draft.payment.terms, terms)
  draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
  draft = confirmPaymentReview(draft)
  return draft
}

async function reviewedWithGap(gap: number) {
  const result = await runInvoiceExtraction({
    sourcePdf: pdf,
    pages: [
      {
        number: 1,
        textItems: [
          { id: 'label', text: 'Restbetrag:', boundingBox: box(20, 100) },
          { id: 'price', text: '357,00 EUR', boundingBox: box(120, 100) },
          { id: 'balance', text: '69,00 EUR', boundingBox: box(20, 100 - gap) },
        ],
      },
    ],
  })
  const draft = reviewedWithTerms('Zahlbar sofort')
  draft.payment.payableObservations = result.draft!.payment.payableObservations
  return confirmPaymentReview(draft)
}

// Expected failures document release blockers; a green suite is not release readiness.
describe('NO-GO: unresolved payable detection gaps', () => {
  it('uses a valid reviewed control and blocks a recognized contradictory amount', () => {
    expect(
      verifyInvoiceDraft(reviewedWithTerms('Zahlbar sofort')).grossTotalMinor,
    ).toBe(35700)
    expect(() =>
      verifyInvoiceDraft(reviewedWithTerms('Restbetrag: 69,00 EUR')),
    ).toThrow(/widersprechenden/)
  })

  it.fails(
    'NO-GO: unknown payable wording must block a contradictory reviewed amount',
    () => {
      expect(() =>
        verifyInvoiceDraft(reviewedWithTerms('Noch zu überweisen: 69,00 EUR')),
      ).toThrow(/widersprechenden/)
    },
  )

  it('blocks the same competing layout with a 14-point gap', async () => {
    const draft = await reviewedWithGap(14)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Mehrdeutige/)
  })

  it.fails(
    'NO-GO: a 19-point gap must not hide a competing balance',
    async () => {
      const draft = await reviewedWithGap(19)
      expect(() => verifyInvoiceDraft(draft)).toThrow(
        /Mehrdeutige|widersprechenden/,
      )
    },
  )
})
