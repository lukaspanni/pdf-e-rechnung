import { describe, expect, it } from 'vitest'
import { validateInvoiceDraft } from '@app/invoice-core'
import {
  mapExtractionResultToDraft,
  normalizeCurrency,
  normalizeIban,
  normalizeVatId,
  parseAmount,
  parseDate,
  parseTaxRate,
  runInvoiceExtraction,
} from '../src/index.ts'
import type { DocumentModel } from '@app/pdf-core'
import type { LineItemExtractionOptions } from '../src/index'

function document(
  items: DocumentModel['pages'][number]['textItems'],
): DocumentModel {
  return { pages: [{ number: 1, textItems: items }] }
}

const box = (x: number, y = 100) => ({ x, y, width: 60, height: 12 })

async function extractWithPlugins(
  input: DocumentModel,
  lineItems?: LineItemExtractionOptions,
) {
  const result = await runInvoiceExtraction(input, { lineItems })
  return result.candidates
}

describe('normalizers', () => {
  it('recognizes and normalizes an IBAN', () => {
    expect(normalizeIban('DE89 3704 0044 0532 0130 00')).toBe(
      'DE89370400440532013000',
    )
    expect(normalizeIban('DE00 3704 0044 0532 0130 00')).toBeNull()
  })

  it('recognizes VAT IDs and currencies', () => {
    expect(normalizeVatId('DE 123456789')).toBe('DE123456789')
    expect(normalizeCurrency('€')).toBe('EUR')
    expect(normalizeCurrency('EUR')).toBe('EUR')
  })

  it('parses calendar dates, decimal formats, and VAT rates', () => {
    expect(parseDate('22.09.2026')).toBe('2026-09-22')
    expect(parseDate('2026-02-29')).toBeNull()
    expect(parseAmount('1.000,00')).toBe(100000)
    expect(parseAmount('1,000.00')).toBe(100000)
    expect(parseAmount('1.000')).toBe(100000)
    expect(parseAmount('1,000')).toBe(100000)
    expect(parseAmount('1200 EUR')).toBeNull()
    expect(parseAmount('1200')).toBe(120000)
    expect(parseTaxRate('19,0%')).toBe(19)
  })
})

describe('configured invoice extraction', () => {
  it('preserves source locations and boosts nearby labelled values', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'label', text: 'Rechnungsdatum', boundingBox: box(10) },
        { id: 'date', text: '22.09.2026', boundingBox: box(90) },
        { id: 'iban-label', text: 'IBAN', boundingBox: box(10, 70) },
        {
          id: 'iban',
          text: 'DE89 3704 0044 0532 0130 00',
          boundingBox: box(90, 70),
        },
        { id: 'vat', text: 'USt-IdNr. DE123456789', boundingBox: box(10, 40) },
        { id: 'total', text: 'Gesamt 1.190,00 EUR', boundingBox: box(10, 10) },
        { id: 'rate', text: 'MwSt 19%', boundingBox: box(10, 0) },
      ]),
    )

    expect(result.dates[0]).toMatchObject({
      value: '2026-09-22',
      certainty: 'high',
      page: 1,
      sourceItemIds: ['date'],
      boundingBox: box(90),
    })
    expect(result.ibans[0]).toMatchObject({
      value: 'DE89370400440532013000',
      certainty: 'high',
    })
    expect(result.vatIds[0]?.value).toBe('DE123456789')
    expect(result.amounts).toEqual([])
    expect(result.taxRates[0]?.value).toBe(19)
    expect(result.currencies.map((candidate) => candidate.value)).toEqual([
      'EUR',
    ])
  })

  it('returns dates as candidates and deduplicates repeated values', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'first', text: '22.09.2026', boundingBox: box(10) },
        { id: 'repeat', text: '22.09.2026', boundingBox: box(10, 80) },
        { id: 'second', text: '30.09.2026', boundingBox: box(10, 60) },
        { id: 'third', text: '14.10.2026', boundingBox: box(10, 40) },
      ]),
    )

    expect(result.dates.map((candidate) => candidate.value)).toEqual([
      '2026-09-22',
      '2026-09-30',
      '2026-10-14',
    ])
  })

  it('uses an invoice-number label only when it has a simple nearby value', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'number-label', text: 'Invoice No.', boundingBox: box(10) },
        { id: 'number', text: 'INV-2026-42', boundingBox: box(90) },
      ]),
    )

    expect(result.invoiceNumbers[0]).toMatchObject({
      value: 'INV-2026-42',
      certainty: 'high',
    })
  })

  it('extracts explicit Rechnung Nr and Nummer aliases with value evidence', async () => {
    for (const text of [
      'Rechnung Nr: TEST-1001',
      'Rechnung Nr. TEST-1001',
      'Rechnung Nummer: TEST-1001',
      'Rechnung-Nr.: TEST-1001',
      '  Rechnung Nr: TEST-1001  ',
    ]) {
      const result = await runInvoiceExtraction(
        document([{ id: 'header', text, boundingBox: box(10) }]),
      )
      expect(result.candidates.invoiceNumbers[0]).toMatchObject({
        value: 'TEST-1001',
        certainty: 'high',
        sourceText: text,
        sourceItemIds: ['header'],
        boundingBox: box(10),
      })
      expect(result.draft.number).toMatchObject({
        value: 'TEST-1001',
        extractionMethod: 'deterministic',
        source: { sourceItemIds: ['header'] },
      })
    }
    const separate = await runInvoiceExtraction(
      document([
        { id: 'value', text: 'TEST-1001', boundingBox: box(90) },
        { id: 'label', text: 'Rechnung Nr:', boundingBox: box(10) },
      ]),
    )
    expect(separate.draft.number).toMatchObject({
      value: 'TEST-1001',
      source: { sourceText: 'TEST-1001', sourceItemIds: ['value'] },
    })
    const competing = await runInvoiceExtraction(
      document([
        { id: 'label', text: 'Rechnung Nr:', boundingBox: box(10, 120) },
        {
          id: 'customer-label',
          text: 'Kundennummer',
          boundingBox: box(10, 100),
        },
        { id: 'customer-value', text: 'CUST-99', boundingBox: box(90, 100) },
      ]),
    )
    expect(competing.candidates.invoiceNumbers).toEqual([])
    expect(competing.draft.number.value).toBeUndefined()
  })

  it('does not let semantic fallback turn ambiguous prose or dates into invoice numbers', async () => {
    for (const text of [
      'Rechnung der Beratung',
      'Rechnung Nr:',
      'Rechnung Nr: 20.04.2025',
      'Rechnung Nr: 20/04/2025',
      'Rechnung Nr: 2025-04-20',
      'Rechnung Nr: der Beratung',
      'Rechnung Nummerierung: TEST-1001',
    ]) {
      const result = await runInvoiceExtraction(
        document([{ id: 'text', text }]),
      )
      expect(result.candidates.invoiceNumbers).toEqual([])
      expect(result.draft.number.value).toBeUndefined()
    }
  })

  it('associates header number and date by geometry, not PDF item order', async () => {
    const items = [
      { id: 'title', text: 'Rechnung', boundingBox: box(10, 500) },
      { id: 'customer', text: 'CUST-73', boundingBox: box(160, 460) },
      { id: 'number', text: 'INV-42', boundingBox: box(10, 460) },
      { id: 'number-label', text: 'Nummer', boundingBox: box(10, 480) },
      {
        id: 'customer-label',
        text: 'Kundennummer',
        boundingBox: box(160, 480),
      },
      { id: 'date', text: '12.03.2025', boundingBox: box(310, 460) },
      { id: 'date-label', text: 'Datum', boundingBox: box(310, 480) },
      { id: 'slip-title', text: 'Lieferschein', boundingBox: box(10, 250) },
      { id: 'slip-label', text: 'Datum', boundingBox: box(10, 230) },
      { id: 'slip-date', text: '19.03.2025', boundingBox: box(10, 210) },
    ]
    for (const ordered of [items, [...items].reverse()]) {
      const result = await runInvoiceExtraction(document(ordered))
      expect(result.candidates.invoiceNumbers[0]).toMatchObject({
        value: 'INV-42',
        sourceText: 'INV-42',
        sourceItemIds: ['number'],
        boundingBox: box(10, 460),
        label: 'Nummer',
      })
      expect(
        result.candidates.invoiceNumbers.map((item) => item.value),
      ).not.toContain('CUST-73')
      expect(result.candidates.dates[0]).toMatchObject({
        value: '2025-03-12',
        sourceText: '12.03.2025',
        sourceItemIds: ['date'],
        boundingBox: box(310, 460),
        label: 'Datum',
      })
      expect(result.candidates.dates.map((item) => item.value)).not.toContain(
        '2025-03-19',
      )
      expect(result.candidates.deliveryDates).toEqual([])
      const draft = mapExtractionResultToDraft(result)
      expect(draft.number.source?.sourceItemIds).toContain('number')
      expect(draft.issueDate.source?.sourceItemIds).toContain('date')
      const previous = structuredClone(result.draft)
      previous.number = {
        ...previous.number,
        value: 'EDITED',
        status: 'user-edited',
      }
      previous.issueDate = {
        ...previous.issueDate,
        value: '2025-01-01',
        status: 'user-confirmed',
      }
      const rerun = await runInvoiceExtraction(document(ordered), {
        existingDraft: previous,
      })
      expect(rerun.draft.number).toEqual(previous.number)
      expect(rerun.draft.issueDate).toEqual(previous.issueDate)
    }
  })

  it('rejects prose, competing references and unsupported geometry', async () => {
    const result = await extractWithPlugins({
      pages: [
        {
          number: 1,
          textItems: [
            { id: 'prose', text: 'Rechnung der Beratung' },
            { id: 'label', text: 'Invoice No.', boundingBox: box(10, 500) },
            {
              id: 'reference-label',
              text: 'Order number',
              boundingBox: box(10, 480),
            },
            { id: 'reference', text: 'PO-34', boundingBox: box(90, 480) },
            { id: 'distant', text: 'INV-99', boundingBox: box(400, 500) },
            { id: 'no-box-label', text: 'Rechnungsnummer' },
            { id: 'no-box-value', text: 'INV-88' },
            {
              id: 'date-label',
              text: 'Rechnungsdatum',
              boundingBox: box(10, 300),
            },
            { id: 'far-date', text: '01.02.2025', boundingBox: box(400, 300) },
          ],
        },
        {
          number: 2,
          textItems: [
            { id: 'other-page', text: 'INV-55', boundingBox: box(90, 500) },
            { id: 'other-date', text: '02.02.2025', boundingBox: box(90, 300) },
          ],
        },
      ],
    })
    expect(result.invoiceNumbers).toEqual([])
    expect(result.dates.every((date) => date.certainty !== 'high')).toBe(true)
    expect(result.deliveryDates).toEqual([])
  })

  it('pairs same-row values despite different box heights', async () => {
    const result = await extractWithPlugins(
      document([
        {
          id: 'value',
          text: 'INV-42',
          boundingBox: { x: 90, y: 96, width: 50, height: 20 },
        },
        {
          id: 'label',
          text: 'Rechnungs-Nr.',
          boundingBox: { x: 10, y: 100, width: 70, height: 10 },
        },
      ]),
    )
    expect(result.invoiceNumbers[0]).toMatchObject({
      value: 'INV-42',
      sourceItemIds: ['value'],
    })
  })

  it('recognizes a spaced invoice heading without confusing an inline slip reference for a section', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'title', text: 'R e c h n u n g', boundingBox: box(10, 500) },
        {
          id: 'slip-reference',
          text: 'Lieferschein: 21.04.2025',
          boundingBox: box(300, 480),
        },
        { id: 'number', text: 'INV-42', boundingBox: box(90, 460) },
        { id: 'date', text: '20.04.2025', boundingBox: box(260, 460) },
        { id: 'number-label', text: 'Nummer', boundingBox: box(10, 460) },
        { id: 'date-label', text: 'Datum', boundingBox: box(180, 460) },
      ]),
    )
    expect(result.invoiceNumbers[0]).toMatchObject({
      value: 'INV-42',
      sourceItemIds: ['number'],
    })
    expect(result.dates.map((item) => item.value)).toEqual(['2025-04-20'])
    expect(result.dates[0]).toMatchObject({
      certainty: 'medium',
      sourceItemIds: ['date'],
    })
  })

  it('ranks an explicit invoice date above a generic header date', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'title', text: 'Invoice', boundingBox: box(10, 500) },
        {
          id: 'generic-date',
          text: 'Datum: 20.04.2025',
          boundingBox: box(10, 480),
        },
        {
          id: 'explicit-label',
          text: 'Rechnungsdatum',
          boundingBox: box(10, 450),
        },
        { id: 'explicit-date', text: '21.04.2025', boundingBox: box(90, 450) },
      ]),
    )
    expect(result.dates.map((item) => item.value)).toEqual([
      '2025-04-21',
      '2025-04-20',
    ])
  })

  it('does not promote detached or geometry-free slip dates', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'title', text: 'Invoice', boundingBox: box(10, 500) },
        {
          id: 'invoice-date',
          text: 'Datum: 20.04.2025',
          boundingBox: box(10, 480),
        },
        { id: 'slip', text: 'Lieferschein', boundingBox: box(10, 300) },
        { id: 'slip-date-label', text: 'Datum', boundingBox: box(10, 280) },
        { id: 'detached-date', text: '21.04.2025', boundingBox: box(10, 200) },
        { id: 'unboxed-date', text: '22.04.2025' },
      ]),
    )
    expect(result.dates.map((item) => item.value)).toEqual(['2025-04-20'])
    expect(result.deliveryDates).toEqual([])
  })

  it('does not guess between multiple inline dates or date roles', async () => {
    const result = await extractWithPlugins(
      document([
        {
          id: 'ambiguous',
          text: 'Rechnungsdatum 20.04.2025 Leistungsdatum 21.04.2025',
        },
      ]),
    )
    expect(result.dates).toEqual([])
    expect(result.deliveryDates).toEqual([])
  })

  it('does not treat a slash-formatted date as an invoice number', async () => {
    for (const date of ['20/04/2025', '2025/04/20']) {
      const result = await extractWithPlugins(
        document([
          { id: 'label', text: 'Invoice No.', boundingBox: box(10) },
          { id: 'date', text: date, boundingBox: box(90) },
        ]),
      )
      expect(result.invoiceNumbers).toEqual([])
    }
  })

  it('does not assign a separate date range or borrow a date after an invalid inline date', async () => {
    const range = await extractWithPlugins(
      document([
        { id: 'label', text: 'Leistungsdatum', boundingBox: box(10) },
        {
          id: 'range',
          text: '20.04.2025 - 21.04.2025',
          boundingBox: box(90),
        },
      ]),
    )
    expect(range.deliveryDates).toEqual([])
    expect(range.dates).toEqual([])

    const invalid = await extractWithPlugins(
      document([
        {
          id: 'label',
          text: 'Rechnungsdatum: 30.02.2025',
          boundingBox: box(10),
        },
        { id: 'other', text: '21.04.2025', boundingBox: box(90) },
      ]),
    )
    expect(invalid.dates.every((date) => date.certainty !== 'high')).toBe(true)
  })

  it('offers a date equally claimed by different roles only as uncertain', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'issue', text: 'Rechnungsdatum', boundingBox: box(10, 120) },
        { id: 'delivery', text: 'Leistungsdatum', boundingBox: box(10, 120) },
        { id: 'date', text: '20.04.2025', boundingBox: box(90, 120) },
      ]),
    )
    expect(result.dates).toMatchObject([
      { value: '2025-04-20', certainty: 'low', sourceItemIds: ['date'] },
    ])
    expect(result.deliveryDates).toEqual([])
    expect(mapExtractionResultToDraft(result).issueDate).toMatchObject({
      value: '2025-04-20',
      status: 'uncertain',
      confidence: 'low',
    })
  })

  it('retains equally close date readings as uncertain alternatives', async () => {
    const items = [
      { id: 'number-label', text: 'Invoice No.', boundingBox: box(10, 200) },
      { id: 'number-a', text: 'INV-42', boundingBox: box(90, 200) },
      { id: 'number-b', text: 'INV-43', boundingBox: box(90, 200) },
      { id: 'date-label', text: 'Rechnungsdatum', boundingBox: box(10, 100) },
      { id: 'date-a', text: '20.04.2025', boundingBox: box(90, 100) },
      { id: 'date-b', text: '21.04.2025', boundingBox: box(90, 100) },
    ]
    for (const ordered of [items, [...items].reverse()]) {
      const result = await extractWithPlugins(document(ordered))
      expect(result.invoiceNumbers).toEqual([])
      expect(result.dates).toMatchObject([
        { value: '2025-04-20', certainty: 'low' },
        { value: '2025-04-21', certainty: 'low' },
      ])
      expect(mapExtractionResultToDraft(result).issueDate).toMatchObject({
        value: '2025-04-20',
        status: 'uncertain',
        alternatives: [
          { value: '2025-04-21', source: { sourceItemIds: ['date-b'] } },
        ],
      })
    }
  })

  it('retains the closest evidence when a labelled value is repeated', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'near-label', text: 'Rechnungsdatum', boundingBox: box(10, 120) },
        { id: 'near-date', text: '20.04.2025', boundingBox: box(72, 120) },
        { id: 'far-label', text: 'Rechnungsdatum', boundingBox: box(10, 80) },
        { id: 'far-date', text: '20.04.2025', boundingBox: box(130, 80) },
      ]),
    )
    expect(result.dates[0]).toMatchObject({
      value: '2025-04-20',
      sourceItemIds: ['near-date'],
      boundingBox: box(72, 120),
    })
  })

  it('does not infer EU currency from adjacent version or reference text', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'reference', text: 'Version 12.34', boundingBox: box(10) },
        { id: 'eu', text: 'EU', boundingBox: box(72) },
      ]),
    )
    expect(result.currencies).toEqual([])
  })

  it('ranks integer amounts with recognised currency above incidental mentions', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'mention', text: 'Payment in USD', boundingBox: box(10, 200) },
        { id: 'total', text: 'Gesamt 1200 EUR', boundingBox: box(10, 100) },
      ]),
    )
    expect(result.currencies[0]).toMatchObject({
      value: 'EUR',
      sourceItemIds: ['total'],
      certainty: 'medium',
    })

    const split = await extractWithPlugins(
      document([
        { id: 'amount', text: '1200', boundingBox: box(10) },
        { id: 'currency', text: 'eur', boundingBox: box(72) },
      ]),
    )
    expect(split.currencies[0]).toMatchObject({
      value: 'EUR',
      sourceItemIds: ['currency', 'amount'],
      certainty: 'medium',
    })

    const prefix = await extractWithPlugins(
      document([{ id: 'amount', text: 'Total EUR 1200' }]),
    )
    expect(prefix.currencies[0]).toMatchObject({
      value: 'EUR',
      sourceItemIds: ['amount'],
      certainty: 'medium',
    })
  })

  it('preserves header extraction for the tracked sample invoice layout', async () => {
    const result = await runInvoiceExtraction(
      document([
        {
          id: 'heading',
          text: 'Rechnung #RE-2026-0042',
          boundingBox: box(10, 500),
        },
        { id: 'date', text: 'Berlin, 28.09.2026', boundingBox: box(350, 500) },
        { id: 'line', text: '210,08€', boundingBox: box(440, 476) },
        { id: 'total-label', text: 'Gesamt:', boundingBox: box(385, 392) },
        { id: 'total', text: '300,00€', boundingBox: box(454, 392) },
      ]),
    )
    expect(result.draft.number.value).toBe('RE-2026-0042')
    expect(result.draft.issueDate.value).toBe('2026-09-28')
    expect(result.draft.currency).toMatchObject({
      value: 'EUR',
      source: { sourceItemIds: ['total'] },
    })
  })

  it('links currency to nearby money and keeps contextual EU uncertain', async () => {
    expect(normalizeCurrency('EU')).toBeNull()
    const result = await runInvoiceExtraction(
      document([
        { id: 'mention', text: 'Payment in USD', boundingBox: box(10, 500) },
        { id: 'gross-label', text: 'Gesamt', boundingBox: box(10, 200) },
        { id: 'amount', text: '125,50', boundingBox: box(110, 200) },
        {
          id: 'currency',
          text: 'EU',
          boundingBox: { x: 172, y: 200, width: 15, height: 12 },
        },
        { id: 'prose-eu', text: 'EU regulations', boundingBox: box(10, 100) },
        { id: 'far-eu', text: 'EU', boundingBox: box(300, 100) },
      ]),
    )
    expect(result.candidates.currencies[0]).toMatchObject({
      value: 'EUR',
      certainty: 'low',
      sourceText: 'EU',
      sourceItemIds: ['currency', 'amount'],
    })
    expect(
      result.candidates.currencies.filter((item) => item.value === 'EUR'),
    ).toHaveLength(1)
    expect(mapExtractionResultToDraft(result).currency).toMatchObject({
      value: 'EUR',
      status: 'uncertain',
    })
    const recognized = await extractWithPlugins(
      document([
        { id: 'amount', text: '52,10', boundingBox: box(10) },
        { id: 'currency', text: '€', boundingBox: box(72) },
      ]),
    )
    expect(recognized.currencies[0]).toMatchObject({
      value: 'EUR',
      sourceItemIds: ['currency', 'amount'],
    })
    const unrelated = await extractWithPlugins(
      document([
        { id: 'far-eu', text: 'EU', boundingBox: box(300, 100) },
        { id: 'prose-eu', text: 'EU regulations', boundingBox: box(10, 100) },
        { id: 'amount', text: '52,10', boundingBox: box(10, 50) },
      ]),
    )
    expect(unrelated.currencies).toEqual([])
  })

  it('recognizes German invoice numbers following Rechnung with a separator', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'number', text: 'Rechnung #RE-2026-0042', boundingBox: box(10) },
      ]),
    )

    expect(result.invoiceNumbers[0]).toMatchObject({
      value: 'RE-2026-0042',
      certainty: 'high',
    })
  })

  it('uses configured invoice-number regexes and captures the first group', async () => {
    const result = await runInvoiceExtraction(
      document([
        {
          id: 'template-title',
          text: 'Wartung und Erweiterung des Warenwirtschaftssystems EW-2026-071',
          boundingBox: box(10),
        },
      ]),
      { invoiceNumberPatterns: ['\\b(EW-\\d{4}-\\d{3})\\b'] },
    )

    expect(result.candidates.invoiceNumbers[0]).toMatchObject({
      value: 'EW-2026-071',
      certainty: 'high',
      sourceItemIds: ['template-title'],
      provenance: { pluginId: 'document-fields', source: 'pdf-text' },
    })
  })

  it('ignores invalid configured invoice-number regexes', async () => {
    const result = await runInvoiceExtraction(
      document([{ id: 'text', text: 'Invoice EW-2026-071' }]),
      { invoiceNumberPatterns: ['['] },
    )

    expect(result.candidates.invoiceNumbers).toEqual([])
  })

  it('recognizes German VAT IDs without requiring a label', async () => {
    const result = await extractWithPlugins(
      document([{ id: 'vat', text: 'DE123456789', boundingBox: box(10) }]),
    )

    expect(result.vatIds.map((item) => item.value)).toEqual(['DE123456789'])
  })

  it('ranks labelled German invoice totals ahead of line amounts', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'line', text: '210,08€', boundingBox: box(440, 476) },
        { id: 'net-label', text: 'Summe:', boundingBox: box(389, 427) },
        { id: 'net', text: '252,10€', boundingBox: box(438, 427) },
        {
          id: 'tax-label',
          text: '19% Mehrwertsteuer:',
          boundingBox: box(330, 410),
        },
        { id: 'tax', text: '47,90€', boundingBox: box(443, 410) },
        { id: 'gross-label', text: 'Gesamt:', boundingBox: box(385, 392) },
        { id: 'gross', text: '300,00€', boundingBox: box(434, 392) },
      ]),
    )

    expect(result.netTotals[0]?.value.minor).toBe(25210)
    expect(result.taxTotals[0]).toMatchObject({
      value: { minor: 4790 },
      certainty: 'medium',
      provenance: { source: 'generated', description: 'single-row-tax-total' },
    })
    expect(result.vatRows[0]?.value.tax?.value.minor).toBe(4790)
    expect(result.grossTotals[0]?.value.minor).toBe(30000)
    expect(result.vatRows[0]?.value.tax?.label).toBe('Mehrwertsteuer')
  })

  it('extracts integer money amounts when a currency is present', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'net', text: 'Nettosumme 1200 EUR', boundingBox: box(10) },
        { id: 'gross', text: 'Gesamt 1200 €', boundingBox: box(10, 80) },
      ]),
    )
    expect(result.netTotals[0]?.value).toEqual({
      minor: 120000,
      currency: 'EUR',
    })
    expect(result.grossTotals[0]?.value).toEqual({
      minor: 120000,
      currency: 'EUR',
    })
    expect(result.amounts.map((amount) => amount.value.minor)).not.toContain(
      1043500,
    )
  })

  it('does not present unrelated line prices as total alternatives', async () => {
    const result = await runInvoiceExtraction(
      document([
        { id: 'line-amount', text: '210,08€', boundingBox: box(440, 476) },
        { id: 'net-label', text: 'Summe:', boundingBox: box(389, 427) },
        { id: 'net', text: '252,10€', boundingBox: box(438, 427) },
      ]),
    )
    const draft = mapExtractionResultToDraft(result)

    expect(draft.netTotalMinor.value).toBeUndefined()
    expect(draft.netTotalMinor.alternatives).toBeUndefined()
  })

  it('finds unlabelled multi-line German address blocks but rejects prose', async () => {
    const result = await extractWithPlugins({
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: 'name',
              text: 'Hanseatischer Werkstattbedarf GmbH',
              boundingBox: box(120, 616),
            },
            {
              id: 'street',
              text: 'Am Sandtorkai 42',
              boundingBox: box(120, 602),
            },
            {
              id: 'postal-city',
              text: '20457 Hamburg',
              boundingBox: box(120, 588),
            },
            {
              id: 'sentence',
              text: 'Vielen Dank für die Zusammenarbeit',
              boundingBox: box(120, 550),
            },
            {
              id: 'sentence2',
              text: 'Rechnungssumme überweisen Sie bitte',
              boundingBox: box(120, 536),
            },
            {
              id: 'sentence3',
              text: 'innerhalb von 14 Tagen',
              boundingBox: box(120, 522),
            },
          ],
        },
      ],
    })

    expect(result.buyerBlocks[0]?.value).toEqual([
      'Hanseatischer Werkstattbedarf GmbH',
      'Am Sandtorkai 42',
      '20457 Hamburg',
    ])
    expect(result.sellerBlocks).toHaveLength(0)
  })

  it('keeps additional address lines together in the street field', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: 'seller-name',
              text: 'Example GmbH',
              boundingBox: box(10, 200),
            },
            {
              id: 'seller-street-one',
              text: 'Hauptstraße 4',
              boundingBox: box(10, 186),
            },
            {
              id: 'seller-street-two',
              text: 'Gebäude B, 2. OG',
              boundingBox: box(10, 172),
            },
            {
              id: 'seller-city',
              text: '10115 Berlin',
              boundingBox: box(10, 158),
            },
            {
              id: 'buyer-name',
              text: 'Customer AG',
              boundingBox: box(300, 200),
            },
            {
              id: 'buyer-street',
              text: 'Parkweg 2',
              boundingBox: box(300, 186),
            },
            {
              id: 'buyer-city',
              text: '20095 Hamburg',
              boundingBox: box(300, 172),
            },
          ],
        },
      ],
    })
    expect(result.candidates.sellerBlocks[0]?.value).toEqual([
      'Example GmbH',
      'Hauptstraße 4',
      'Gebäude B, 2. OG',
      '10115 Berlin',
    ])
    const draft = mapExtractionResultToDraft(result)
    expect(draft.seller.street.value).toBe('Hauptstraße 4, Gebäude B, 2. OG')
    expect(draft.seller.street.source?.sourceItemIds).toContain(
      'seller-street-two',
    )
  })

  it('extracts the unlabeled sender and recipient from the sample invoice layout', async () => {
    const result = await extractWithPlugins({
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: 'seller-name',
              text: 'Nordlicht Digitalberatung GmbH',
              boundingBox: box(119, 666),
            },
            {
              id: 'seller-street',
              text: 'Kastanienallee 27',
              boundingBox: box(119, 652),
            },
            {
              id: 'seller-city',
              text: '10435 Berlin',
              boundingBox: box(119, 638),
            },
            {
              id: 'buyer-name',
              text: 'Hanseatischer Werkstattbedarf GmbH',
              boundingBox: box(119, 616),
            },
            {
              id: 'buyer-street',
              text: 'Am Sandtorkai 42',
              boundingBox: box(119, 602),
            },
            {
              id: 'buyer-city',
              text: '20457 Hamburg',
              boundingBox: box(119, 588),
            },
          ],
        },
      ],
    })

    expect(result.sellerBlocks[0]?.value).toEqual([
      'Nordlicht Digitalberatung GmbH',
      'Kastanienallee 27',
      '10435 Berlin',
    ])
    expect(result.buyerBlocks[0]?.value).toEqual([
      'Hanseatischer Werkstattbedarf GmbH',
      'Am Sandtorkai 42',
      '20457 Hamburg',
    ])
  })

  it('does not infer country from a five-digit postcode', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: 'seller-name',
              text: 'Nordlicht GmbH',
              boundingBox: box(119, 666),
            },
            {
              id: 'seller-street',
              text: 'Kastanienallee 27',
              boundingBox: box(119, 652),
            },
            {
              id: 'seller-city',
              text: '10435 Berlin',
              boundingBox: box(119, 638),
            },
            {
              id: 'buyer-name',
              text: 'Hanseatischer Werkstattbedarf GmbH',
              boundingBox: box(119, 616),
            },
            {
              id: 'buyer-street',
              text: 'Am Sandtorkai 42',
              boundingBox: box(119, 602),
            },
            {
              id: 'buyer-city',
              text: '20457 Hamburg',
              boundingBox: box(119, 588),
            },
          ],
        },
      ],
    })
    const draft = mapExtractionResultToDraft(result)
    expect(draft.seller.countryCode).toEqual({ status: 'missing' })
    expect(draft.buyer.countryCode).toEqual({ status: 'missing' })
  })

  it('distinguishes service date from invoice issue date', async () => {
    const result = await runInvoiceExtraction(
      document([
        {
          id: 'issue-label',
          text: 'Rechnungsdatum',
          boundingBox: box(10, 100),
        },
        { id: 'issue-date', text: '22.09.2026', boundingBox: box(90, 100) },
        {
          id: 'service-label',
          text: 'Leistungsdatum',
          boundingBox: box(10, 80),
        },
        { id: 'service-date', text: '30.09.2026', boundingBox: box(90, 80) },
      ]),
    )
    const draft = mapExtractionResultToDraft(result)
    expect(draft.issueDate.value).toBe('2026-09-22')
    expect(draft.deliveryDate).toMatchObject({
      value: '2026-09-30',
      extractionMethod: 'deterministic',
      source: { sourceItemIds: ['service-date'] },
    })
  })

  it('does not infer an anchor for an unanchored relative term', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'date-label', text: 'Rechnungsdatum', boundingBox: box(10, 100) },
        { id: 'issue-date', text: '22.09.2026', boundingBox: box(90, 100) },
        {
          id: 'terms',
          text: 'Zahlbar innerhalb von 14 Tagen',
          boundingBox: box(10, 70),
        },
      ]),
    )
    expect(result.dueDates).toHaveLength(0)
    const ambiguous = await extractWithPlugins(
      document([
        {
          id: 'issue-label',
          text: 'Rechnungsdatum',
          boundingBox: box(10, 100),
        },
        { id: 'issue-date', text: '22.09.2026', boundingBox: box(90, 100) },
        {
          id: 'second-date-label',
          text: 'Rechnungsdatum',
          boundingBox: box(10, 80),
        },
        { id: 'other-date', text: '23.09.2026', boundingBox: box(90, 80) },
        {
          id: 'terms',
          text: 'innerhalb von 14 Tagen',
          boundingBox: box(10, 70),
        },
      ]),
    )
    expect(ambiguous.dueDates).toHaveLength(0)
  })

  it('extracts decimal table quantities', async () => {
    const result = await extractWithPlugins(
      document([
        {
          id: 'description-head',
          text: 'Bezeichnung',
          boundingBox: { x: 10, y: 200, width: 60, height: 12 },
        },
        {
          id: 'quantity-head',
          text: 'Menge',
          boundingBox: { x: 100, y: 200, width: 60, height: 12 },
        },
        {
          id: 'price-head',
          text: 'Einzelpreis',
          boundingBox: { x: 200, y: 200, width: 60, height: 12 },
        },
        {
          id: 'total-head',
          text: 'Betrag',
          boundingBox: { x: 300, y: 200, width: 60, height: 12 },
        },
        {
          id: 'description',
          text: 'Beratung',
          boundingBox: { x: 10, y: 180, width: 60, height: 12 },
        },
        {
          id: 'quantity',
          text: '1,5',
          boundingBox: { x: 100, y: 180, width: 60, height: 12 },
        },
        {
          id: 'price',
          text: '2,00',
          boundingBox: { x: 200, y: 180, width: 60, height: 12 },
        },
        {
          id: 'total',
          text: '3,00',
          boundingBox: { x: 300, y: 180, width: 60, height: 12 },
        },
      ]),
    )
    expect(result.lines[0]?.value).toMatchObject({
      description: 'Beratung',
      quantity: 1.5,
      unitPriceMinor: 200,
      netAmountMinor: 300,
    })
  })

  it('continues item table columns onto pages without repeated headers', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: 'h-description',
              text: 'Beschreibung',
              boundingBox: box(10, 700),
            },
            { id: 'h-quantity', text: 'Menge', boundingBox: box(150, 700) },
            { id: 'h-price', text: 'Einzelpreis', boundingBox: box(250, 700) },
            { id: 'h-total', text: 'Betrag', boundingBox: box(360, 700) },
            {
              id: 'p1-description',
              text: 'Erste Leistung',
              boundingBox: box(10, 680),
            },
            { id: 'p1-quantity', text: '2', boundingBox: box(150, 680) },
            { id: 'p1-price', text: '50,00', boundingBox: box(250, 680) },
            { id: 'p1-total', text: '100,00', boundingBox: box(360, 680) },
          ],
        },
        {
          number: 2,
          textItems: [
            {
              id: 'p2-description',
              text: 'Zweite Leistung',
              boundingBox: box(10, 680),
            },
            { id: 'p2-quantity', text: '1', boundingBox: box(150, 680) },
            { id: 'p2-price', text: '25,00', boundingBox: box(250, 680) },
            { id: 'p2-total', text: '25,00', boundingBox: box(360, 680) },
          ],
        },
      ],
    })
    expect(
      result.candidates.lines.map((line) => line.value.description),
    ).toEqual(['Erste Leistung', 'Zweite Leistung'])
    expect(result.candidates.lines.map((line) => line.page)).toEqual([1, 2])
  })

  it('maps multiple tax rates to matching line and VAT groups', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: 'description-head',
              text: 'Beschreibung',
              boundingBox: box(10, 300),
            },
            { id: 'quantity-head', text: 'Menge', boundingBox: box(100, 300) },
            {
              id: 'price-head',
              text: 'Einzelpreis',
              boundingBox: box(200, 300),
            },
            { id: 'total-head', text: 'Betrag', boundingBox: box(300, 300) },
            { id: 'vat-head', text: 'USt', boundingBox: box(400, 300) },
            { id: 'd1', text: 'Standard', boundingBox: box(10, 280) },
            { id: 'q1', text: '1', boundingBox: box(100, 280) },
            { id: 'p1', text: '100,00', boundingBox: box(200, 280) },
            { id: 't1', text: '100,00', boundingBox: box(300, 280) },
            { id: 'v1', text: '19%', boundingBox: box(400, 280) },
            { id: 'd2', text: 'Reduced', boundingBox: box(10, 260) },
            { id: 'q2', text: '1', boundingBox: box(100, 260) },
            { id: 'p2', text: '50,00', boundingBox: box(200, 260) },
            { id: 't2', text: '50,00', boundingBox: box(300, 260) },
            { id: 'v2', text: '7%', boundingBox: box(400, 260) },
            { id: 'net-label', text: 'Nettosumme', boundingBox: box(10, 100) },
            { id: 'net', text: '150,00 EUR', boundingBox: box(300, 100) },
            {
              id: 'vat19',
              text: '19% Umsatzsteuer 19,00 EUR',
              boundingBox: box(10, 80),
            },
            {
              id: 'vat7',
              text: '7% Umsatzsteuer 3,50 EUR',
              boundingBox: box(10, 60),
            },
          ],
        },
      ],
    })
    const draft = mapExtractionResultToDraft(result)
    expect(
      result.candidates.lines
        .map((line) => line.value.vatRateBasisPoints)
        .filter((rate) => rate !== undefined),
    ).toEqual([1900, 700])
    expect(
      draft.lines
        .map((line) => line.vatRateBasisPoints.value)
        .filter((rate) => rate !== undefined),
    ).toEqual([1900, 700])
    expect(draft.vatBreakdown).toHaveLength(2)
    expect(draft.vatBreakdown.map((vat) => vat.rateBasisPoints.value)).toEqual([
      1900, 700,
    ])
    expect(
      draft.vatBreakdown.map((vat) => vat.taxableAmountMinor.value),
    ).toEqual([undefined, undefined])
    expect(draft.vatBreakdown.map((vat) => vat.taxAmountMinor.value)).toEqual([
      1900, 350,
    ])
    expect(
      validateInvoiceDraft(draft).filter((issue) =>
        /^lines\.\d+\.vatRateBasisPoints$/.test(issue.path),
      ),
    ).toEqual([])
  })

  it('extracts standard English item-table headers', async () => {
    const result = await extractWithPlugins(
      document([
        {
          id: 'description-head',
          text: 'Description',
          boundingBox: box(10, 200),
        },
        { id: 'quantity-head', text: 'Quantity', boundingBox: box(100, 200) },
        { id: 'unit-head', text: 'Unit', boundingBox: box(170, 200) },
        { id: 'price-head', text: 'Unit price', boundingBox: box(240, 200) },
        { id: 'total-head', text: 'Line total', boundingBox: box(350, 200) },
        { id: 'description', text: 'Design work', boundingBox: box(10, 180) },
        { id: 'quantity', text: '3', boundingBox: box(100, 180) },
        { id: 'unit', text: 'hours', boundingBox: box(170, 180) },
        { id: 'price', text: '40.00', boundingBox: box(240, 180) },
        { id: 'total', text: '120.00', boundingBox: box(350, 180) },
      ]),
    )

    expect(result.lines[0]?.value).toMatchObject({
      description: 'Design work',
      quantity: 3,
      unitPriceMinor: 4000,
      netAmountMinor: 12000,
    })
  })

  it('skips repeated table headers on subsequent pages', async () => {
    const page = (number: number, suffix: string) => ({
      number,
      textItems: [
        {
          id: `description-head-${suffix}`,
          text: 'Beschreibung',
          boundingBox: box(10, 200),
        },
        {
          id: `quantity-head-${suffix}`,
          text: 'Menge',
          boundingBox: box(100, 200),
        },
        {
          id: `price-head-${suffix}`,
          text: 'Einzelpreis',
          boundingBox: box(200, 200),
        },
        {
          id: `total-head-${suffix}`,
          text: 'Betrag',
          boundingBox: box(300, 200),
        },
        {
          id: `description-${suffix}`,
          text: `Leistung ${suffix}`,
          boundingBox: box(10, 180),
        },
        { id: `quantity-${suffix}`, text: '1', boundingBox: box(100, 180) },
        { id: `price-${suffix}`, text: '10,00', boundingBox: box(200, 180) },
        { id: `total-${suffix}`, text: '10,00', boundingBox: box(300, 180) },
      ],
    })
    const result = await runInvoiceExtraction({
      pages: [page(1, 'one'), page(2, 'two')],
    })
    expect(
      result.candidates.lines.map((line) => line.value.description),
    ).toEqual(['Leistung one', 'Leistung two'])
  })

  it('extracts compact German item tables and joins wrapped descriptions', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'position-head', text: 'Pos.', boundingBox: box(126, 200) },
        {
          id: 'description-head',
          text: 'Beschreibung',
          boundingBox: box(154, 200),
        },
        { id: 'price-head', text: 'Preis', boundingBox: box(446, 200) },
        {
          id: 'position-one',
          text: '1.',
          boundingBox: { x: 138, y: 180, width: 8, height: 12 },
        },
        {
          id: 'description-one',
          text: 'IT-Beratung und Prozessanalyse – September 2026 (2',
          boundingBox: { x: 154, y: 180, width: 239, height: 12 },
        },
        {
          id: 'description-one-continuation',
          text: 'Stunden)',
          boundingBox: { x: 154, y: 166, width: 41, height: 12 },
        },
        {
          id: 'price-one',
          text: '210,08€',
          boundingBox: { x: 438, y: 180, width: 34, height: 12 },
        },
        {
          id: 'position-two',
          text: '2.',
          boundingBox: { x: 138, y: 150, width: 8, height: 12 },
        },
        {
          id: 'description-two',
          text: 'Dokumentation und Handlungsempfehlungen',
          boundingBox: { x: 154, y: 150, width: 208, height: 12 },
        },
        {
          id: 'price-two',
          text: '42,02€',
          boundingBox: { x: 443, y: 150, width: 28, height: 12 },
        },
      ]),
    )

    expect(result.lines.map((line) => line.value)).toEqual([
      {
        description:
          'IT-Beratung und Prozessanalyse – September 2026 (2 Stunden)',
        position: '1',
        netAmountMinor: 21008,
      },
      {
        description: 'Dokumentation und Handlungsempfehlungen',
        position: '2',
        netAmountMinor: 4202,
      },
    ])
    expect(result.lines[0]?.sourceItemIds).toContain(
      'description-one-continuation',
    )
  })

  it('supports configured header profiles', async () => {
    const result = await extractWithPlugins(
      document([
        { id: 'detail-head', text: 'Details', boundingBox: box(10, 200) },
        { id: 'units-head', text: 'Units', boundingBox: box(120, 200) },
        { id: 'rate-head', text: 'Rate', boundingBox: box(220, 200) },
        { id: 'amount-head', text: 'Extended', boundingBox: box(320, 200) },
        { id: 'detail', text: 'Consulting', boundingBox: box(10, 180) },
        { id: 'units', text: '2', boundingBox: box(120, 180) },
        { id: 'rate', text: '50.00', boundingBox: box(220, 180) },
        { id: 'amount', text: '100.00', boundingBox: box(320, 180) },
      ]),
      {
        includeHeaderless: false,
        headerProfiles: [
          {
            id: 'custom',
            kind: 'quantity-price',
            headers: {
              description: ['details'],
              quantity: ['units'],
              unitPrice: ['rate'],
              lineTotal: ['extended'],
            },
          },
        ],
      },
    )

    expect(result.lines[0]?.value).toMatchObject({
      description: 'Consulting',
      quantity: 2,
      unitPriceMinor: 5000,
      netAmountMinor: 10000,
    })
  })

  it('uses lower-certainty row and amount alignment without recognized headers', async () => {
    const result = await extractWithPlugins(
      document([
        {
          id: 'first-description',
          text: 'Consulting',
          boundingBox: box(10, 180),
        },
        { id: 'first-price', text: '100,00€', boundingBox: box(400, 180) },
        {
          id: 'second-description',
          text: 'Documentation',
          boundingBox: box(10, 150),
        },
        { id: 'second-price', text: '50,00€', boundingBox: box(400, 150) },
      ]),
    )

    expect(result.lines.map((line) => line.value)).toEqual([
      {
        description: 'Consulting',
        netAmountMinor: 10000,
      },
      {
        description: 'Documentation',
        netAmountMinor: 5000,
      },
    ])
    expect(result.lines.map((line) => line.certainty)).toEqual(['low', 'low'])
  })

  it('extracts a compact one-line sender address only as the sender', async () => {
    const result = await extractWithPlugins({
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: 'sender-line',
              text: 'Nordlicht Digitalberatung GmbH • Kastanienallee 27 • 10435',
              boundingBox: { x: 119, y: 666, width: 323, height: 12 },
            },
            {
              id: 'sender-city',
              text: 'Berlin',
              boundingBox: box(119, 652),
            },
            {
              id: 'buyer-name',
              text: 'Hanseatischer Werkstattbedarf GmbH',
              boundingBox: box(119, 616),
            },
            {
              id: 'buyer-street',
              text: 'Am Sandtorkai 42',
              boundingBox: box(119, 602),
            },
            {
              id: 'buyer-city',
              text: '20457 Hamburg',
              boundingBox: box(119, 588),
            },
          ],
        },
      ],
    })

    expect(result.sellerBlocks[0]?.value).toEqual([
      'Nordlicht Digitalberatung GmbH',
      'Kastanienallee 27',
      '10435 Berlin',
    ])
    expect(result.buyerBlocks[0]?.value).toEqual([
      'Hanseatischer Werkstattbedarf GmbH',
      'Am Sandtorkai 42',
      '20457 Hamburg',
    ])
  })

  it('does not treat a compact recipient line as the sender address', async () => {
    const result = await extractWithPlugins({
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: 'recipient-line',
              text: 'Hanseatischer Werkstattbedarf GmbH • Am Sandtorkai 42 • 20457 Hamburg',
              boundingBox: { x: 119, y: 616, width: 323, height: 12 },
            },
          ],
        },
      ],
    })

    expect(result.sellerBlocks).toHaveLength(0)
    expect(result.buyerBlocks).toHaveLength(0)
  })

  it('builds a review draft with source evidence and uncertain table rows', async () => {
    const result = await runInvoiceExtraction(
      document([
        { id: 'number-label', text: 'Invoice No.', boundingBox: box(10, 500) },
        { id: 'number', text: 'INV-42', boundingBox: box(90, 500) },
        { id: 'seller', text: 'Seller', boundingBox: box(10, 450) },
        { id: 'seller-name', text: 'Example GmbH', boundingBox: box(10, 440) },
        {
          id: 'seller-street',
          text: 'Main Street 1',
          boundingBox: box(10, 430),
        },
        { id: 'seller-city', text: '10115 Berlin', boundingBox: box(10, 420) },
        { id: 'buyer', text: 'Buyer', boundingBox: box(300, 450) },
        { id: 'buyer-name', text: 'Customer AG', boundingBox: box(300, 440) },
        { id: 'buyer-street', text: 'Park 2', boundingBox: box(300, 430) },
        { id: 'buyer-city', text: '20095 Hamburg', boundingBox: box(300, 420) },
        { id: 'net', text: 'Net total 100,00 EUR', boundingBox: box(10, 100) },
        { id: 'tax', text: 'VAT 19,00 EUR 19%', boundingBox: box(10, 80) },
        {
          id: 'gross',
          text: 'Grand total 119,00 EUR',
          boundingBox: box(10, 60),
        },
      ]),
    )
    const draft = mapExtractionResultToDraft(result)

    expect(draft.number).toMatchObject({
      value: 'INV-42',
      status: 'extracted',
      source: { page: 1 },
    })
    expect(validateInvoiceDraft(draft)).toContainEqual(
      expect.objectContaining({
        path: 'number',
        message: 'Erkannter Wert muss bestätigt oder bearbeitet werden',
        severity: 'warning',
      }),
    )
    expect(draft.seller.name.value).toBe('Example GmbH')
    expect(draft.buyer.city.value).toBe('Hamburg')
    expect(draft.netTotalMinor.value).toBe(10000)
    expect(draft.vatBreakdown[0]).toMatchObject({
      rateBasisPoints: { value: 1900 },
    })
  })
})
