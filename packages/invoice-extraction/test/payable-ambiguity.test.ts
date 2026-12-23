import { describe, expect, it } from 'vitest'
import {
  confirmPaymentReview,
  editDraftField,
  verifyInvoiceDraft,
} from '@app/invoice-core'
import { reviewedProfileDraft } from '../../invoice-core/test/reviewed-profile-fixture'
import { createExtractionContext } from '../src/context'
import { extractPayableEvidence } from '../src/payable-evidence'
import { runInvoiceExtraction } from '../src/runner'

const pdf = new Uint8Array([37, 80, 68, 70, 45, 1])
const box = (x: number, y: number) => ({ x, y, width: 40, height: 10 })

describe('whole-document payable evidence', () => {
  it('blocks competing same-row and directly-below associations without asserting either as proof', async () => {
    const result = await runInvoiceExtraction({
      sourcePdf: pdf,
      pages: [
        {
          number: 1,
          textItems: [
            { id: 'label', text: 'Restbetrag:', boundingBox: box(20, 100) },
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
    expect(result.draft!.payment.payableObservations).toEqual([
      {
        amountMinor: 35700,
        ambiguous: true,
        source: {
          page: 1,
          sourceText: 'Restbetrag: 357,00 EUR\n69,00 EUR',
          sourceItemIds: ['label', 'unit-price', 'balance'],
          boundingBox: { x: 20, y: 86, width: 140, height: 24 },
        },
      },
      {
        amountMinor: 6900,
        ambiguous: true,
        source: {
          page: 1,
          sourceText: 'Restbetrag: 357,00 EUR\n69,00 EUR',
          sourceItemIds: ['label', 'unit-price', 'balance'],
          boundingBox: { x: 20, y: 86, width: 140, height: 24 },
        },
      },
    ])
    const rerun = await runInvoiceExtraction(
      { sourcePdf: pdf, pages: [] },
      { existingDraft: result.draft! },
    )
    expect(rerun.draft!.payment.payableObservations).toEqual(
      result.draft!.payment.payableObservations,
    )
    let draft = reviewedProfileDraft()
    draft.payment.payableObservations = rerun.draft!.payment.payableObservations
    draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
    draft = confirmPaymentReview(draft)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Mehrdeutige/)
  })

  it('marks shifted continuations and inline label/amount items as ambiguous too', () => {
    const observations = extractPayableEvidence(
      createExtractionContext({
        pages: [
          {
            number: 1,
            textItems: [
              {
                id: 'inline',
                text: 'Restbetrag: 357,00 EUR',
                boundingBox: box(20, 100),
              },
              { id: 'below', text: '69,00 EUR', boundingBox: box(70, 86) },
            ],
          },
        ],
      }),
    )
    expect(observations.map((observation) => observation.amountMinor)).toEqual([
      35700, 6900,
    ])
    expect(observations.every((observation) => observation.ambiguous)).toBe(
      true,
    )
    expect(observations[0]?.source).toEqual({
      page: 1,
      sourceText: 'Restbetrag: 357,00 EUR\n69,00 EUR',
      sourceItemIds: ['inline', 'below'],
      boundingBox: { x: 20, y: 86, width: 90, height: 24 },
    })
  })

  it('finds competing split-currency amounts across an intervening unrelated row', async () => {
    const result = await runInvoiceExtraction({
      sourcePdf: pdf,
      pages: [
        {
          number: 1,
          textItems: [
            { id: 'label', text: 'Restbetrag:', boundingBox: box(20, 100) },
            { id: 'price-currency', text: 'EUR', boundingBox: box(100, 100) },
            { id: 'price-space', text: ' ', boundingBox: box(135, 100) },
            { id: 'price', text: '357,00', boundingBox: box(140, 100) },
            { id: 'unrelated', text: 'Notiz', boundingBox: box(300, 93) },
            { id: 'balance-currency', text: 'EUR', boundingBox: box(20, 86) },
            { id: 'balance-space', text: '\t', boundingBox: box(55, 86) },
            {
              id: 'balance',
              text: '69,00 ohne Abzug',
              boundingBox: box(60, 86),
            },
          ],
        },
      ],
    })
    const observations = result.draft!.payment.payableObservations!
    expect(observations.map((observation) => observation.amountMinor)).toEqual([
      35700, 6900,
    ])
    expect(observations.every((observation) => observation.ambiguous)).toBe(
      true,
    )
    expect(observations[0]?.source).toEqual({
      page: 1,
      sourceText: 'Restbetrag: EUR 357,00\nEUR 69,00 ohne Abzug',
      sourceItemIds: [
        'label',
        'price-currency',
        'price',
        'balance-currency',
        'balance',
      ],
      boundingBox: { x: 20, y: 86, width: 160, height: 24 },
    })
    let draft = reviewedProfileDraft()
    draft.payment.payableObservations = observations
    draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
    draft = confirmPaymentReview(draft)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Mehrdeutige/)
  })

  it('blocks ambiguous associations even when both candidate amounts agree', () => {
    const observations = extractPayableEvidence(
      createExtractionContext({
        pages: [
          {
            number: 1,
            textItems: [
              { id: 'label', text: 'Restbetrag:', boundingBox: box(20, 100) },
              { id: 'same', text: '357,00 EUR', boundingBox: box(120, 100) },
              { id: 'below', text: '357,00 EUR', boundingBox: box(70, 86) },
            ],
          },
        ],
      }),
    )
    let draft = reviewedProfileDraft()
    draft.payment.payableObservations = observations
    draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
    draft = confirmPaymentReview(draft)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Mehrdeutige/)
  })
})
