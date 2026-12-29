import { describe, expect, it } from 'vitest'
import { runInvoiceExtraction } from '../src/runner'
import type { DocumentTextItem } from '@app/pdf-core'
import type { LineItemExtractionOptions } from '../src/line-items'

const cell = (
  id: string,
  text: string,
  x: number,
  y: number,
  width = 25,
): DocumentTextItem => ({ id, text, boundingBox: { x, y, width, height: 10 } })
const run = (
  items: Array<DocumentTextItem>,
  lineItems?: LineItemExtractionOptions,
) =>
  runInvoiceExtraction(
    { pages: [{ number: 1, textItems: items }] },
    lineItems ? { lineItems } : {},
  )

describe('table layout regressions', () => {
  it('separates right-aligned currency amounts under Positionssumme', async () => {
    const result = await run([
      cell('description-header', 'Leistung', 77, 478, 39),
      cell('quantity-header', 'Menge', 313, 478, 30),
      cell('price-header', 'Einzelpreis', 378, 478, 51),
      cell('total-header', 'Positionssumme', 444, 478, 75),
      cell('description-1', 'Synthetic service', 77, 458, 100),
      cell('quantity-1', '2', 338, 458, 5),
      cell('price-1', '€ 120,00', 395, 458, 33),
      cell('total-1', '€ 240,00', 486, 458, 33),
      cell('description-2', 'Another service', 77, 437, 100),
      cell('quantity-2', '3', 338, 437, 5),
      cell('price-2', '€ 40,00', 400, 437, 28),
      cell('total-2', '€ 120,00', 486, 437, 33),
    ])
    expect(result.candidates.lines.map((line) => line.value)).toEqual([
      expect.objectContaining({
        quantity: 2,
        unitPriceMinor: 12000,
        netAmountMinor: 24000,
      }),
      expect.objectContaining({
        quantity: 3,
        unitPriceMinor: 4000,
        netAmountMinor: 12000,
      }),
    ])
    for (const [index, line] of result.draft!.lines.entries()) {
      expect(line.unitPriceMinor.source?.sourceItemIds).toEqual([
        `price-${index + 1}`,
      ])
      expect(line.netAmountMinor.source?.sourceItemIds).toEqual([
        `total-${index + 1}`,
      ])
      expect(line.unitPriceMinor.status).not.toBe('confirmed')
      expect(line.netAmountMinor.status).not.toBe('confirmed')
    }
  })

  it('reads split custom headers and PE without a position column', async () => {
    const result = await run(
      [
        cell('h-detail', 'Details', 20, 700, 40),
        cell('h-count', 'Units', 120, 700, 30),
        cell('h-basis1', 'Price', 210, 700, 22),
        cell('h-basis2', 'basis', 235, 700, 22),
        cell('h-rate1', 'Charge', 320, 700, 30),
        cell('h-rate2', 'rate', 353, 700, 20),
        cell('h-total', 'Extended', 430, 700, 40),
        cell('description', 'Synthetic service', 20, 680, 65),
        cell('quantity', '3 hours', 120, 680, 40),
        cell('basis', '100', 220, 680),
        cell('price', '1.00', 325, 680),
        cell('total', '0.03', 440, 680),
      ],
      {
        includeHeaderless: false,
        headerProfiles: [
          {
            id: 'custom-basis',
            kind: 'quantity-price',
            headers: {
              description: ['Details'],
              quantity: ['Units'],
              priceBasis: ['Price basis'],
              unitPrice: ['Charge rate'],
              lineTotal: ['Extended'],
            },
          },
        ],
      },
    )
    expect(result.candidates.lines).toHaveLength(1)
    expect(result.candidates.lines[0]!.value).toMatchObject({
      description: 'Synthetic service',
      quantity: 3,
      unitCode: 'HUR',
      hasPriceBasis: true,
      priceBasisQuantity: 100,
      unitPriceMinor: 100,
      netAmountMinor: 3,
    })
    const line = result.draft!.lines[0]!
    expect(line.description.source?.sourceItemIds).toEqual(['description'])
    expect(line.quantity.source?.sourceItemIds).toEqual(['quantity'])
    expect(line.unitCode.source?.sourceItemIds).toEqual(['quantity'])
    expect(line.priceBasisQuantity?.source?.sourceItemIds).toEqual(['basis'])
    expect(line.unitPriceMinor.source?.sourceItemIds).toEqual(['price'])
    expect(line.netAmountMinor.source?.sourceItemIds).toEqual(['total'])
  })

  it('recognizes complete custom aliases in a combined positioned header item', async () => {
    const text = 'Details    Units    Price basis    Charge rate    Extended'
    const x = (word: string) => 20 + (500 * text.indexOf(word)) / text.length
    const result = await run(
      [
        cell('header', text, 20, 700, 500),
        cell('d', 'Synthetic work', 20, 680, 60),
        cell('q', '3 hours', x('Units'), 680, 35),
        cell('b', '100', x('Price'), 680),
        cell('p', '1.00', x('Charge'), 680),
        cell('t', '0.03', x('Extended'), 680),
      ],
      {
        includeHeaderless: false,
        headerProfiles: [
          {
            id: 'combined',
            kind: 'quantity-price',
            headers: {
              description: ['Details'],
              quantity: ['Units'],
              priceBasis: ['Price basis'],
              unitPrice: ['Charge rate'],
              lineTotal: ['Extended'],
            },
          },
        ],
      },
    )
    expect(result.candidates.lines[0]!.value).toMatchObject({
      description: 'Synthetic work',
      quantity: 3,
      unitCode: 'HUR',
      priceBasisQuantity: 100,
      unitPriceMinor: 100,
      netAmountMinor: 3,
    })
  })

  it('parses different tables on the same page in visual order', async () => {
    const result = await run([
      cell('pos', 'Pos', 20, 700),
      cell('menge', 'Menge', 90, 700),
      cell('artikel', 'Artikel', 160, 700),
      cell('pe', 'PE', 330, 700),
      cell('ep', 'E-Preis', 390, 700, 30),
      cell('gp', 'G-Preis', 470, 700, 30),
      cell('p1', '01', 20, 680),
      cell('q1', '3 Stk', 90, 680),
      cell('a1', '001', 160, 680),
      cell('b1', '100', 330, 680),
      cell('e1', '1,00', 390, 680),
      cell('g1', '0,03', 470, 680),
      cell('d1', 'First product', 160, 665, 65),
      cell('dh', 'Description', 20, 600, 50),
      cell('qh', 'Quantity', 120, 600, 40),
      cell('ph', 'Unit price', 230, 600, 40),
      cell('th', 'Line total', 340, 600, 40),
      cell('d2', 'Second service', 20, 580, 70),
      cell('q2', '2', 120, 580),
      cell('p2', '5.00', 230, 580),
      cell('t2', '10.00', 340, 580),
      cell('sum', 'Total', 20, 540),
      cell('sumval', '10.03', 340, 540),
    ])
    expect(
      result.candidates.lines.map((line) => line.value.description),
    ).toEqual(['First product', 'Second service'])
    expect(
      result.draft!.lines[1]!.unitPriceMinor.source?.sourceItemIds,
    ).toEqual(['p2'])
    expect(
      result.draft!.lines[1]!.netAmountMinor.source?.sourceItemIds,
    ).toEqual(['t2'])
  })

  it('separates headerless description, continuation and amount evidence and excludes summaries', async () => {
    const result = await run([
      cell('d1', 'Synthetic service', 20, 700, 90),
      cell('a1', '10.00', 400, 700),
      cell('wrap', 'extra detail', 20, 686, 70),
      cell('d2', 'Other service', 20, 650, 90),
      cell('a2', '20.00', 400, 650),
      cell('sum', 'Nettosumme', 20, 620, 60),
      cell('sum-amount', '30.00', 400, 620),
      cell('vat', '19% MwSt', 20, 600, 60),
      cell('vat-amount', '5.70', 400, 600),
      cell('gross', 'Gesamtbetrag', 20, 580, 80),
      cell('gross-amount', '35.70', 400, 580),
      cell('payment', 'Zahlbar innerhalb von 14 Tagen', 20, 560, 140),
    ])
    expect(result.draft!.lines.map((line) => line.description.value)).toEqual([
      'Synthetic service extra detail',
      'Other service',
    ])
    expect(result.draft!.lines[0]!.description.source?.sourceItemIds).toEqual([
      'd1',
      'wrap',
    ])
    expect(
      result.draft!.lines[0]!.netAmountMinor.source?.sourceItemIds,
    ).toEqual(['a1'])
    expect(result.draft!.lines[0]!.quantity.source).toBeUndefined()
  })

  it.each(['left', 'right'] as const)(
    'supports %s-aligned headerless amounts of different widths',
    async (alignment) => {
      const firstX = alignment === 'left' ? 400 : 380
      const result = await run([
        cell('d1', 'First work', 20, 700, 70),
        cell('a1', '1000.00', firstX, 700, 45),
        cell('d2', 'Second work', 20, 680, 70),
        cell('a2', '1.00', 400, 680, 25),
      ])
      expect(
        result.draft!.lines.map((line) => line.netAmountMinor.value),
      ).toEqual([100000, 100])
      expect(
        result.draft!.lines.map(
          (line) => line.netAmountMinor.source?.sourceItemIds,
        ),
      ).toEqual([['a1'], ['a2']])
    },
  )

  it('attaches only a genuine cross-page continuation to a standard row', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            cell('h-desc', 'Description', 20, 700, 50),
            cell('h-qty', 'Quantity', 150, 700, 40),
            cell('h-price', 'Unit price', 250, 700, 40),
            cell('h-total', 'Line total', 350, 700, 40),
            cell('d1', 'First service,', 20, 680, 60),
            cell('q1', '1', 150, 680),
            cell('p1', '10.00', 250, 680),
            cell('t1', '10.00', 350, 680),
          ],
        },
        {
          number: 2,
          textItems: [
            cell('wrap2', 'continued detail', 20, 710, 70),
            cell('d2', 'Second service', 20, 680, 70),
            cell('q2', '2', 150, 680),
            cell('p2', '5.00', 250, 680),
            cell('t2', '10.00', 350, 680),
            cell('footer', 'Total', 20, 640),
            cell('sum', '20.00', 350, 640),
          ],
        },
      ],
    })
    expect(result.draft!.lines.map((line) => line.description.value)).toEqual([
      'First service, continued detail',
      'Second service',
    ])
    expect(result.draft!.lines[0]!.description.source?.fragments).toEqual([
      { page: 2, sourceText: 'continued detail', sourceItemIds: ['wrap2'] },
    ])
    expect(
      result.draft!.lines[0]!.netAmountMinor.source?.sourceItemIds,
    ).toEqual(['t1'])
  })

  it('handles a repeated header before a page continuation without attaching the footer', async () => {
    const header = (page: number) => [
      cell(`${page}:hd`, 'Description', 20, 700, 50),
      cell(`${page}:hq`, 'Quantity', 150, 700, 40),
      cell(`${page}:hp`, 'Unit price', 250, 700, 40),
      cell(`${page}:ht`, 'Line total', 350, 700, 40),
    ]
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            cell('1:d', 'First,', 20, 680),
            cell('1:q', '1', 150, 680),
            cell('1:p', '10.00', 250, 680),
            cell('1:t', '10.00', 350, 680),
          ],
        },
        {
          number: 2,
          textItems: [
            ...header(2),
            cell('2:wrap', 'continued detail', 20, 685, 70),
            cell('2:d', 'Second', 20, 660),
            cell('2:q', '1', 150, 660),
            cell('2:p', '5.00', 250, 660),
            cell('2:t', '5.00', 350, 660),
            cell('2:footer', 'Bankverbindung', 20, 640, 80),
          ],
        },
      ],
    })
    expect(result.draft!.lines.map((line) => line.description.value)).toEqual([
      'First, continued detail',
      'Second',
    ])
    expect(
      result.draft!.lines[0]!.description.source?.fragments?.[0],
    ).toMatchObject({ page: 2, sourceItemIds: ['2:wrap'] })
    expect(result.draft!.lines[1]!.description.source?.sourceItemIds).toEqual([
      '2:d',
    ])
  })

  it.each(['Netto', 'Nettosumme', 'Brutto'])(
    'keeps ordinary Total wording but excludes split %s totals, taxes and payment clauses',
    async (summaryLabel) => {
      const result = await run([
        cell('desc-h', 'Description', 20, 700, 50),
        cell('qty-h', 'Quantity', 120, 700, 40),
        cell('price-h', 'Unit price', 230, 700, 40),
        cell('total-h', 'Line total', 340, 700, 40),
        cell('desc', 'Total quality service', 20, 680, 80),
        cell('qty', '2', 120, 680),
        cell('price', '5.00', 230, 680),
        cell('total', '10.00', 340, 680),
        cell('net', summaryLabel, 20, 640, 65),
        cell('net-value', '10.00', 340, 640),
        cell('vat', '19% MwSt', 20, 620, 60),
        cell('vat-value', '1.90', 340, 620),
        cell('gross', 'Gesamtbetrag', 20, 600, 70),
        cell('gross-value', '11.90', 340, 600),
        cell('pay1', 'Zahlbar innerhalb von 10 Tagen', 20, 580, 150),
        cell('pay2', 'Zahlbar innerhalb von 30 Tagen', 20, 560, 150),
      ])
      expect(
        result.candidates.lines.map((line) => line.value.description),
      ).toEqual(['Total quality service'])
      expect(
        result.draft!.lines[0]!.netAmountMinor.source?.sourceItemIds,
      ).toEqual(['total'])
    },
  )

  it('keeps a long wrapped description but stops before footer text', async () => {
    const result = await run([
      cell('hd', 'Description', 20, 700, 50),
      cell('hq', 'Quantity', 120, 700, 40),
      cell('hp', 'Unit price', 230, 700, 40),
      cell('ht', 'Line total', 340, 700, 40),
      cell('d', 'First line', 20, 680, 50),
      cell('q', '1', 120, 680),
      cell('p', '10.00', 230, 680),
      cell('t', '10.00', 340, 680),
      cell('w1', 'second line', 20, 666, 50),
      cell('w2', 'third line', 20, 652, 50),
      cell('w3', 'fourth line', 20, 638, 50),
      cell('w4', 'fifth line', 20, 624, 50),
      cell('footer', 'Vielen Dank für Ihren Auftrag', 20, 610, 100),
    ])
    expect(result.draft!.lines[0]!.description.value).toBe(
      'First line second line third line fourth line fifth line',
    )
    expect(result.draft!.lines[0]!.description.source?.sourceItemIds).toEqual([
      'd',
      'w1',
      'w2',
      'w3',
      'w4',
    ])
  })

  it('keeps invalid printed PE and missing price reviewable instead of omitting the row', async () => {
    const result = await run([
      cell('desc-h', 'Description', 20, 700, 50),
      cell('qty-h', 'Quantity', 120, 700, 40),
      cell('pe-h', 'PE', 210, 700),
      cell('price-h', 'Unit price', 300, 700, 45),
      cell('total-h', 'Line total', 400, 700, 45),
      cell('desc', 'Synthetic work', 20, 680, 60),
      cell('qty', '3 mystery', 120, 680, 45),
      cell('pe', '0', 210, 680),
    ])
    expect(result.draft!.lines).toHaveLength(1)
    const line = result.draft!.lines[0]!
    expect(line.unitCode).toMatchObject({
      status: 'missing',
      source: { sourceItemIds: ['qty'] },
    })
    expect(line.priceBasisQuantity).toMatchObject({
      status: 'missing',
      source: { sourceItemIds: ['pe'] },
    })
    expect(line.unitPriceMinor).toEqual({ status: 'missing' })
    expect(line.netAmountMinor).toEqual({ status: 'missing' })
  })

  it.each(['0', '-100', 'per box', '1/100'])(
    'does not interpret unsupported printed price basis %s',
    async (basis) => {
      const result = await run([
        cell('hd', 'Description', 20, 700, 50),
        cell('hq', 'Quantity', 120, 700, 40),
        cell('hb', 'PE', 210, 700),
        cell('hp', 'Unit price', 300, 700, 45),
        cell('ht', 'Line total', 400, 700, 45),
        cell('d', 'Synthetic work', 20, 680, 60),
        cell('q', '3', 120, 680),
        cell('b', basis, 210, 680),
        cell('p', '1.00', 300, 680),
        cell('t', '0.03', 400, 680),
      ])
      expect(result.draft!.lines[0]!.priceBasisQuantity).toMatchObject({
        status: 'missing',
        source: { sourceItemIds: ['b'] },
      })
      expect(result.draft!.lines[0]!.unitPriceMinor.value).toBe(100)
      expect(
        result.diagnostics.some(
          (entry) => entry.code === 'line-price-basis-unresolved',
        ),
      ).toBe(true)
    },
  )

  it('keeps a row with an ambiguous crossing cell incomplete and reviewable', async () => {
    const result = await run([
      cell('hd', 'Description', 20, 700, 50),
      cell('hq', 'Quantity', 120, 700, 40),
      cell('hp', 'Unit price', 230, 700, 40),
      cell('ht', 'Line total', 340, 700, 40),
      cell('crossed', 'Ambiguous text', 20, 680, 150),
      cell('q', '2', 120, 680),
      cell('p', '5.00', 230, 680),
      cell('t', '10.00', 340, 680),
    ])
    expect(result.draft!.lines).toHaveLength(1)
    expect(result.draft!.lines[0]!.reconciliationRequired).toBe(true)
    expect(result.draft!.lines[0]!.description.value).toBeUndefined()
    expect(result.draft!.lines[0]!.description.source).toBeUndefined()
    expect(
      result.draft!.lines[0]!.occurrence?.alternateLocations?.[0],
    ).toMatchObject({ page: 1, sourceItemIds: ['crossed'] })
    expect(
      result.diagnostics.some((entry) => entry.code === 'line-cells-ambiguous'),
    ).toBe(true)
  })

  it('does not interpret a split numeric quantity as one unit', async () => {
    const result = await run([
      cell('hd', 'Description', 20, 700, 50),
      cell('hq', 'Quantity', 120, 700, 40),
      cell('hp', 'Unit price', 230, 700, 40),
      cell('ht', 'Line total', 340, 700, 40),
      cell('d', 'Synthetic work', 20, 680, 60),
      cell('q', '3 000', 120, 680, 40),
      cell('p', '1.00', 230, 680),
      cell('t', '3.00', 340, 680),
    ])
    expect(result.draft!.lines).toHaveLength(1)
    expect(result.draft!.lines[0]!.quantity).toMatchObject({
      status: 'missing',
      source: { sourceItemIds: ['q'] },
    })
  })

  it('keeps long conventional tables and right-aligned decimal columns', async () => {
    const result = await run([
      cell('hd', 'Description', 20, 700, 50),
      cell('hq', 'Quantity', 120, 700, 40),
      cell('hp', 'Unit price', 230, 700, 40),
      cell('ht', 'Line total', 340, 700, 40),
      cell('d', 'Synthetic work', 20, 300, 60),
      cell('q', '1.5 hours', 125, 300, 55),
      cell('p', '2.00', 250, 300),
      cell('t', '3.00', 360, 300),
    ])
    expect(result.candidates.lines[0]!.value).toMatchObject({
      description: 'Synthetic work',
      quantity: 1.5,
      unitCode: 'HUR',
      unitPriceMinor: 200,
      netAmountMinor: 300,
    })
  })

  it('recognizes two conventional tables, and an earlier conventional table before a position table', async () => {
    const first = [
      cell('h1d', 'Description', 20, 700, 50),
      cell('h1q', 'Quantity', 120, 700, 40),
      cell('h1p', 'Unit price', 230, 700, 40),
      cell('h1t', 'Line total', 340, 700, 40),
      cell('d1', 'First', 20, 680),
      cell('q1', '1', 120, 680),
      cell('p1', '2.00', 230, 680),
      cell('t1', '2.00', 340, 680),
    ]
    const second = [
      cell('h2d', 'Description', 20, 610, 50),
      cell('h2q', 'Quantity', 120, 610, 40),
      cell('h2p', 'Unit price', 230, 610, 40),
      cell('h2t', 'Line total', 340, 610, 40),
      cell('d2', 'Second', 20, 590),
      cell('q2', '1', 120, 590),
      cell('p2', '3.00', 230, 590),
      cell('t2', '3.00', 340, 590),
    ]
    expect(
      (await run([...first, ...second])).candidates.lines.map(
        (line) => line.value.description,
      ),
    ).toEqual(['First', 'Second'])
    const position = [
      cell('pos', 'Pos', 20, 610),
      cell('menge', 'Menge', 90, 610),
      cell('artikel', 'Artikel', 160, 610),
      cell('pe', 'PE', 330, 610),
      cell('ep', 'E-Preis', 390, 610, 30),
      cell('gp', 'G-Preis', 470, 610, 30),
      cell('p', '01', 20, 590),
      cell('q', '3 Stk', 90, 590),
      cell('a', '001', 160, 590),
      cell('b', '100', 330, 590),
      cell('e', '1,00', 390, 590),
      cell('g', '0,03', 470, 590),
      cell('d', 'Product', 160, 575, 40),
    ]
    expect(
      (await run([...first, ...position])).candidates.lines.map(
        (line) => line.value.description,
      ),
    ).toEqual(['First', 'Product'])
  })
})
