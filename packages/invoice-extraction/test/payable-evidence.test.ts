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
  it.each([
    [['Zu zahlen: 69,00 EUR'], [6900]],
    [['Restbetrag:', '69,00 EUR'], [6900]],
    [
      ['Restbetrag: 69,00 EUR. Bei Zahlung innerhalb von 10 Tagen 2% Skonto'],
      [6900],
    ],
    [['Restbetrag: 69,00 EUR bei Zahlung mit 2 % Skonto'], [6900]],
    [['Skonto möglich, Zu zahlen: 69,00 EUR'], [6900]],
    [
      ['Zahlbetrag: 67,62 EUR bei 2 % Skonto, ohne Abzug zu zahlen: 69,00 EUR'],
      [6900],
    ],
    [
      [
        'Zahlbetrag: 67,62 EUR bei 2 % Skonto, Restbetrag: 69,00 EUR ohne Abzug',
      ],
      [6900],
    ],
    [
      ['Zahlbetrag: 67,62 EUR bei 2 % Skonto, regulär zu zahlen: 69,00 EUR'],
      [6900],
    ],
    [
      [
        'Zahlbetrag: 349,86 EUR (bei Zahlung innerhalb von 10 Tagen mit 2 % Skonto)',
      ],
      [],
    ],
    [['Bei Zahlung mit 2 % Skonto: Restbetrag: 349,86 EUR'], []],
    [
      [
        '2 % Skonto bei Zahlung innerhalb von 10 Tagen',
        'Zahlbetrag: 349,86 EUR',
      ],
      [],
    ],
    [
      [
        'Bei Zahlung innerhalb von 10 Tagen 2 % Skonto.',
        'Zahlbetrag: 349,86 EUR',
      ],
      [],
    ],
    [
      [
        'Bei Zahlung mit 2 % Skonto: Restbetrag: 349,86 EUR; ohne Abzug zu zahlen: 69,00 EUR',
      ],
      [6900],
    ],
    [
      [
        'Restbetrag: 69,00 EUR bei Zahlung mit 2 % Skonto; Zu zahlen: 357,00 EUR',
      ],
      [6900, 35700],
    ],
    [
      [
        'Bei Zahlung innerhalb von 10 Tagen 2% Skonto',
        'Zahlbetrag: 349,86 EUR',
      ],
      [],
    ],
    [
      [
        'Bei Zahlung innerhalb von 10 Tagen 2% Skonto',
        'Zahlbetrag: 349,86 EUR',
        'Restbetrag: 69,00 EUR',
      ],
      [6900],
    ],
    [
      [
        'Restbetrag: 69,00 EUR',
        'Bei Zahlung innerhalb von 10 Tagen 2% Skonto',
        'Zahlbetrag: 349,86 EUR',
      ],
      [6900],
    ],
    [
      ['Bei Zahlung innerhalb von 10 Tagen 2% Skonto', 'Restbetrag: 69,00 EUR'],
      [6900],
    ],
    [['Restbetrag:', '69,00 EUR Artikelnummer 123'], []],
  ])('recognizes adjacent rows %s', (texts, expected) => {
    const observations = extractPayableEvidence(
      createExtractionContext({
        pages: [
          {
            number: 1,
            textItems: texts.map((text, index) => ({
              id: `row-${index}`,
              text,
              boundingBox: box(10, 100 - index * 14),
            })),
          },
        ],
      }),
    )
    expect(observations.map((observation) => observation.amountMinor)).toEqual(
      expected,
    )
  })

  it('retains the source of a split balance and blocks contradictory manual review', async () => {
    const result = await runInvoiceExtraction({
      sourcePdf: pdf,
      pages: [
        {
          number: 1,
          textItems: [
            { id: 'label', text: 'Restbetrag:', boundingBox: box(10, 100) },
            { id: 'amount', text: '69,00 EUR', boundingBox: box(10, 86) },
          ],
        },
      ],
    })
    expect(result.draft!.payment.payableObservations).toMatchObject([
      {
        amountMinor: 6900,
        source: {
          page: 1,
          sourceItemIds: ['label', 'amount'],
          sourceText: 'Restbetrag:\n69,00',
          boundingBox: { x: 10, y: 86, width: 40, height: 24 },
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

  it('keeps unconditional wording in the excerpt and blocks a contradictory payable', async () => {
    const result = await runInvoiceExtraction({
      sourcePdf: pdf,
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: 'terms',
              text: 'Zahlbetrag: 67,62 EUR bei 2 % Skonto, ohne Abzug zu zahlen: 69,00 EUR',
              boundingBox: box(10, 100),
            },
          ],
        },
      ],
    })
    expect(result.draft!.payment.payableObservations).toMatchObject([
      {
        amountMinor: 6900,
        source: {
          sourceText: 'ohne Abzug zu zahlen: 69,00',
          sourceItemIds: ['terms'],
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

  it('does not associate a distant column and keeps only the actual split balance source', () => {
    const observations = extractPayableEvidence(
      createExtractionContext({
        pages: [
          {
            number: 1,
            textItems: [
              { id: 'label', text: 'Restbetrag:', boundingBox: box(10, 100) },
              {
                id: 'price-label',
                text: 'Einzelpreis',
                boundingBox: box(360, 100),
              },
              { id: 'price', text: '69,00 EUR', boundingBox: box(420, 100) },
              { id: 'balance', text: '357,00 EUR', boundingBox: box(10, 86) },
            ],
          },
        ],
      }),
    )
    expect(observations).toEqual([
      {
        amountMinor: 35700,
        source: {
          page: 1,
          sourceText: 'Restbetrag:\n357,00',
          sourceItemIds: ['label', 'balance'],
          boundingBox: { x: 10, y: 86, width: 40, height: 24 },
        },
      },
    ])
  })

  it('does not fabricate a balance from a distant same-row price without a continuation', () => {
    const observations = extractPayableEvidence(
      createExtractionContext({
        pages: [
          {
            number: 1,
            textItems: [
              { id: 'label', text: 'Restbetrag:', boundingBox: box(10, 100) },
              { id: 'price', text: '69,00 EUR', boundingBox: box(420, 100) },
            ],
          },
        ],
      }),
    )
    expect(observations).toEqual([])
  })

  it('keeps nearby same-row fragments and excludes unrelated item provenance', () => {
    const observations = extractPayableEvidence(
      createExtractionContext({
        pages: [
          {
            number: 1,
            textItems: [
              { id: 'label', text: 'Restbetrag:', boundingBox: box(10, 100) },
              { id: 'amount', text: 'EUR 69,00', boundingBox: box(60, 100) },
              { id: 'other', text: 'Notiz', boundingBox: box(120, 100) },
            ],
          },
        ],
      }),
    )
    expect(observations).toEqual([
      {
        amountMinor: 6900,
        source: {
          page: 1,
          sourceText: 'Restbetrag: EUR 69,00',
          sourceItemIds: ['label', 'amount'],
          boundingBox: { x: 10, y: 100, width: 90, height: 10 },
        },
      },
    ])
  })

  it('retains the preceding discount context when a later balance remains ambiguous', () => {
    const observations = extractPayableEvidence(
      createExtractionContext({
        pages: [
          {
            number: 1,
            textItems: [
              {
                id: 'condition',
                text: 'Bei Zahlung mit 2 % Skonto.',
                boundingBox: box(10, 100),
              },
              {
                id: 'balance',
                text: 'Restbetrag: 69,00 EUR',
                boundingBox: box(10, 86),
              },
            ],
          },
        ],
      }),
    )
    expect(observations).toEqual([
      {
        amountMinor: 6900,
        source: {
          page: 1,
          sourceText: 'Bei Zahlung mit 2 % Skonto.\nRestbetrag: 69,00',
          sourceItemIds: ['condition', 'balance'],
          boundingBox: { x: 10, y: 86, width: 40, height: 24 },
        },
      },
    ])
  })

  it('includes a trailing discount qualifier in ambiguous balance evidence', () => {
    const observations = extractPayableEvidence(
      createExtractionContext({
        pages: [
          {
            number: 1,
            textItems: [
              {
                id: 'balance',
                text: 'Restbetrag: 69,00 EUR bei Zahlung mit 2 % Skonto',
                boundingBox: box(10, 100),
              },
            ],
          },
        ],
      }),
    )
    expect(observations[0]?.source.sourceText).toBe(
      'Restbetrag: 69,00 EUR bei Zahlung mit 2 % Skonto',
    )
  })

  it('does not join unrelated rows, pages, or unpositioned fragments', () => {
    const observations = extractPayableEvidence(
      createExtractionContext({
        pages: [
          {
            number: 1,
            textItems: [
              { id: 'label', text: 'Restbetrag:', boundingBox: box(10, 100) },
              { id: 'distant', text: '69,00 EUR', boundingBox: box(10, 50) },
              { id: 'no-box-label', text: 'Zu zahlen:' },
              { id: 'no-box-amount', text: '69,00 EUR' },
            ],
          },
          {
            number: 2,
            textItems: [
              { id: 'next-page', text: '69,00 EUR', boundingBox: box(10, 40) },
            ],
          },
        ],
      }),
    )
    expect(observations).toEqual([])
  })

  it('retains contradictory page-qualified fragments after edits and same-PDF reruns', async () => {
    const first = await runInvoiceExtraction({
      sourcePdf: pdf,
      pages: [
        {
          number: 1,
          textItems: [
            { id: 'terms', text: 'Zahlbar sofort', boundingBox: box(10, 100) },
          ],
        },
        {
          number: 2,
          textItems: [
            { id: 'label', text: 'Restbetrag:', boundingBox: box(10, 100) },
            { id: 'amount', text: 'EUR 69,00', boundingBox: box(60, 100) },
          ],
        },
      ],
    })
    expect(first.draft!.payment.payableObservations).toMatchObject([
      {
        amountMinor: 6900,
        source: {
          page: 2,
          sourceItemIds: ['label', 'amount'],
          sourceText: 'Restbetrag: EUR 69,00',
        },
      },
    ])
    const rerun = await runInvoiceExtraction(
      { sourcePdf: pdf, pages: [] },
      { existingDraft: first.draft! },
    )
    expect(rerun.draft!.payment.latestPayableObservations).toEqual([])
    expect(rerun.draft!.payment.payableObservations).toEqual(
      first.draft!.payment.payableObservations,
    )
    let reviewed = reviewedProfileDraft()
    reviewed.payment.payableObservations =
      rerun.draft!.payment.payableObservations
    reviewed.payment.terms = editDraftField(
      reviewed.payment.terms,
      'Zahlbar sofort',
    )
    reviewed.payment.printedPayable = editDraftField(
      { status: 'missing' },
      35700,
    )
    reviewed = confirmPaymentReview(reviewed)
    expect(() => verifyInvoiceDraft(reviewed)).toThrow(/widersprechenden/)
    const other = await runInvoiceExtraction(
      { sourcePdf: new Uint8Array([37, 80, 68, 70, 45, 2]), pages: [] },
      { existingDraft: rerun.draft! },
    )
    expect(other.draft!.payment.payableObservations).toEqual([])
  })

  it('does not use a text-only identity to authorize PDF export', async () => {
    const result = await runInvoiceExtraction({ pages: [] })
    expect(result.draft!.documentIdentity).toMatch(/^text-sha256:/)
    expect(result.draft!.sourcePdfIdentity).toBeUndefined()
    let draft = reviewedProfileDraft()
    draft.documentIdentity = result.draft!.documentIdentity
    delete draft.sourcePdfIdentity
    draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
    draft = confirmPaymentReview(draft)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Identität der Quelldatei/)
  })
})
