import { describe, expect, it } from 'vitest'
import { runInvoiceExtraction } from '../src/index'
import type { DocumentModel } from '@app/pdf-core'

function model(
  items: Array<{ id: string; text: string; x?: number; y?: number }>,
): DocumentModel {
  return {
    pages: [
      {
        number: 1,
        textItems: items.map((item) => ({
          id: item.id,
          text: item.text,
          boundingBox: {
            x: item.x ?? 100,
            y: item.y ?? 100,
            width: 100,
            height: 12,
          },
        })),
      },
    ],
  }
}

describe('payment terms extraction', () => {
  it('retains both split payment rows, including their printed amounts', async () => {
    const result = await runInvoiceExtraction(
      model([
        { id: 'a', text: 'innerhalb 10 Tagen', x: 10, y: 100 },
        { id: 'b', text: '2 % Skonto', x: 120, y: 100 },
        { id: 'c', text: '2,38 EUR', x: 230, y: 100 },
        { id: 'd', text: '116,62 EUR', x: 340, y: 100 },
        { id: 'e', text: '30 Tage netto', x: 10, y: 86 },
        { id: 'f', text: '119,00 EUR', x: 340, y: 86 },
        { id: 'other', text: 'Lieferung erfolgt später', x: 10, y: 70 },
      ]),
    )
    const terms = result.draft!.payment.terms
    expect(terms.value).toBe(
      'innerhalb 10 Tagen 2 % Skonto 2,38 EUR 116,62 EUR\n30 Tage netto 119,00 EUR',
    )
    expect(terms.source?.sourceItemIds).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
    expect(result.draft!.payment.conditions).toMatchObject({
      discount: {
        value: {
          days: 10,
          percentBasisPoints: 200,
          anchor: { kind: 'unknown' },
        },
        status: 'uncertain',
        source: { sourceItemIds: ['a', 'b', 'c', 'd'] },
      },
      net: {
        value: { days: 30, anchor: { kind: 'unknown' } },
        status: 'uncertain',
        source: { sourceItemIds: ['e', 'f'] },
      },
    })
    expect(
      result.draft!.payment.conditions?.discountAmountMinor,
    ).toBeUndefined()
    expect(
      result.draft!.payment.conditions?.discountedPayableAmountMinor,
    ).toBeUndefined()
    expect(
      result.draft!.payment.conditions?.netPayableAmountMinor,
    ).toBeUndefined()
    expect(result.draft!.dueDate.value).toBeUndefined()
  })

  it('retains split monetary tokens with the actual item evidence', async () => {
    const result = await runInvoiceExtraction(
      model([
        {
          id: 'terms',
          text: 'innerhalb 10 Tagen 2 % Skonto Skontobetrag:',
          x: 10,
          y: 100,
        },
        { id: 'a', text: '2', x: 120, y: 100 },
        { id: 'b', text: ',', x: 230, y: 100 },
        { id: 'c', text: '38 EUR', x: 340, y: 100 },
        { id: 'd', text: 'Zahlbetrag mit Skonto: 116,62 EUR', x: 450, y: 100 },
        { id: 'net', text: '30 Tage netto', x: 10, y: 86 },
        {
          id: 'full',
          text: 'Zahlbetrag ohne Skonto: 119,00 EUR',
          x: 260,
          y: 86,
        },
      ]),
    )
    expect(result.draft!.payment.conditions?.discountAmountMinor).toMatchObject(
      { value: 238, source: { sourceItemIds: ['a', 'b', 'c'] } },
    )
    expect(
      result.draft!.payment.conditions?.discountedPayableAmountMinor?.value,
    ).toBe(11662)
    expect(result.draft!.payment.conditions?.netPayableAmountMinor?.value).toBe(
      11900,
    )
  })

  it('recognizes independent absolute deadlines without treating the discount date as the due date', async () => {
    const result = await runInvoiceExtraction(
      model([
        { id: 'discount', text: 'bis 10.01.2026 2 % Skonto', x: 10, y: 100 },
        { id: 'net', text: 'zahlbar bis', x: 10, y: 86 },
        { id: 'day', text: '31.', x: 120, y: 86 },
        { id: 'month', text: '01.', x: 230, y: 86 },
        { id: 'year', text: '2026 netto', x: 340, y: 86 },
      ]),
    )
    expect(result.draft!.payment.conditions?.discount?.value).toMatchObject({
      kind: 'absolute',
      date: '2026-01-10',
      percentBasisPoints: 200,
    })
    expect(result.draft!.payment.conditions?.net?.value).toMatchObject({
      kind: 'absolute',
      date: '2026-01-31',
    })
    expect(result.draft!.dueDate.value).toBeUndefined()
    expect(result.draft!.payment.terms.source?.sourceItemIds).toEqual([
      'discount',
      'net',
      'day',
      'month',
      'year',
    ])
  })

  it('does not promote a labelled discount deadline to the invoice due date', async () => {
    const result = await runInvoiceExtraction(
      model([
        { id: 'terms', text: 'Skonto fällig am 10.01.2026 2 %', x: 10, y: 100 },
      ]),
    )
    expect(result.candidates.dueDates).toEqual([])
    expect(result.draft!.dueDate.value).toBeUndefined()
    expect(result.draft!.payment.conditions?.discount?.value).toMatchObject({
      kind: 'absolute',
      date: '2026-01-10',
    })
  })

  it('does not promote other conditional deadlines to an unconditional due date', async () => {
    const result = await runInvoiceExtraction(
      model([
        {
          id: 'terms',
          text: 'zahlbar bis 31.01.2026 bei Vorauszahlung',
          x: 10,
          y: 100,
        },
      ]),
    )
    expect(result.candidates.dueDates).toEqual([])
    expect(result.draft!.payment.conditions?.net).toBeUndefined()
  })

  it('keeps an unboxed explicit English deadline reviewable', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [{ id: 'terms', text: 'Payment due by 2026-01-31' }],
        },
      ],
    })
    expect(result.draft!.payment.terms.value).toBe('Payment due by 2026-01-31')
    expect(result.draft!.payment.conditions?.net?.value).toEqual({
      kind: 'absolute',
      date: '2026-01-31',
    })
    expect(
      result.draft!.payment.conditions?.net?.source?.sourceItemIds,
    ).toEqual(['terms'])
  })

  it('preserves reviewed printed amounts and evidence on same-document retry', async () => {
    const document = model([
      {
        id: 'terms',
        text: 'innerhalb 10 Tagen 2 % Skonto Skontobetrag: 2,38 EUR Zahlbetrag mit Skonto: 116,62 EUR',
        x: 10,
        y: 100,
      },
      {
        id: 'net',
        text: '30 Tage netto Zahlbetrag ohne Skonto: 119,00 EUR',
        x: 10,
        y: 86,
      },
    ])
    const first = await runInvoiceExtraction(document)
    const previous = structuredClone(first.draft!)
    previous.payment.conditions!.discountAmountMinor!.status = 'user-confirmed'
    previous.payment.conditions!.discountedPayableAmountMinor!.status =
      'user-edited'
    previous.payment.conditions!.discountedPayableAmountMinor!.value = 11661
    const repeated = await runInvoiceExtraction(document, {
      existingDraft: previous,
    })
    expect(
      repeated.draft!.payment.conditions?.discountAmountMinor,
    ).toMatchObject({
      value: 238,
      status: 'user-confirmed',
      source: { sourceItemIds: ['terms'] },
    })
    expect(
      repeated.draft!.payment.conditions?.discountedPayableAmountMinor,
    ).toMatchObject({ value: 11661, status: 'user-edited' })
  })

  it('retains an inline discount and alternative net clause', async () => {
    const text = 'innerhalb von 10 Tagen 2 % Skonto, ansonsten 30 Tage netto'
    const result = await runInvoiceExtraction(model([{ id: 'terms', text }]))
    expect(result.draft!.payment.terms.value).toBe(text)
    expect(result.draft!.payment.conditions?.discount?.value?.days).toBe(10)
    expect(result.draft!.payment.conditions?.net?.value?.days).toBe(30)
  })

  it('joins a discount condition split between adjacent rows', async () => {
    const result = await runInvoiceExtraction(
      model([
        { id: 'a', text: 'innerhalb 10 Tagen', x: 10, y: 100 },
        { id: 'b', text: '2 % Skonto 2,38 EUR', x: 10, y: 86 },
        { id: 'c', text: '30 Tage netto 119,00 EUR', x: 10, y: 72 },
      ]),
    )
    expect(result.draft!.payment.terms.value).toBe(
      'innerhalb 10 Tagen\n2 % Skonto 2,38 EUR\n30 Tage netto 119,00 EUR',
    )
    expect(result.draft!.payment.conditions?.discount?.value?.days).toBe(10)
    expect(result.draft!.payment.conditions?.net?.value?.days).toBe(30)
    expect(result.draft!.payment.terms.source?.sourceItemIds).toEqual([
      'a',
      'b',
      'c',
    ])
  })

  it('extracts German payment terms from invoice prose split across lines', async () => {
    const document = model([
      { id: 'thanks', text: 'Vielen Dank für die Zusammenarbeit.' },
      {
        id: 'prose-one',
        text: 'Die Rechnungssumme überweisen Sie bitte',
        y: 86,
      },
      { id: 'prose-two', text: 'innerhalb von 14 Tagen ohne Abzug', y: 72 },
      { id: 'prose-three', text: 'auf mein unten genanntes Konto.', y: 58 },
    ])

    const result = await runInvoiceExtraction(document)

    expect(result.candidates.paymentTerms[0]).toMatchObject({
      value:
        'Die Rechnungssumme überweisen Sie bitte\ninnerhalb von 14 Tagen ohne Abzug\nauf mein unten genanntes Konto.',
      certainty: 'medium',
      page: 1,
      sourceText: expect.stringContaining('innerhalb von 14 Tagen ohne Abzug'),
      sourceItemIds: expect.arrayContaining(['prose-two']),
      provenance: { pluginId: 'payment-terms', source: 'pdf-text' },
    })
  })

  it('extracts English prose and labelled terms', async () => {
    const result = await runInvoiceExtraction(
      model([
        { id: 'english', text: 'Please pay within 30 days without deduction.' },
        { id: 'label', text: 'Payment terms: Net 14', y: 70 },
      ]),
    )

    expect(result.candidates.paymentTerms.map(({ value }) => value)).toEqual([
      'Net 14',
      'Please pay within 30 days without deduction.',
    ])
    expect(result.candidates.paymentTerms[0]?.certainty).toBe('high')
  })

  it('includes prose payment terms in the configured extraction result', async () => {
    const result = await runInvoiceExtraction(
      model([{ id: 'terms', text: 'innerhalb von 14 Tagen ohne Abzug' }]),
    )

    expect(result.candidates.paymentTerms.map(({ value }) => value)).toEqual([
      'innerhalb von 14 Tagen ohne Abzug',
    ])
  })

  it('ignores prose that does not state a supported payment duration', async () => {
    const result = await runInvoiceExtraction(
      model([
        { id: 'terms', text: 'Bitte überweisen Sie den Rechnungsbetrag.' },
      ]),
    )

    expect(result.candidates.paymentTerms).toEqual([])
  })

  it('prefers labelled terms over an earlier unrelated date and preserves evidence', async () => {
    const items = [
      { id: 'date', text: 'Lieferung fällig am 31.01.2026', y: 120 },
      { id: 'terms', text: 'Zahlungsbedingungen: 30 Tage netto', y: 80 },
    ]
    for (const order of [items, [...items].reverse()]) {
      const result = await runInvoiceExtraction(model(order))
      expect(result.draft.payment.terms).toMatchObject({
        value: '30 Tage netto',
        source: {
          sourceItemIds: ['terms'],
          sourceText: 'Zahlungsbedingungen: 30 Tage netto',
          provenance: { pluginId: 'payment-terms', source: 'pdf-text' },
        },
      })
      expect(
        result.candidates.paymentTerms.map((entry) => entry.value),
      ).not.toContain('Lieferung fällig am 31.01.2026')
    }
  })

  it('prefers payment terms to a generic absolute deadline while retaining the date candidate', async () => {
    const result = await runInvoiceExtraction(
      model([
        { id: 'date', text: 'fällig am 31.01.2026', y: 120 },
        { id: 'terms', text: '30 Tage netto', y: 80 },
      ]),
    )
    expect(result.draft.payment.terms).toMatchObject({
      value: '30 Tage netto',
      source: { sourceItemIds: ['terms'] },
    })
    expect(
      result.candidates.paymentTerms.map((entry) => entry.value),
    ).toContain('fällig am 31.01.2026')
  })

  it('prefers explicit labelled terms over a generic absolute deadline', async () => {
    const result = await runInvoiceExtraction(
      model([
        { id: 'date', text: 'fällig am 31.01.2026', y: 120 },
        { id: 'terms', text: 'Payment terms: Net 14', y: 80 },
      ]),
    )
    expect(result.draft.payment.terms).toMatchObject({
      value: 'Net 14',
      source: { sourceItemIds: ['terms'] },
    })
    expect(
      result.candidates.paymentTerms.map((entry) => entry.value),
    ).toContain('fällig am 31.01.2026')
  })

  it('does not extract an unrelated delivery deadline even without geometry', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [{ id: 'date', text: 'Lieferung fällig am 31.01.2026' }],
        },
      ],
    })
    expect(result.candidates.paymentTerms).toEqual([])
    expect(result.draft.payment.terms.status).toBe('missing')
  })
})
