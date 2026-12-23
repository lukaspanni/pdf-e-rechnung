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

describe('payable regressions for decimal Skonto and PDF whitespace', () => {
  it('retains the balance after a decimal-comma discount and blocks the wrong export', async () => {
    const result = await runInvoiceExtraction({
      sourcePdf: pdf,
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: 'terms',
              text: 'Zahlbetrag: 67,62 EUR bei 2,00 % Skonto, Restbetrag: 69,00 EUR',
              boundingBox: box(10, 100),
            },
          ],
        },
      ],
    })
    expect(result.draft!.payment.payableObservations).toEqual([
      {
        amountMinor: 6900,
        source: {
          page: 1,
          sourceText: 'Restbetrag: 69,00',
          sourceItemIds: ['terms'],
          boundingBox: box(10, 100),
        },
      },
    ])
    let draft = reviewedProfileDraft()
    draft.payment.payableObservations =
      result.draft!.payment.payableObservations
    draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
    draft = confirmPaymentReview(draft)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/widersprechenden/)
  })

  it('does not treat a decimal-comma discounted amount as unconditional evidence', async () => {
    const result = await runInvoiceExtraction({
      sourcePdf: pdf,
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: 'terms',
              text: 'Zahlbetrag: 349,86 EUR bei 2,00 % Skonto',
              boundingBox: box(10, 100),
            },
          ],
        },
      ],
    })
    expect(result.draft!.payment.payableObservations).toEqual([])
    const draft = reviewedProfileDraft()
    draft.payment.payableObservations =
      result.draft!.payment.payableObservations
    draft.payment.terms = editDraftField(
      draft.payment.terms,
      'Zahlbetrag: 349,86 EUR bei 2,00 % Skonto',
    )
    draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
    expect(
      verifyInvoiceDraft(confirmPaymentReview(draft)).grossTotalMinor,
    ).toBe(35700)
  })

  it('omits whitespace-only PDF items from competing source IDs and removes the unmarked duplicate', async () => {
    const result = await runInvoiceExtraction({
      sourcePdf: pdf,
      pages: [
        {
          number: 1,
          textItems: [
            { id: 'label', text: 'Restbetrag:', boundingBox: box(20, 100) },
            { id: 'space', text: ' ', boundingBox: box(70, 100) },
            {
              id: 'unit-price',
              text: '357,00 EUR',
              boundingBox: box(120, 100),
            },
            { id: 'balance', text: '69,00 EUR', boundingBox: box(20, 86) },
          ],
        },
      ],
    })
    const source = {
      page: 1,
      sourceText: 'Restbetrag: 357,00 EUR\n69,00 EUR',
      sourceItemIds: ['label', 'unit-price', 'balance'],
      boundingBox: { x: 20, y: 86, width: 140, height: 24 },
    }
    expect(result.draft!.payment.payableObservations).toEqual([
      { amountMinor: 35700, source, ambiguous: true },
      { amountMinor: 6900, source, ambiguous: true },
    ])
    let draft = reviewedProfileDraft()
    draft.payment.payableObservations =
      result.draft!.payment.payableObservations
    draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
    draft = confirmPaymentReview(draft)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Mehrdeutige/)
  })
})
