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
  boundingBox: { x, y, width: Math.max(4, text.length * 5), height: 10 },
})
const summary = (suffix = ''): Array<DocumentTextItem> => [
  cell(`item${suffix}`, '875,00 EUR', 400, 500),
  cell(`net${suffix}`, 'N e t t o', 30, 200),
  cell(`net-value${suffix}`, '100,00 EUR', 400, 200),
  cell(`rate${suffix}`, '19', 30, 180),
  cell(`percent${suffix}`, '%', 46, 180),
  cell(`vat${suffix}`, 'MwSt', 60, 180),
  cell(`aus${suffix}`, 'aus', 100, 180),
  cell(`base${suffix}`, '100,00', 140, 180),
  cell(`tax${suffix}`, '19,00', 400, 180),
  cell(`gross${suffix}`, 'B r u t t o', 30, 160),
  cell(`gross-value${suffix}`, '119,00 EUR', 400, 160),
  cell(`terms${suffix}`, 'zahlbar innerhalb von 30 Tagen', 30, 140),
]
const document = (items: Array<DocumentTextItem>): DocumentModel => ({
  pages: [{ number: 1, textItems: items }],
})

/** Real copy proposals require a complete page, not merely identical totals. */
const copyPage = (number: number, items: Array<DocumentTextItem>) => ({
  number,
  pageSize: { width: 800, height: 900 },
  textItems: [
    cell(`title-${number}`, 'Invoice example', 20, 820),
    cell(`heading-${number}`, 'Description', 20, 780),
    cell(`quantity-heading-${number}`, 'Quantity', 140, 780),
    cell(`price-heading-${number}`, 'Unit price', 260, 780),
    cell(`total-heading-${number}`, 'Line total', 390, 780),
    cell(`description-${number}`, 'Synthetic item', 20, 750),
    cell(`quantity-${number}`, '1', 140, 750),
    cell(`price-${number}`, '100,00', 260, 750),
    cell(`line-total-${number}`, '100,00', 390, 750),
    ...items,
  ],
})

const contextualSummary = (suffix = ''): Array<DocumentTextItem> => [
  cell(`item${suffix}`, '540,00 EUR', 455, 610),
  cell(`subtotal${suffix}`, 'G e s a m t b e t r a g', 35, 455),
  cell(`subtotal-value${suffix}`, '260,00 EUR', 455, 455),
  cell(`vat-label${suffix}`, 'zuzüglich MwSt', 40, 421),
  cell(`rate${suffix}`, '19,00', 190, 421),
  cell(`percent-base${suffix}`, '% aus', 215, 421),
  cell(`base${suffix}`, '260,00', 325, 421),
  cell(`vat-value${suffix}`, '49,40', 455, 421),
  cell(`final${suffix}`, 'E n d b e t r a g', 50, 389),
  cell(`final-value${suffix}`, '309,40 EUR', 455, 389),
]

describe('summary roles and VAT rows', () => {
  it('distinguishes an intermediate total from the final total around a split VAT row', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        copyPage(1, contextualSummary('a').reverse()),
        copyPage(2, contextualSummary('b').reverse()),
      ],
    })
    const draft = result.draft!
    expect(draft.duplicatePageProposals).toHaveLength(1)
    expect(draft.netTotalMinor).toMatchObject({
      value: 26000,
      status: 'extracted',
      source: {
        provenance: {
          source: 'pdf-text',
          pluginId: 'labelled-totals',
          description: 'contextual-net',
        },
        sourceItemIds: ['subtotala', 'subtotal-valuea'],
        fragments: [{ page: 2 }],
      },
    })
    expect(draft.grossTotalMinor).toMatchObject({
      value: 30940,
      status: 'extracted',
      source: {
        sourceItemIds: ['finala', 'final-valuea'],
        fragments: [{ page: 2 }],
      },
    })
    expect(draft.taxTotalMinor).toMatchObject({
      value: 4940,
      status: 'uncertain',
    })
    expect(draft.vatBreakdown).toHaveLength(1)
    expect(draft.vatBreakdown[0]).toMatchObject({
      rateBasisPoints: {
        value: 1900,
        source: {
          sourceItemIds: ['vat-labela', 'ratea', 'percent-basea'],
          fragments: [{ page: 2 }],
        },
      },
      taxableAmountMinor: {
        value: 26000,
        source: { sourceItemIds: ['percent-basea', 'basea'] },
      },
      taxAmountMinor: {
        value: 4940,
        source: { sourceItemIds: ['vat-labela', 'vat-valuea'] },
      },
    })
  })

  it('does not reclassify an intermediate total without a coherent VAT section', async () => {
    const withoutVat = contextualSummary().filter(
      (item) => item.boundingBox?.y !== 421,
    )
    const incomplete = await runInvoiceExtraction(document(withoutVat))
    expect(incomplete.draft!.netTotalMinor.value).toBeUndefined()
    expect(incomplete.draft!.taxTotalMinor.value).toBeUndefined()
    expect(incomplete.draft!.grossTotalMinor.value).toBe(30940)
    expect(incomplete.draft!.grossTotalMinor.alternatives).toEqual([])

    const wrongTax = contextualSummary().map((item) =>
      item.id === 'vat-value' ? { ...item, text: '50,40' } : item,
    )
    const conflicting = await runInvoiceExtraction(document(wrongTax))
    expect(conflicting.draft!.netTotalMinor).toMatchObject({
      value: 26000,
      status: 'uncertain',
    })
    expect(conflicting.draft!.vatBreakdown[0]!.taxAmountMinor.status).toBe(
      'uncertain',
    )
    expect(conflicting.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('does not borrow a VAT section from another page or distant region', async () => {
    const items = contextualSummary()
    const separated = items.filter((item) => item.boundingBox?.y !== 421)
    const vat = items.filter((item) => item.boundingBox?.y === 421)
    const result = await runInvoiceExtraction({
      pages: [
        { number: 1, textItems: separated },
        { number: 2, textItems: vat },
      ],
    })
    expect(result.draft!.netTotalMinor.value).toBeUndefined()
    expect(result.draft!.grossTotalMinor.value).toBe(30940)
  })

  it('does not associate separated amount columns or incomplete VAT rows', async () => {
    const differentColumn = contextualSummary().map((item) =>
      item.id === 'final-value' && item.boundingBox
        ? { ...item, boundingBox: { ...item.boundingBox, x: 700 } }
        : item,
    )
    const unrelated = await runInvoiceExtraction(document(differentColumn))
    expect(unrelated.draft!.netTotalMinor.value).toBeUndefined()
    expect(unrelated.draft!.taxTotalMinor.value).toBeUndefined()

    const noTax = contextualSummary().filter((item) => item.id !== 'vat-value')
    const incomplete = await runInvoiceExtraction(document(noTax))
    expect(incomplete.draft!.netTotalMinor.value).toBeUndefined()
    expect(
      incomplete.draft!.vatBreakdown[0]?.taxAmountMinor.value,
    ).toBeUndefined()
    expect(incomplete.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('keeps different repeated summaries uncertain instead of combining them', async () => {
    const changed = contextualSummary('b').map((item) =>
      item.id === 'final-valueb' ? { ...item, text: '310,40 EUR' } : item,
    )
    const result = await runInvoiceExtraction({
      pages: [
        { number: 1, textItems: contextualSummary('a') },
        { number: 2, textItems: changed },
      ],
    })
    expect(result.draft!.grossTotalMinor.status).toBe('uncertain')
    expect(result.draft!.grossTotalMinor.alternatives).toHaveLength(1)
    expect(result.draft!.vatBreakdown).toHaveLength(2)
    expect(
      result.draft!.vatBreakdown.every(
        (vat) => vat.taxAmountMinor.status === 'uncertain',
      ),
    ).toBe(true)
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('handles a contextual subtotal with more than one tax rate', async () => {
    const items = contextualSummary().map((item) => {
      if (item.id === 'base') return { ...item, text: '200,00' }
      if (item.id === 'vat-value') return { ...item, text: '38,00' }
      if (item.id === 'final-value') return { ...item, text: '302,20 EUR' }
      return item
    })
    items.push(
      cell('vat-label-2', 'zuzueglich MwSt', 40, 404),
      cell('rate-2', '7,00', 190, 404),
      cell('percent-base-2', '% aus', 210, 404),
      cell('base-2', '60,00', 325, 404),
      cell('vat-value-2', '4,20', 455, 404),
    )
    const { draft } = await runInvoiceExtraction(document(items))
    expect(draft!.netTotalMinor.value).toBe(26000)
    expect(draft!.grossTotalMinor.value).toBe(30220)
    expect(draft!.taxTotalMinor).toMatchObject({
      value: 4220,
      status: 'uncertain',
    })
    expect(
      draft!.vatBreakdown.map((vat) => [
        vat.rateBasisPoints.value,
        vat.taxableAmountMinor.value,
        vat.taxAmountMinor.value,
      ]),
    ).toEqual([
      [1900, 20000, 3800],
      [700, 6000, 420],
    ])
  })
  it('associates split glyphs and columns by geometry, not item order', async () => {
    const result = await runInvoiceExtraction(document(summary().reverse()))
    const draft = result.draft!
    expect(draft.netTotalMinor.value).toBe(10000)
    expect(draft.grossTotalMinor.value).toBe(11900)
    expect(draft.taxTotalMinor).toMatchObject({
      value: 1900,
      status: 'uncertain',
    })
    expect(draft.vatBreakdown).toHaveLength(1)
    expect(draft.vatBreakdown[0]).toMatchObject({
      rateBasisPoints: {
        value: 1900,
        source: { sourceItemIds: ['rate', 'percent', 'vat'] },
      },
      taxableAmountMinor: {
        value: 10000,
        source: { sourceItemIds: ['aus', 'base'] },
      },
      taxAmountMinor: {
        value: 1900,
        source: { sourceItemIds: ['vat', 'tax'] },
      },
    })
    expect(draft.netTotalMinor.source?.sourceItemIds).toEqual([
      'net',
      'net-value',
    ])
    expect(draft.netTotalMinor.source?.boundingBox).toBeDefined()
    expect(
      result.candidates.netTotals.map((item) => item.value.minor),
    ).not.toContain(3000)
    expect(mapExtractionResultToDraft(result).vatBreakdown).toEqual(
      draft.vatBreakdown,
    )
  })

  it('handles individually positioned letters and independently sourced currency', async () => {
    const result = await runInvoiceExtraction(
      document([
        ...[...'Netto'].map((letter, index) =>
          cell(`letter-${index}`, letter, 20 + index * 8, 200),
        ),
        cell('money', '100,00', 300, 200),
        cell('currency', 'EUR', 350, 200),
      ]),
    )
    expect(result.draft!.netTotalMinor).toMatchObject({
      value: 10000,
      source: {
        sourceItemIds: [
          'letter-0',
          'letter-1',
          'letter-2',
          'letter-3',
          'letter-4',
          'money',
          'currency',
        ],
      },
    })
  })

  it('does not join unrelated letter fragments across columns', async () => {
    const result = await runInvoiceExtraction(
      document([
        cell('n', 'N', 20, 200),
        cell('e', 'e', 100, 200),
        cell('t1', 't', 108, 200),
        cell('t2', 't', 116, 200),
        cell('o', 'o', 124, 200),
        cell('value', '100,00 EUR', 400, 200),
      ]),
    )
    expect(result.draft!.netTotalMinor.value).toBeUndefined()
  })

  it('recognizes fully letter-spaced summary and VAT lexemes', async () => {
    const result = await runInvoiceExtraction(
      document([
        cell('net', 'N e t t o s u m m e 100,00 EUR', 20, 200),
        cell('tax', '19 % M w S t aus 100,00 EUR 19,00 EUR', 20, 180),
        cell('gross', 'G e s a m t b e t r a g 119,00 EUR', 20, 160),
      ]),
    )
    expect(result.draft!.netTotalMinor.value).toBe(10000)
    expect(result.draft!.vatBreakdown[0]?.taxAmountMinor.value).toBe(1900)
    expect(result.draft!.grossTotalMinor.value).toBe(11900)
  })

  it('uses only same-item evidence without boxes and keeps it uncertain', async () => {
    const result = await runInvoiceExtraction(
      document([
        { id: 'net', text: 'Nettosumme 100,00 EUR' },
        { id: 'gross-label', text: 'Brutto' },
        { id: 'gross-value', text: '119,00 EUR' },
      ]),
    )
    expect(result.draft!.netTotalMinor).toMatchObject({
      value: 10000,
      status: 'uncertain',
      source: { sourceItemIds: ['net'] },
    })
    expect(result.draft!.grossTotalMinor.value).toBeUndefined()
  })

  it('deduplicates repeated pages while retaining page-local evidence', async () => {
    const result = await runInvoiceExtraction({
      pages: [copyPage(1, summary('a')), copyPage(2, summary('b'))],
    })
    expect(result.draft!.vatBreakdown).toHaveLength(1)
    const tax = result.draft!.vatBreakdown[0]!.taxAmountMinor
    expect(tax.source?.page).toBe(1)
    expect(tax.source?.fragments?.[0]).toMatchObject({
      page: 2,
      sourceItemIds: ['vatb', 'taxb'],
    })
    expect(result.draft!.taxTotalMinor.value).toBe(1900)
    expect(result.draft!.netTotalMinor.source?.fragments?.[0]?.page).toBe(2)
  })

  it('does not collapse identical VAT rows from different summaries', async () => {
    const first = summary('a')
    const second = summary('b').map((item) =>
      item.id === 'gross-valueb' ? { ...item, text: '129,00 EUR' } : item,
    )
    const result = await runInvoiceExtraction({
      pages: [
        { number: 1, textItems: first },
        { number: 2, textItems: second },
      ],
    })
    expect(result.draft!.vatBreakdown).toHaveLength(2)
    expect(
      result.draft!.vatBreakdown.every(
        (vat) => vat.taxAmountMinor.status === 'uncertain',
      ),
    ).toBe(true)
    expect(result.draft!.grossTotalMinor.status).toBe('uncertain')
  })

  it('does not assign payment days, percentages, unrelated prices, or cross-row values', async () => {
    const result = await runInvoiceExtraction(
      document([
        cell('price', '600,00 EUR', 300, 300),
        cell('net', 'Netto', 30, 200),
        cell('wrong-row', '100,00 EUR', 300, 190),
        cell('terms', 'zahlbar innerhalb von 30 Tagen', 30, 180),
        cell('tax', 'MwSt 19%', 30, 160),
        cell('other', '19,00 EUR', 300, 150),
        cell('total', 'Summe', 30, 130),
        cell('total-value', '200,00 EUR', 300, 130),
      ]),
    )
    expect(result.draft!.netTotalMinor.value).toBeUndefined()
    expect(result.draft!.grossTotalMinor.value).toBeUndefined()
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
    expect(result.draft!.vatBreakdown[0]!.taxAmountMinor.value).toBeUndefined()
  })

  it('does not classify a distant item Summe from unrelated summary rows', async () => {
    const result = await runInvoiceExtraction(
      document([
        cell('item-label', 'Summe', 20, 600),
        cell('item-price', '875,00 EUR', 400, 600),
        cell('vat', '19% MwSt aus 100,00 EUR 19,00 EUR', 20, 180),
        cell('gross', 'Gesamt 119,00 EUR', 20, 160),
      ]),
    )
    expect(result.draft!.netTotalMinor.value).toBeUndefined()
    expect(result.draft!.grossTotalMinor.value).toBe(11900)
  })

  it('rejects intervening prose, tax identifiers and ambiguous three-digit separators', async () => {
    const result = await runInvoiceExtraction(
      document([
        cell('prose', 'Netto Preise 100,00 EUR', 20, 200),
        cell('vat-id', 'VAT ID 123', 20, 180),
        cell('tax-prose', 'MwSt 19% Artikel 19,00 EUR', 20, 160),
        cell('ambiguous', 'Brutto 1,234 EUR', 20, 140),
      ]),
    )
    expect(result.draft!.netTotalMinor.value).toBeUndefined()
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
    expect(result.draft!.grossTotalMinor.value).toBeUndefined()
    expect(result.draft!.vatBreakdown[0]?.taxAmountMinor.value).toBeUndefined()
  })

  it('rejects invalid grouped amounts, unsafe integers and signed rates', async () => {
    const result = await runInvoiceExtraction(
      document([
        cell('net', 'Netto 1,234,56 EUR', 20, 200),
        cell('gross', 'Brutto 90071992547409,92 EUR', 20, 180),
        cell('vat', 'MwSt -19% 19,00 EUR', 20, 160),
      ]),
    )
    expect(result.draft!.netTotalMinor.value).toBeUndefined()
    expect(result.draft!.grossTotalMinor.value).toBeUndefined()
    expect(result.draft!.vatBreakdown).toEqual([])
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('does not attach a percentage sign from a distant column', async () => {
    const result = await runInvoiceExtraction(
      document([
        cell('rate', '19', 20, 200),
        cell('percent', '%', 150, 200),
        cell('vat', 'MwSt', 160, 200),
        cell('value', '19,00 EUR', 400, 200),
      ]),
    )
    expect(result.draft!.vatBreakdown).toEqual([])
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('keeps multiple rates distinct and never double-counts a copied section', async () => {
    const items = [
      cell('net', 'Nettosumme 150,00 EUR', 20, 200),
      cell('vat19', '19% MwSt aus 100,00 EUR 19,00 EUR', 20, 180),
      cell('vat7', '7% MwSt aus 50,00 EUR 3,50 EUR', 20, 160),
      cell('gross', 'Brutto 172,50 EUR', 20, 140),
    ]
    const result = await runInvoiceExtraction({
      pages: [
        copyPage(1, items),
        copyPage(
          2,
          items.map((item) => ({ ...item, id: `${item.id}-2` })),
        ),
      ],
    })
    expect(
      result.draft!.vatBreakdown.map((row) => [
        row.rateBasisPoints.value,
        row.taxableAmountMinor.value,
        row.taxAmountMinor.value,
      ]),
    ).toEqual([
      [1900, 10000, 1900],
      [700, 5000, 350],
    ])
    expect(result.draft!.taxTotalMinor).toMatchObject({
      value: 2250,
      status: 'uncertain',
    })
    const fragments = result.draft!.taxTotalMinor.source?.fragments ?? []
    for (const id of ['vat19', 'vat19-2', 'vat7', 'vat7-2', 'net', 'gross'])
      expect(
        fragments.some((source) => source.sourceItemIds.includes(id)),
      ).toBe(true)
  })

  it('surfaces arithmetic and competing role conflicts without repairing values', async () => {
    const result = await runInvoiceExtraction(
      document([
        cell('net', 'Netto 100,00 EUR', 20, 200),
        cell('vat', '19% MwSt aus 100,00 EUR 20,00 EUR', 20, 180),
        cell('gross', 'Brutto 119,00 EUR', 20, 160),
        cell('gross2', 'Brutto 120,00 EUR', 20, 140),
      ]),
    )
    expect(result.draft!.vatBreakdown[0]!.taxAmountMinor).toMatchObject({
      value: 2000,
      status: 'uncertain',
    })
    expect(result.draft!.grossTotalMinor.status).toBe('uncertain')
    expect(result.draft!.grossTotalMinor.alternatives).toHaveLength(1)
    expect(result.diagnostics.map((item) => item.code)).toContain(
      'vat-row-conflict',
    )
    expect(
      validateInvoiceDraft(result.draft!).some(
        (issue) => issue.path === 'vatBreakdown.0.taxAmountMinor',
      ),
    ).toBe(true)
  })

  it('downgrades an explicit tax total that conflicts with complete VAT rows', async () => {
    const result = await runInvoiceExtraction(
      document([
        cell('net', 'Netto 100,00 EUR', 20, 200),
        cell('vat', '19% MwSt aus 100,00 EUR 19,00 EUR', 20, 180),
        cell('tax-total', 'Umsatzsteuer gesamt 20,00 EUR', 20, 160),
        cell('gross', 'Brutto 120,00 EUR', 20, 140),
      ]),
    )
    expect(result.draft!.taxTotalMinor).toMatchObject({
      value: 2000,
      status: 'uncertain',
    })
    expect(result.diagnostics.map((item) => item.code)).toContain(
      'vat-totals-conflict',
    )
  })

  it('does not treat incomplete VAT rows as zero in draft validation', async () => {
    const result = await runInvoiceExtraction(
      document([
        cell('tax', '19% MwSt aus 100,00 EUR', 20, 180),
        cell('total-tax', 'Umsatzsteuer gesamt 19,00 EUR', 20, 160),
      ]),
    )
    expect(result.draft!.vatBreakdown[0]!.taxAmountMinor.value).toBeUndefined()
    expect(
      validateInvoiceDraft(result.draft!).some(
        (issue) => issue.path === 'taxTotalMinor' && issue.severity === 'error',
      ),
    ).toBe(false)
  })

  it.each(['19% MwSt 19,00 EUR', '19% MwSt aus 50,00 EUR 19,00 EUR'])(
    'does not promote an incomplete or conflicting row to total: %s',
    async (row) => {
      const result = await runInvoiceExtraction(
        document([
          cell('net', 'Netto 100,00 EUR', 20, 200),
          cell('vat', row, 20, 180),
          cell('gross', 'Brutto 119,00 EUR', 20, 160),
        ]),
      )
      expect(result.draft!.taxTotalMinor.value).toBeUndefined()
      expect(
        mapExtractionResultToDraft(result).taxTotalMinor.value,
      ).toBeUndefined()
    },
  )

  it('recomputes derived tax when reconciled evidence changes', async () => {
    const result = await runInvoiceExtraction(document(summary()))
    expect(result.draft!.taxTotalMinor.value).toBe(1900)
    const candidates = {
      ...result.candidates,
      vatRows: [],
    }
    expect(
      mapExtractionResultToDraft(candidates).taxTotalMinor.value,
    ).toBeUndefined()
  })

  it('preserves edits by unique VAT identity rather than array index', async () => {
    const result = await runInvoiceExtraction(
      document([
        cell('net', 'Netto 150,00 EUR', 20, 200),
        cell('standard', '19% MwSt aus 100,00 EUR 19,00 EUR', 20, 180),
        cell('reduced', '7% MwSt aus 50,00 EUR 3,50 EUR', 20, 160),
        cell('gross', 'Brutto 172,50 EUR', 20, 140),
      ]),
    )
    const old = structuredClone(result.draft!)
    old.vatBreakdown[0]!.taxAmountMinor = {
      ...old.vatBreakdown[0]!.taxAmountMinor,
      value: 1901,
      status: 'user-edited',
    }
    const reordered = {
      ...result.candidates,
      vatRows: [...result.candidates.vatRows].reverse(),
    }
    const draft = mapExtractionResultToDraft(reordered, old, true)
    expect(draft.vatBreakdown[0]!.rateBasisPoints.value).toBe(700)
    expect(draft.vatBreakdown[0]!.taxAmountMinor.value).toBe(350)
    expect(draft.vatBreakdown[1]!.taxAmountMinor).toMatchObject({
      value: 1901,
      status: 'user-edited',
    })
  })

  it('does not carry VAT edits or removed-rate markers to another document', async () => {
    const result = await runInvoiceExtraction(document(summary()))
    const previous = structuredClone(result.draft!)
    previous.vatBreakdown[0]!.taxAmountMinor = {
      ...previous.vatBreakdown[0]!.taxAmountMinor,
      value: 1901,
      status: 'user-edited',
    }
    previous.removedVatRates = [700]
    const draft = mapExtractionResultToDraft(result.candidates, previous, false)
    expect(draft.vatBreakdown[0]!.taxAmountMinor.value).toBe(1900)
    expect(draft.removedVatRates).toBeUndefined()
  })

  it('keeps edited totals and flags competing fresh PDF evidence', async () => {
    const result = await runInvoiceExtraction(document(summary()))
    const previous = structuredClone(result.draft!)
    previous.netTotalMinor = {
      ...previous.netTotalMinor,
      value: 10001,
      status: 'user-edited',
    }
    const replacement = {
      ...result.candidates,
      netTotals: result.candidates.netTotals.map((item) => ({
        ...item,
        value: { ...item.value, minor: 9900 },
      })),
    }
    const draft = mapExtractionResultToDraft(replacement, previous, true)
    expect(draft.netTotalMinor).toMatchObject({
      value: 10001,
      status: 'user-edited',
      competingEvidence: { value: 9900 },
    })
  })

  it('does not conflate distinct same-rate rows or mixed currencies', async () => {
    const result = await runInvoiceExtraction(
      document([
        cell('net', 'Netto 150,00 EUR', 20, 200),
        cell('one', '19% MwSt aus 100,00 EUR 19,00 EUR', 20, 180),
        cell('two', '19% MwSt aus 50,00 USD 9,50 USD', 20, 160),
        cell('gross', 'Brutto 178,50 EUR', 20, 140),
      ]),
    )
    expect(result.draft!.vatBreakdown).toHaveLength(2)
    expect(
      result.draft!.vatBreakdown.every(
        (vat) => vat.taxAmountMinor.status === 'uncertain',
      ),
    ).toBe(true)
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
    expect(result.diagnostics.map((item) => item.code)).toContain(
      'currency-conflict',
    )
  })

  it('rounds each tax group exactly and rejects excessive rate precision', async () => {
    const result = await runInvoiceExtraction(
      document([
        cell('net', 'Netto 0,03 EUR', 20, 200),
        cell('round', '19% MwSt aus 0,03 EUR 0,01 EUR', 20, 180),
        cell('gross', 'Brutto 0,04 EUR', 20, 160),
      ]),
    )
    expect(result.draft!.vatBreakdown[0]!.taxAmountMinor.status).toBe(
      'extracted',
    )
    const invalid = await runInvoiceExtraction(
      document([cell('bad', 'MwSt 19,123% 19,00 EUR', 20, 100)]),
    )
    expect(invalid.draft!.vatBreakdown).toEqual([])
    expect(invalid.draft!.taxTotalMinor.value).toBeUndefined()
  })
})
