import { describe, expect, it } from 'vitest'
import { validateInvoiceDraft } from '@app/invoice-core'
import { runInvoiceExtraction } from '../src'
import { emptyInvoiceCandidates } from '../src/candidate-tools'
import { reconcileSummary } from '../src/summary-reconciliation'
import type { DocumentTextItem } from '@app/pdf-core'

const cell = (
  id: string,
  text: string,
  x: number,
  y: number,
): DocumentTextItem => ({
  id,
  text,
  boundingBox: { x, y, width: Math.max(4, text.length * 5), height: 10 },
})

function section(suffix: string, gross: string): Array<DocumentTextItem> {
  return [
    cell(`subtotal-${suffix}`, 'G e s a m t b e t r a g', 35, 455),
    cell(`subtotal-value-${suffix}`, '260,00 EUR', 455, 455),
    cell(`vat-${suffix}`, 'zuzüglich MwSt', 40, 421),
    cell(`rate-${suffix}`, '19,00', 190, 421),
    cell(`percent-${suffix}`, '% aus', 215, 421),
    cell(`base-${suffix}`, '260,00', 325, 421),
    cell(`tax-${suffix}`, '49,40', 455, 421),
    cell(`final-${suffix}`, 'E n d b e t r a g', 50, 389),
    cell(`final-value-${suffix}`, gross, 455, 389),
  ]
}

describe('summary association safeguards', () => {
  it('does not use a horizontally unrelated VAT section to classify Gesamtbetrag', async () => {
    const items = section('a', '309,40 EUR').map((item) => {
      if (!['subtotal-a', 'final-a'].includes(item.id) || !item.boundingBox)
        return item
      return { ...item, boundingBox: { ...item.boundingBox, x: 340 } }
    })
    const result = await runInvoiceExtraction({
      pages: [{ number: 1, textItems: items }],
    })
    expect(result.draft!.netTotalMinor.value).toBeUndefined()
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('does not borrow a VAT amount from a different column', async () => {
    const items = section('a', '309,40 EUR').map((item) => {
      if (item.id !== 'tax-a' || !item.boundingBox) return item
      return { ...item, boundingBox: { ...item.boundingBox, x: 350 } }
    })
    const result = await runInvoiceExtraction({
      pages: [{ number: 1, textItems: items }],
    })
    expect(result.draft!.netTotalMinor.value).toBeUndefined()
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('does not accept an unrelated tax column just because its currency aligns', async () => {
    const items = section('a', '309,40 EUR').map((item) =>
      item.id === 'tax-a' && item.boundingBox
        ? { ...item, boundingBox: { ...item.boundingBox, x: 365 } }
        : item,
    )
    items.push(cell('tax-currency', 'EUR', 490, 421))
    const result = await runInvoiceExtraction({
      pages: [{ number: 1, textItems: items }],
    })
    expect(result.draft!.netTotalMinor.value).toBeUndefined()
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('does not attach a distant rate column to an unrelated tax label', async () => {
    const items = [
      cell('label', 'MwSt', 20, 200),
      cell('rate', '19', 300, 200),
      cell('percent', '% aus', 315, 200),
      cell('base', '100,00', 360, 200),
      cell('tax', '19,00 EUR', 450, 200),
    ]
    const result = await runInvoiceExtraction({
      pages: [{ number: 1, textItems: items }],
    })
    expect(result.draft!.vatBreakdown).toEqual([])
  })

  it('does not drop a sign split from the VAT rate', async () => {
    const items = [
      cell('label', 'MwSt', 20, 200),
      cell('minus', '-', 80, 200),
      cell('rate', '19', 90, 200),
      cell('percent', '%', 105, 200),
      cell('tax', '19,00 EUR', 450, 200),
    ]
    const result = await runInvoiceExtraction({
      pages: [{ number: 1, textItems: items }],
    })
    expect(result.draft!.vatBreakdown).toEqual([])
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('retains uncertainty when the same contextual subtotal occurs in a conflicting copy', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        { number: 1, textItems: section('a', '309,40 EUR') },
        { number: 2, textItems: section('b', '310,40 EUR') },
      ],
    })
    expect(result.draft!.netTotalMinor).toMatchObject({
      value: 26000,
      status: 'uncertain',
    })
    expect(result.draft!.grossTotalMinor.status).toBe('uncertain')
  })

  it('does not increase low certainty when conflicting totals are reconciled', () => {
    const candidates = emptyInvoiceCandidates()
    candidates.netTotals = [10000, 11000].map((minor) => ({
      value: { minor },
      certainty: 'low',
      page: 1,
      sourceText: 'synthetic',
      sourceItemIds: [],
    }))
    const result = reconcileSummary(candidates)
    expect(result.candidates.netTotals.map((item) => item.certainty)).toEqual([
      'low',
      'low',
    ])
  })

  it('flags complete VAT amounts that exceed explicit totals without a gross total', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            cell('net', 'Netto 50,00 EUR', 20, 220),
            cell('vat', '19% MwSt aus 100,00 EUR 19,00 EUR', 20, 200),
            cell('tax-total', 'Umsatzsteuer gesamt 10,00 EUR', 20, 180),
          ],
        },
      ],
    })
    expect(result.draft!.netTotalMinor.status).toBe('uncertain')
    expect(result.draft!.taxTotalMinor.status).toBe('uncertain')
    expect(result.draft!.vatBreakdown[0]?.taxAmountMinor.status).toBe(
      'uncertain',
    )
    expect(result.diagnostics.map((item) => item.code)).toContain(
      'vat-totals-conflict',
    )
  })

  it('does not infer an overrun when another VAT group could be missing', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            cell('net', 'Netto 150,00 EUR', 20, 220),
            cell('vat', '19% MwSt aus 100,00 EUR 19,00 EUR', 20, 200),
            cell('tax-total', 'Umsatzsteuer gesamt 22,50 EUR', 20, 180),
          ],
        },
      ],
    })
    expect(result.diagnostics.map((item) => item.code)).not.toContain(
      'vat-totals-conflict',
    )
  })

  it('does not treat partial VAT rows as a complete breakdown during review', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            cell('net', 'Netto 150,00 EUR', 20, 220),
            cell('tax-row', '19% MwSt 19,00 EUR', 20, 200),
            cell('tax-total', 'Umsatzsteuer gesamt 22,50 EUR', 20, 180),
          ],
        },
      ],
    })
    expect(
      result.draft!.vatBreakdown[0]?.taxableAmountMinor.value,
    ).toBeUndefined()
    expect(
      validateInvoiceDraft(result.draft!).some(
        (issue) => issue.path === 'taxTotalMinor' && issue.severity === 'error',
      ),
    ).toBe(false)

    const withBase = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            cell('net', 'Netto 150,00 EUR', 20, 220),
            cell('tax-row', '19% MwSt aus 100,00 EUR', 20, 200),
          ],
        },
      ],
    })
    expect(
      withBase.draft!.vatBreakdown[0]?.taxAmountMinor.value,
    ).toBeUndefined()
    expect(
      validateInvoiceDraft(withBase.draft!).some(
        (issue) => issue.path === 'netTotalMinor' && issue.severity === 'error',
      ),
    ).toBe(false)
  })
})
