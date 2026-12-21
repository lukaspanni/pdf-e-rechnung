import { describe, expect, it } from 'vitest'
import {
  createExtractionContext,
  mapExtractionResultToDraft,
  runInvoiceExtraction,
} from '../src/index'
import type { DocumentModel, DocumentTextItem } from '@app/pdf-core'

const document: DocumentModel = {
  sourcePdf: new Uint8Array([37, 80, 68, 70]),
  pages: [
    {
      number: 1,
      textItems: [
        {
          id: 'first',
          text: 'Invoice date',
          boundingBox: { x: 10, y: 100, width: 60, height: 12 },
        },
        {
          id: 'date',
          text: '22.09.2026 CUSTOM-42',
          boundingBox: { x: 90, y: 100, width: 60, height: 12 },
        },
      ],
    },
  ],
}

describe('typed built-in extraction pipeline', () => {
  it('shares source bytes and lazily reuses parsed text and layout', () => {
    const context = createExtractionContext(document)

    expect(context.sourcePdf).toBe(document.sourcePdf)
    expect(context.normalizedText).toBe('Invoice date 22.09.2026 CUSTOM-42')
    expect(context.lines).toBe(context.lines)
    expect(context.blocks).toBe(context.blocks)
    expect(context.itemsById.get('date')).toBe(document.pages[0]?.textItems[1])
    expect(context.itemsByNormalizedText.get('invoice date')).toEqual([
      document.pages[0]?.textItems[0],
    ])
  })

  it('runs built-in extractors with shared context', async () => {
    const context = createExtractionContext(document)
    const result = await runInvoiceExtraction(context, {
      invoiceNumberPatterns: ['(CUSTOM-\\d+)'],
    })

    expect(result.candidates.dates[0]?.value).toBe('2026-09-22')
    expect(result.candidates.invoiceNumbers[0]?.value).toBe('CUSTOM-42')
    expect(result.candidates.invoiceNumbers[0]?.provenance).toMatchObject({
      source: 'pdf-text',
      pluginId: 'document-fields',
    })
  })

  it('runs VAT and labelled-total plugins by default', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            { id: 'net', text: 'Net total 100,00 EUR' },
            { id: 'tax', text: 'VAT 19,00 EUR 19%' },
            { id: 'gross', text: 'Grand total 119,00 EUR' },
          ],
        },
      ],
    })

    expect(result.candidates.netTotals[0]?.value.minor).toBe(10000)
    expect(result.candidates.taxTotals).toEqual([])
    expect(result.candidates.vatRows[0]?.value.tax?.value.minor).toBe(1900)
    expect(result.candidates.grossTotals[0]?.value.minor).toBe(11900)
    expect(result.candidates.taxRates[0]?.value).toBe(19)
    expect(result.candidates.netTotals[0]?.provenance?.pluginId).toBe(
      'labelled-totals',
    )
    expect(result.candidates.taxRates[0]?.provenance?.pluginId).toBe('vat')
  })

  it('keeps totals and split VAT evidence attributed to their original extractors', async () => {
    const cell = (
      id: string,
      text: string,
      x: number,
      y: number,
    ): DocumentTextItem => ({
      id,
      text,
      boundingBox: { x, y, width: text.length * 5, height: 10 },
    })
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            cell('net-label', 'N e t t o', 20, 220),
            cell('net-value', '100,00 EUR', 400, 220),
            cell('rate', '19', 20, 200),
            cell('percent', '%', 35, 200),
            cell('vat-label', 'MwSt', 50, 200),
            cell('aus', 'aus', 80, 200),
            cell('base', '100,00', 120, 200),
            cell('tax', '19,00', 400, 200),
            cell('tax-total', 'Umsatzsteuer gesamt 19,00 EUR', 20, 180),
            cell('gross', 'B r u t t o 119,00 EUR', 20, 160),
          ],
        },
      ],
    })
    expect(
      result.candidates.amounts.map(({ value, provenance }) => [
        value.minor,
        provenance?.pluginId,
      ]),
    ).toEqual([
      [10000, 'labelled-totals'],
      [11900, 'labelled-totals'],
      [1900, 'labelled-totals'],
    ])
    expect(result.candidates.taxTotals[0]).toMatchObject({
      value: { minor: 1900 },
      sourceItemIds: ['tax-total'],
      provenance: { source: 'pdf-text', pluginId: 'vat' },
    })
    expect(result.candidates.vatRows[0]).toMatchObject({
      provenance: { source: 'pdf-text', pluginId: 'vat' },
      value: {
        kind: 'complete',
        rate: {
          value: 1900,
          sourceItemIds: ['rate', 'percent', 'vat-label'],
          provenance: { pluginId: 'vat' },
        },
        base: {
          value: { minor: 10000 },
          sourceItemIds: ['aus', 'base'],
          provenance: { pluginId: 'vat' },
        },
        tax: {
          value: { minor: 1900 },
          sourceItemIds: ['vat-label', 'tax'],
          provenance: { pluginId: 'vat' },
        },
      },
    })
    const mapped = mapExtractionResultToDraft(result.candidates)
    expect(mapped.vatBreakdown).toEqual(result.draft!.vatBreakdown)
    expect(mapped.taxTotalMinor).toEqual(result.draft!.taxTotalMinor)
    expect(mapped.netTotalMinor.source?.sourceItemIds).toEqual([
      'net-label',
      'net-value',
    ])
  })

  it('keeps candidates and selects the ranked leader in the returned draft', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [{ id: 'invoice', text: 'Invoice number: RE-42' }],
        },
      ],
    })
    expect(result.candidates.invoiceNumbers[0]?.value).toBe('RE-42')
    expect(result.draft?.number.value).toBe(
      result.candidates.invoiceNumbers[0]?.value,
    )
  })
})
