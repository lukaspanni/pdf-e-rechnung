import { describe, expect, it } from 'vitest'
import { validateInvoiceDraft } from '@app/invoice-core'
import { mapExtractionResultToDraft, runInvoiceExtraction } from '../src'
import type { DocumentModel, DocumentTextItem } from '@app/pdf-core'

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
const summary = (): Array<DocumentTextItem> => [
  cell('item', '500,00 EUR', 400, 360),
  cell('net-label', 'Nettosumme:', 275, 300),
  cell('net-value', '80,00 EUR', 400, 300),
  cell('vat-label', '19% Mehrwertsteuer:', 250, 280),
  cell('tax-value', '15,20 EUR', 400, 280),
  cell('gross-label', 'Brutto:', 290, 260),
  cell('gross-value', '95,20 EUR', 400, 260),
  cell('terms', 'zahlbar innerhalb von 30 Tagen', 20, 220),
]
const document = (items: Array<DocumentTextItem>): DocumentModel => ({
  pages: [{ number: 1, textItems: items }],
})

describe('single printed VAT row as document-tax proposal', () => {
  it('uses a bounded, aligned section and keeps the unprinted base missing', async () => {
    const result = await runInvoiceExtraction(document(summary().reverse()))
    const draft = result.draft!
    expect(draft.taxTotalMinor).toMatchObject({
      value: 1520,
      status: 'uncertain',
      source: {
        page: 1,
        sourceItemIds: ['vat-label', 'tax-value'],
        provenance: {
          source: 'generated',
          description: 'single-row-tax-total',
        },
      },
    })
    expect(
      draft.taxTotalMinor.source?.fragments?.some((part) =>
        part.sourceItemIds.includes('net-value'),
      ),
    ).toBe(true)
    expect(
      draft.taxTotalMinor.source?.fragments?.some((part) =>
        part.sourceItemIds.includes('gross-value'),
      ),
    ).toBe(true)
    expect(draft.vatBreakdown[0]?.taxableAmountMinor.value).toBeUndefined()
    expect(draft.vatBreakdown[0]?.taxAmountMinor.value).toBe(1520)
    expect(mapExtractionResultToDraft(result.candidates).taxTotalMinor).toEqual(
      draft.taxTotalMinor,
    )
    expect(
      mapExtractionResultToDraft({ ...result.candidates, vatRows: [] })
        .taxTotalMinor.value,
    ).toBeUndefined()
  })

  it('matches strict per-rate rounding without inventing a base', async () => {
    const items = summary().map((item) => {
      if (item.id === 'net-value') return { ...item, text: '80,03 EUR' }
      if (item.id === 'tax-value') return { ...item, text: '15,21 EUR' }
      if (item.id === 'gross-value') return { ...item, text: '95,24 EUR' }
      return item
    })
    const result = await runInvoiceExtraction(document(items))
    expect(result.draft!.taxTotalMinor.value).toBe(1521)
    expect(
      result.draft!.vatBreakdown[0]?.taxableAmountMinor.value,
    ).toBeUndefined()
  })

  it.each([
    'wrong rate',
    'wrong gross',
    'inline tax',
    'missing tax',
    'unaligned',
    'currency mismatch',
    'unknown currency',
    'extra same-row text',
    'extra summary row',
    'multiple rates',
    'additional zero rate',
    'another tax row outside the section',
    'unboxed tax',
    'competing gross',
  ])('does not propose document tax for %s', async (scenario) => {
    let items = summary()
    if (scenario === 'wrong rate')
      items = items.map((item) =>
        item.id === 'vat-label'
          ? { ...item, text: '7% Mehrwertsteuer:' }
          : item,
      )
    if (scenario === 'wrong gross')
      items = items.map((item) =>
        item.id === 'gross-value' ? { ...item, text: '96,20 EUR' } : item,
      )
    if (scenario === 'inline tax')
      items = items
        .filter((item) => item.id !== 'tax-value')
        .map((item) =>
          item.id === 'vat-label'
            ? { ...item, text: '19% Mehrwertsteuer: 15,20 EUR' }
            : item,
        )
    if (scenario === 'missing tax')
      items = items.filter((item) => item.id !== 'tax-value')
    if (scenario === 'unaligned')
      items = items.map((item) =>
        item.id === 'tax-value' && item.boundingBox
          ? { ...item, boundingBox: { ...item.boundingBox, x: 510 } }
          : item,
      )
    if (scenario === 'currency mismatch')
      items = items.map((item) =>
        item.id === 'tax-value' ? { ...item, text: '15,20 USD' } : item,
      )
    if (scenario === 'unknown currency')
      items = items.map((item) => ({
        ...item,
        text: item.text.replace(/\s*EUR/g, ''),
      }))
    if (scenario === 'extra same-row text')
      items.push(cell('note', 'adjustment', 470, 280))
    if (scenario === 'extra summary row')
      items.push(cell('extra', 'VAT adjustment 0,00 EUR', 250, 270))
    if (scenario === 'multiple rates')
      items.push(cell('other-vat', '7% MwSt 0,70 EUR', 250, 270))
    if (scenario === 'additional zero rate')
      items.push(cell('other-vat', '0% MwSt 0,00 EUR', 250, 270))
    if (scenario === 'another tax row outside the section')
      items.push(cell('other-vat', '7% MwSt 0,70 EUR', 250, 235))
    if (scenario === 'unboxed tax')
      items = items.map((item) =>
        item.id === 'tax-value' ? { id: item.id, text: item.text } : item,
      )
    if (scenario === 'competing gross')
      items.push(cell('other-gross', 'Brutto 96,20 EUR', 250, 240))
    const result = await runInvoiceExtraction(document(items))
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('does not infer completeness from matching totals on unrelated pages', async () => {
    const other = summary()
      .filter((item) => !['vat-label', 'tax-value'].includes(item.id))
      .map((item) => ({ ...item, id: `other-${item.id}` }))
    const result = await runInvoiceExtraction({
      pages: [
        { number: 1, textItems: summary() },
        { number: 2, textItems: other },
      ],
    })
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it.each([
    '7,123% MwSt 0,00 EUR',
    'MwSt 7% 0,00 EUR 0,00 EUR',
    '0% M w S t 0,00 EUR',
  ])('does not ignore another unparsed VAT row: %s', async (text) => {
    const result = await runInvoiceExtraction(
      document([...summary(), cell('other-vat', text, 250, 235)]),
    )
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('does not ignore an unboxed VAT indication on another page', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        { number: 1, textItems: summary() },
        { number: 2, textItems: [{ id: 'other-vat', text: '7% MwSt' }] },
      ],
    })
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('does not infer completeness when an unsupported VAT rate is on another page', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        { number: 1, textItems: summary() },
        {
          number: 2,
          textItems: [cell('other-vat', '7,123% MwSt 0,00 EUR', 250, 235)],
        },
      ],
    })
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
    expect(
      mapExtractionResultToDraft(result.candidates).taxTotalMinor.value,
    ).toBeUndefined()
  })

  it('does not associate a distant tax label with an unrelated aligned amount', async () => {
    const items = summary().map((item) =>
      item.id === 'vat-label' && item.boundingBox
        ? { ...item, boundingBox: { ...item.boundingBox, x: 10 } }
        : item,
    )
    const result = await runInvoiceExtraction(document(items))
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('does not promote a distant unrelated amount in a complete VAT row', async () => {
    const items = summary().map((item) => {
      if (item.id === 'vat-label')
        return { ...item, text: '19% MwSt aus 80,00 EUR' }
      if (item.id === 'tax-value' && item.boundingBox)
        return { ...item, boundingBox: { ...item.boundingBox, x: 1000 } }
      return item
    })
    const result = await runInvoiceExtraction(document(items))
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('does not propose a complete row as the total when another VAT row is unparsed', async () => {
    const items = summary()
      .filter((item) => item.id !== 'tax-value')
      .map((item) =>
        item.id === 'vat-label'
          ? { ...item, text: '19% MwSt aus 80,00 EUR 15,20 EUR' }
          : item,
      )
    const clean = await runInvoiceExtraction(document(items))
    expect(clean.draft!.taxTotalMinor.value).toBe(1520)
    const ambiguous = await runInvoiceExtraction(
      document([...items, cell('other-vat', '7,123% MwSt 0,00 EUR', 250, 235)]),
    )
    expect(ambiguous.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('does not use a complete row as the total for an unrelated repeated summary', async () => {
    const items = summary()
      .filter((item) => item.id !== 'tax-value')
      .map((item) =>
        item.id === 'vat-label'
          ? { ...item, text: '19% MwSt aus 80,00 EUR 15,20 EUR' }
          : item,
      )
    const other = items
      .filter((item) => item.id !== 'vat-label')
      .map((item) => ({ ...item, id: `other-${item.id}` }))
    const result = await runInvoiceExtraction({
      pages: [
        { number: 1, textItems: items },
        { number: 2, textItems: other },
      ],
    })
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('does not sum complete rows when another VAT indication is unresolved', async () => {
    const result = await runInvoiceExtraction(
      document([
        cell('net', 'Netto 150,00 EUR', 20, 300),
        cell('vat19', '19% MwSt aus 100,00 EUR 19,00 EUR', 20, 280),
        cell('vat7', '7% MwSt aus 50,00 EUR 3,50 EUR', 20, 260),
        cell('gross', 'Brutto 172,50 EUR', 20, 240),
        cell('extra', '0,123% MwSt 0,00 EUR', 20, 220),
      ]),
    )
    expect(result.draft!.vatBreakdown).toHaveLength(2)
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('does not treat generated or low-confidence evidence as a complete-row total', async () => {
    const items = summary()
      .filter((item) => item.id !== 'tax-value')
      .map((item) =>
        item.id === 'vat-label'
          ? { ...item, text: '19% MwSt aus 80,00 EUR 15,20 EUR' }
          : item,
      )
    const result = await runInvoiceExtraction(document(items))
    for (const change of ['generated', 'low'] as const) {
      const candidates = structuredClone(result.candidates)
      const net = candidates.netTotals[0]!
      if (change === 'generated') net.provenance = { source: 'generated' }
      else net.certainty = 'low'
      expect(
        mapExtractionResultToDraft(candidates).taxTotalMinor.value,
      ).toBeUndefined()
    }
  })

  it('distinguishes a printed amount from an identical percentage', async () => {
    const items = summary().map((item) => {
      if (item.id === 'net-value') return { ...item, text: '100,00 EUR' }
      if (item.id === 'tax-value') return { ...item, text: '19,00 EUR' }
      if (item.id === 'gross-value') return { ...item, text: '119,00 EUR' }
      return item
    })
    const result = await runInvoiceExtraction(document(items))
    expect(result.draft!.taxTotalMinor).toMatchObject({
      value: 1900,
      source: { sourceItemIds: ['vat-label', 'tax-value'] },
    })
    expect(result.draft!.vatBreakdown[0]!.rateBasisPoints.value).toBe(1900)
  })

  it('prefers an independently labelled document tax total', async () => {
    const items = [
      ...summary(),
      cell('explicit', 'Umsatzsteuer gesamt 15,20 EUR', 250, 240),
    ]
    const result = await runInvoiceExtraction(document(items))
    expect(result.draft!.taxTotalMinor).toMatchObject({
      value: 1520,
      status: 'extracted',
      source: {
        sourceItemIds: ['explicit'],
        provenance: { source: 'pdf-text', pluginId: 'vat' },
      },
    })
  })

  it('preserves a reviewer edit and leaves contradictory arithmetic visible', async () => {
    const result = await runInvoiceExtraction(document(summary()))
    const previous = structuredClone(result.draft!)
    previous.taxTotalMinor = {
      ...previous.taxTotalMinor,
      value: 1521,
      status: 'user-edited',
    }
    const next = mapExtractionResultToDraft(result, previous, true)
    expect(next.taxTotalMinor).toMatchObject({
      value: 1521,
      status: 'user-edited',
    })
    expect(validateInvoiceDraft(next)).toContainEqual(
      expect.objectContaining({ path: 'grossTotalMinor', severity: 'error' }),
    )
  })
})
