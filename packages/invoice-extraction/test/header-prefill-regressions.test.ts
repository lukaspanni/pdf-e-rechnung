import { describe, expect, it } from 'vitest'
import {
  createExtractionContext,
  createSemanticDocument,
  extractAddressBlocks,
  mergeSemanticResult,
  runInvoiceExtraction,
} from '../src/index'
import type { DocumentModel, DocumentTextItem } from '@app/pdf-core'

const item = (
  id: string,
  text: string,
  x: number,
  y: number,
  width = 60,
): DocumentTextItem => ({
  id,
  text,
  boundingBox: { x, y, width, height: 10 },
})
const document = (textItems: Array<DocumentTextItem>): DocumentModel => ({
  pages: [{ number: 1, textItems }],
})
const address = (prefix: string, name: string, x: number, y: number) => [
  item(`${prefix}-name`, name, x, y),
  item(`${prefix}-street`, 'Birch Lane 7', x, y - 14),
  item(`${prefix}-city`, '12345 Exampletown', x, y - 28),
]

describe('reviewable header prefills', () => {
  it('prefers explicit invoice context over an unrelated order date independent of PDF item order', async () => {
    const items = [
      item('issue-label', 'Rechnungsdatum', 10, 500),
      item('order-date', 'Bestelldatum: 01.01.2026', 80, 500, 140),
      item('invoice-date', '15.02.2026', 10, 480),
    ]
    for (const order of [items, [...items].reverse()]) {
      const result = await runInvoiceExtraction(document(order))
      expect(result.draft.issueDate).toMatchObject({
        value: '2026-02-15',
        source: { sourceItemIds: ['invoice-date'] },
      })
      expect(
        result.candidates.dates.find(
          (candidate) => candidate.value === '2026-01-01',
        )?.certainty,
      ).toBe('low')
    }
  })

  it('prefills colliding issue dates without claiming certainty and keeps both candidates', async () => {
    const items = [
      item('label', 'Rechnungsdatum', 10, 500),
      item('a', '15.02.2026', 90, 500),
      item('b', '16.02.2026', 90, 500),
    ]
    for (const order of [items, [...items].reverse()]) {
      const result = await runInvoiceExtraction(document(order))
      expect(result.draft.issueDate).toMatchObject({
        value: '2026-02-15',
        status: 'uncertain',
        confidence: 'low',
      })
      expect(
        result.candidates.dates.map((candidate) => candidate.value),
      ).toEqual(['2026-02-15', '2026-02-16'])
    }
  })

  it('makes conflicting explicit dates reviewable', async () => {
    const result = await runInvoiceExtraction(
      document([
        item('first', 'Rechnungsdatum: 15.02.2026', 10, 500),
        item('second', 'Rechnungsdatum: 16.02.2026', 10, 480),
      ]),
    )
    expect(result.draft.issueDate.status).toBe('uncertain')
    expect(result.candidates.dates).toHaveLength(2)
  })

  it('prefers an unlabelled header date over a separately labelled order date', async () => {
    const items = [
      item('invoice-heading', 'Rechnung', 10, 540),
      item('order-label', 'Bestelldatum', 10, 510),
      item('order-date', '01.01.2026', 90, 510),
      item('header-date', '15.02.2026', 250, 500),
    ]
    for (const order of [items, [...items].reverse()]) {
      const result = await runInvoiceExtraction(document(order))
      expect(result.draft.issueDate).toMatchObject({
        value: '2026-02-15',
        status: 'uncertain',
        source: { sourceItemIds: ['header-date'] },
      })
      expect(
        result.candidates.dates.map((candidate) => candidate.value),
      ).toContain('2026-01-01')
    }
  })

  it('prefills a date equally claimed by different roles only as uncertain', async () => {
    const result = await runInvoiceExtraction(
      document([
        item('issue', 'Rechnungsdatum', 10, 500),
        item('delivery', 'Leistungsdatum', 10, 500),
        item('date', '15.02.2026', 90, 500),
      ]),
    )
    expect(result.draft.issueDate).toMatchObject({
      value: '2026-02-15',
      status: 'uncertain',
      confidence: 'low',
    })
    expect(result.candidates.deliveryDates).toEqual([])
  })

  it('links separate payment text by geometry rather than raw PDF adjacency', async () => {
    const items = [
      item('label', 'Zahlungsbedingungen:', 10, 500, 100),
      item('unrelated', 'Rechnungsnummer: INV-77', 10, 450, 160),
      item('terms', '30 Tage netto', 125, 500, 80),
    ]
    for (const order of [items, [...items].reverse()]) {
      const result = await runInvoiceExtraction(document(order))
      expect(result.draft.payment.terms).toMatchObject({
        value: '30 Tage netto',
        source: { sourceItemIds: ['label', 'terms'] },
      })
      expect(
        result.candidates.paymentTerms.map((candidate) => candidate.value),
      ).not.toContain('Rechnungsnummer: INV-77')
    }
  })

  it('does not borrow a distant or differently labelled payment-like item', async () => {
    const result = await runInvoiceExtraction(
      document([
        item('label', 'Payment terms:', 10, 500),
        item('invoice', 'Invoice date', 10, 300),
        item('other', '30 days', 90, 300),
      ]),
    )
    expect(
      result.candidates.paymentTerms.some(
        (candidate) => candidate.label === 'Payment terms:',
      ),
    ).toBe(false)
  })

  it('marks a geometry-free payment prefill uncertain', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            { id: 'value', text: '30 Tage netto' },
            { id: 'label', text: 'Zahlungsbedingungen:' },
          ],
        },
      ],
    })
    expect(result.draft.payment.terms).toMatchObject({
      value: '30 Tage netto',
      status: 'uncertain',
      confidence: 'low',
    })
  })

  it('prefills unassociated addresses as uncertain without losing unassigned evidence', async () => {
    const items = [
      ...address('first', 'First GmbH', 10, 500),
      ...address('second', 'Second AG', 220, 500),
      ...address('third', 'Third GmbH', 430, 500),
    ]
    for (const order of [items, [...items].reverse()]) {
      const input = document(order)
      const discovered = extractAddressBlocks(createExtractionContext(input))
      expect(discovered.unassigned).toHaveLength(3)
      const result = await runInvoiceExtraction(input)
      expect(result.draft.seller.name).toMatchObject({
        value: 'First GmbH',
        status: 'uncertain',
        confidence: 'low',
      })
      expect(result.draft.buyer.name).toMatchObject({
        value: 'Second AG',
        status: 'uncertain',
        confidence: 'low',
      })
      expect(
        discovered.unassigned.flatMap((entry) => entry.sourceItemIds),
      ).toContain('third-name')
    }
  })

  it('recognizes billing and issuer headings despite reversed raw order', async () => {
    const items = [
      item('buyer-label', 'Billing address:', 10, 514),
      ...address('buyer', 'First GmbH', 10, 500),
      item('seller-label', 'Rechnungsaussteller:', 220, 514),
      ...address('seller', 'Second AG', 220, 500),
    ]
    const result = await runInvoiceExtraction(document([...items].reverse()))
    expect(result.draft.buyer.name.value).toBe('First GmbH')
    expect(result.draft.seller.name.value).toBe('Second AG')
    expect(result.candidates.buyerBlocks[0]?.label).toBe('Billing address:')
    expect(result.candidates.sellerBlocks[0]?.label).toBe(
      'Rechnungsaussteller:',
    )
  })
})

describe('payment references in the extraction-to-draft path', () => {
  it('prefers explicit remittance over order and customer references regardless of item order', async () => {
    const items = [
      item('customer', 'Kundennummer: CUST-12', 10, 500),
      item('order', 'Bestellnummer: PO-34', 10, 480),
      item('payment', 'Verwendungszweck: PAY-56', 10, 460),
    ]
    for (const order of [items, [...items].reverse()]) {
      const result = await runInvoiceExtraction(document(order))
      expect(result.draft.payment.reference).toMatchObject({
        value: 'PAY-56',
        status: 'uncertain',
        source: { sourceItemIds: ['payment'] },
        alternatives: expect.arrayContaining([
          expect.objectContaining({
            value: 'PO-34',
            source: expect.objectContaining({ sourceItemIds: ['order'] }),
          }),
          expect.objectContaining({
            value: 'CUST-12',
            source: expect.objectContaining({ sourceItemIds: ['customer'] }),
          }),
        ]),
      })
    }
  })

  it.each(['Kundennummer: CUST-12', 'Bestellnummer: PO-34'])(
    'prefills %s with low confidence and source',
    async (text) => {
      const result = await runInvoiceExtraction(
        document([item('fallback', text, 10, 500)]),
      )
      expect(result.draft.payment.reference).toMatchObject({
        value: text.split(': ')[1],
        confidence: 'low',
        status: 'uncertain',
        source: { sourceItemIds: ['fallback'], sourceText: text },
      })
    },
  )

  it('associates split labels geometrically and does not steal invoice numbers', async () => {
    const items = [
      item('value', 'PO-34', 90, 500),
      item('invoice-value', 'INV-77', 90, 480),
      item('invoice-label', 'Rechnungsnummer', 10, 480),
      item('order-label', 'Bestellnummer', 10, 500),
    ]
    for (const order of [items, [...items].reverse()]) {
      const result = await runInvoiceExtraction(document(order))
      expect(result.draft.payment.reference).toMatchObject({
        value: 'PO-34',
        confidence: 'low',
        status: 'uncertain',
        source: { sourceItemIds: ['order-label', 'value'] },
      })
    }
  })

  it('retains a deterministic explicit reference when a semantic order fallback arrives', async () => {
    const input = document([item('order', 'Bestellnummer: PO-34', 10, 500)])
    const result = await runInvoiceExtraction(input)
    const draft = structuredClone(result.draft)
    draft.payment.reference = {
      value: 'PAY-56',
      status: 'extracted',
      confidence: 'high',
      extractionMethod: 'deterministic',
      source: {
        page: 1,
        sourceText: 'PAY-56',
        sourceItemIds: ['payment'],
        label: 'Verwendungszweck',
      },
    }
    const merged = mergeSemanticResult(
      draft,
      {
        fields: [
          {
            path: 'payment.reference',
            value: 'PO-34',
            confidence: 'high',
            sourceBlockIds: ['order'],
          },
        ],
      },
      createSemanticDocument(input, result),
      input,
    )
    expect(merged.payment.reference).toMatchObject({
      value: 'PAY-56',
      extractionMethod: 'deterministic',
      alternatives: [expect.objectContaining({ value: 'PO-34' })],
    })
  })

  it('upgrades a fallback when an explicit semantic reference arrives later', async () => {
    const input = document([
      item('order', 'Bestellnummer: PO-34', 10, 500),
      item('payment', 'Verwendungszweck: PAY-56', 10, 480),
    ])
    const result = await runInvoiceExtraction(input)
    const draft = structuredClone(result.draft)
    draft.payment.reference = { status: 'missing' }
    const merged = mergeSemanticResult(
      draft,
      {
        fields: [
          {
            path: 'payment.reference',
            value: 'PO-34',
            confidence: 'high',
            sourceBlockIds: ['order'],
          },
          {
            path: 'payment.reference',
            value: 'PAY-56',
            confidence: 'low',
            sourceBlockIds: ['payment'],
          },
        ],
      },
      createSemanticDocument(input, result),
      input,
    )
    expect(merged.payment.reference).toMatchObject({
      value: 'PAY-56',
      source: { sourceItemIds: ['payment'] },
      alternatives: [
        expect.objectContaining({
          value: 'PO-34',
          source: expect.objectContaining({ sourceItemIds: ['order'] }),
        }),
      ],
    })
  })

  it('recognizes semantic reference labels even when value evidence comes first', async () => {
    const input = document([
      item('payment-label', 'Verwendungszweck', 10, 500),
      item('payment-value', 'PAY-56', 90, 500),
      item('order', 'Bestellnummer: PO-34', 10, 480),
    ])
    const result = await runInvoiceExtraction(input)
    const draft = structuredClone(result.draft)
    draft.payment.reference = { status: 'missing' }
    const merged = mergeSemanticResult(
      draft,
      {
        fields: [
          {
            path: 'payment.reference',
            value: 'PAY-56',
            confidence: 'low',
            sourceBlockIds: ['payment-value', 'payment-label'],
          },
          {
            path: 'payment.reference',
            value: 'PO-34',
            confidence: 'high',
            sourceBlockIds: ['order'],
          },
          {
            path: 'payment.reference',
            value: 42,
            confidence: 'high',
            sourceBlockIds: ['payment-label'],
          },
        ],
      },
      createSemanticDocument(input, result),
      input,
    )
    expect(merged.payment.reference).toMatchObject({
      value: 'PAY-56',
      source: { label: 'Verwendungszweck' },
      alternatives: [expect.objectContaining({ value: 'PO-34' })],
    })
  })
})
