import { describe, expect, it } from 'vitest'
import { runInvoiceExtraction } from '../src/runner'

const cell = (id: string, text: string, x: number, y: number, width = 25) => ({
  id,
  text,
  boundingBox: { x, y, width, height: 10 },
})

describe('table occurrences and section boundaries', () => {
  it('does not silently attach an ambiguous page-leading description to the prior row', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            cell('hd', 'Description', 20, 700, 50),
            cell('hq', 'Quantity', 150, 700, 40),
            cell('hp', 'Unit price', 250, 700, 40),
            cell('ht', 'Line total', 350, 700, 40),
            cell('d1', 'First service.', 20, 680, 60),
            cell('q1', '1', 150, 680),
            cell('p1', '10.00', 250, 680),
            cell('t1', '10.00', 350, 680),
          ],
        },
        {
          number: 2,
          textItems: [
            cell('prefix', 'Next project', 20, 710, 70),
            cell('d2', 'Second service', 20, 680, 70),
            cell('q2', '2', 150, 680),
            cell('p2', '5.00', 250, 680),
            cell('t2', '10.00', 350, 680),
          ],
        },
      ],
    })
    expect(result.draft!.lines.map((line) => line.description.value)).toEqual([
      'First service.',
      'Second service',
    ])
    expect(
      result.draft!.lines.every((line) => line.reconciliationRequired),
    ).toBe(true)
    expect(
      result.draft!.lines[0]!.occurrence?.alternateLocations?.[0],
    ).toMatchObject({ page: 2, sourceItemIds: ['prefix'] })
    expect(
      result.draft!.lines[1]!.occurrence?.alternateLocations?.[0],
    ).toMatchObject({ page: 2, sourceItemIds: ['prefix'] })
  })
  it('excludes a numbered tax summary without excluding a genuine VAT-related description', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            cell('h-pos', 'Pos', 20, 700),
            cell('h-qty', 'Menge', 90, 700),
            cell('h-article', 'Artikel', 160, 700),
            cell('h-basis', 'PE', 330, 700),
            cell('h-price', 'E-Preis', 390, 700, 30),
            cell('h-total', 'G-Preis', 470, 700, 30),
            cell('pos', '01', 20, 680),
            cell('qty', '1 Stk', 90, 680),
            cell('article', '001', 160, 680),
            cell('basis', '1', 330, 680),
            cell('price', '10,00', 390, 680),
            cell('total', '10,00', 470, 680),
            cell('desc', 'VAT consulting', 160, 665, 80),
            cell('tax-position', '19', 20, 620),
            cell('tax-label', 'USt 19%', 160, 620, 60),
            cell('tax-total', '1,90', 470, 620),
          ],
        },
      ],
    })
    expect(
      result.candidates.lines.map((line) => line.value.description),
    ).toEqual(['VAT consulting'])
    expect(result.draft!.lines[0]!.description.source?.sourceItemIds).toEqual([
      'article',
      'desc',
    ])
  })
  it.each([
    ['C62', 'C62'],
    ['HUR', 'HUR'],
    ['Stck', 'C62'],
  ])('recognizes the explicitly printed unit %s', async (token, code) => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            cell('hd', 'Description', 20, 700, 50),
            cell('hq', 'Quantity', 120, 700, 40),
            cell('hp', 'Unit price', 230, 700, 40),
            cell('ht', 'Line total', 340, 700, 40),
            cell('d', 'Synthetic work', 20, 680, 60),
            cell('q', `3 ${token}`, 120, 680, 40),
            cell('p', '1.00', 230, 680),
            cell('t', '3.00', 340, 680),
          ],
        },
      ],
    })
    expect(result.draft!.lines[0]!.unitCode).toMatchObject({
      value: code,
      source: { sourceItemIds: ['q'] },
    })
  })

  it('does not guess which of two headerless money columns is the line total', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            cell('d1', 'First work', 20, 700, 70),
            cell('p1', '1.00', 300, 700),
            cell('t1', '2.00', 400, 700),
            cell('d2', 'Second work', 20, 680, 70),
            cell('p2', '3.00', 300, 680),
            cell('t2', '6.00', 400, 680),
          ],
        },
      ],
    })
    expect(result.draft!.lines).toHaveLength(2)
    expect(
      result.draft!.lines.every(
        (line) =>
          line.netAmountMinor.value === undefined &&
          line.reconciliationRequired,
      ),
    ).toBe(true)
    expect(
      result.draft!.lines[0]!.occurrence?.alternateLocations?.[0]
        ?.sourceItemIds,
    ).toEqual(['p1', 't1'])
  })
  it('keeps headerless continuation evidence page-qualified when both pages establish matching columns', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            cell('1:d1', 'First work', 20, 700, 60),
            cell('1:a1', '5.00', 400, 700),
            cell('1:d2', 'Second work,', 20, 660, 70),
            cell('1:a2', '8.00', 400, 660),
          ],
        },
        {
          number: 2,
          textItems: [
            cell('2:wrap', 'continued detail', 20, 710, 70),
            cell('2:d1', 'Third work', 20, 680, 60),
            cell('2:a1', '4.00', 400, 680),
            cell('2:d2', 'Fourth work', 20, 640, 60),
            cell('2:a2', '6.00', 400, 640),
            cell('2:footer', 'Nettosumme', 20, 610, 60),
            cell('2:sum', '23.00', 400, 610),
          ],
        },
      ],
    })
    expect(result.draft!.lines.map((line) => line.description.value)).toEqual([
      'First work',
      'Second work, continued detail',
      'Third work',
      'Fourth work',
    ])
    expect(result.draft!.lines[1]!.description.source?.fragments).toEqual([
      { page: 2, sourceText: 'continued detail', sourceItemIds: ['2:wrap'] },
    ])
    expect(
      result.draft!.lines[1]!.netAmountMinor.source?.sourceItemIds,
    ).toEqual(['1:a2'])
    expect(result.draft!.lines[2]!.description.value).not.toContain(
      'continued detail',
    )
  })

  it('continues an established headerless table onto a page with only one compatible row', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            cell('1:d1', 'First work', 20, 700, 60),
            cell('1:a1', '5.00', 400, 700),
            cell('1:d2', 'Second work,', 20, 660, 70),
            cell('1:a2', '8.00', 400, 660),
          ],
        },
        {
          number: 2,
          textItems: [
            cell('2:wrap', 'continued detail', 20, 710, 70),
            cell('2:d1', 'Third work', 20, 680, 60),
            cell('2:a1', '4.00', 400, 680),
            cell('2:footer', 'Nettosumme', 20, 620, 60),
            cell('2:sum', '17.00', 400, 620),
          ],
        },
      ],
    })
    expect(result.draft!.lines.map((line) => line.description.value)).toEqual([
      'First work',
      'Second work, continued detail',
      'Third work',
    ])
    expect(
      result.draft!.lines[1]!.description.source?.fragments?.[0],
    ).toMatchObject({ page: 2, sourceItemIds: ['2:wrap'] })
    expect(
      result.draft!.lines[2]!.netAmountMinor.source?.sourceItemIds,
    ).toEqual(['2:a1'])
  })
  it.each([
    'Nettobetrag',
    'Net total',
    'Tax amount',
    'Balance due',
    'Rechnungssumme',
    '2 % Skonto',
    'Netto',
    'Brutto',
    'Netto Betrag',
  ])(
    'never infers positions from headerless summary rows beginning with %s',
    async (label) => {
      const result = await runInvoiceExtraction({
        pages: [
          {
            number: 1,
            textItems: [
              cell('label', label, 20, 700, 80),
              cell('value', '20.00', 400, 700),
              cell('label2', 'Other charge', 20, 680, 80),
              cell('value2', '5.00', 400, 680),
            ],
          },
        ],
      })
      expect(result.candidates.lines).toEqual([])
    },
  )

  it('keeps same-valued positions on one page and across non-identical pages', async () => {
    const header = (page: number) => [
      cell(`${page}:hd`, 'Description', 20, 700, 50),
      cell(`${page}:hq`, 'Quantity', 120, 700, 40),
      cell(`${page}:hp`, 'Unit price', 230, 700, 40),
      cell(`${page}:ht`, 'Line total', 340, 700, 40),
    ]
    const row = (page: number, id: string, y: number) => [
      cell(`${page}:${id}d`, 'Identical service', 20, y, 80),
      cell(`${page}:${id}q`, '1', 120, y),
      cell(`${page}:${id}p`, '2.00', 230, y),
      cell(`${page}:${id}t`, '2.00', 340, y),
    ]
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [...header(1), ...row(1, 'a', 680), ...row(1, 'b', 650)],
        },
        {
          number: 2,
          textItems: [
            cell('2:title', 'Different metadata', 20, 740, 80),
            ...header(2),
            ...row(2, 'c', 680),
          ],
        },
      ],
    })
    expect(
      result.candidates.lines.map((line) => line.value.description),
    ).toEqual(['Identical service', 'Identical service', 'Identical service'])
    expect(
      result.draft!.lines.map((line) => line.description.source?.sourceItemIds),
    ).toEqual([['1:ad'], ['1:bd'], ['2:cd']])
    expect(result.draft!.duplicatePageProposals).toBeUndefined()
  })

  it('flags ambiguous headerless page-leading text rather than assigning it to a row', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            cell('1:d1', 'First work', 20, 700, 60),
            cell('1:a1', '5.00', 400, 700),
            cell('1:d2', 'Second work.', 20, 660, 70),
            cell('1:a2', '8.00', 400, 660),
          ],
        },
        {
          number: 2,
          textItems: [
            cell('2:prefix', 'Next project', 20, 710, 70),
            cell('2:d1', 'Third work', 20, 680, 60),
            cell('2:a1', '4.00', 400, 680),
            cell('2:d2', 'Fourth work', 20, 640, 60),
            cell('2:a2', '6.00', 400, 640),
          ],
        },
      ],
    })
    expect(result.draft!.lines[1]!.description.value).toBe('Second work.')
    expect(result.draft!.lines[1]!.reconciliationRequired).toBe(true)
    expect(result.draft!.lines[2]!.reconciliationRequired).toBe(true)
    expect(
      result.draft!.lines[1]!.occurrence?.alternateLocations?.[0],
    ).toMatchObject({ page: 2, sourceItemIds: ['2:prefix'] })
  })
})
