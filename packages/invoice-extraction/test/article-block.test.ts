import { describe, expect, it } from 'vitest'
import { runInvoiceExtraction } from '../src/runner'
import {
  anchor,
  header,
  item,
  legacyAnchor,
  legacyHeader,
} from './article-fixtures'
import type { LineItemExtractionOptions } from '../src/line-items'

describe('article-column blocks', () => {
  it('keeps wide dotted-hyphenated numeric codes and later text in the same item block', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            ...anchor(1, 'a', '01', '04.3456', 680),
            item('1:a-name', 'Synthetic primary', 160, 665, 65),
            item('1:a-code', '000728', 160, 650, 45),
            ...anchor(1, 'b', '02', '000621', 625),
            item('1:b-name', 'Synthetic component', 160, 610, 85),
            item('1:b-code', '01234.05678-90-12345', 160, 595, 90),
            ...anchor(1, 'c', '03', '000735', 570),
            item('1:c-name', 'Synthetic component', 160, 555, 85),
            item('1:c-code', '01234.05678-90-12345', 160, 540, 90),
            item('1:c-wrap', 'Synthetic detail', 160, 525, 80),
            ...anchor(1, 'd', '04', '000918', 500),
            item('1:d-name', 'Synthetic final part', 160, 485, 85),
            item('1:summary', 'Nettosumme', 160, 440, 70),
            item('1:total', '0,12', 470, 440),
            item('1:footer-code', '00345.09876-12-34567', 160, 425, 90),
          ],
        },
      ],
    })
    expect(result.draft!.lines.map((line) => line.description.value)).toEqual([
      'Synthetic primary 000728',
      'Synthetic component 01234.05678-90-12345',
      'Synthetic component 01234.05678-90-12345 Synthetic detail',
      'Synthetic final part',
    ])
    expect(result.draft!.lines[0]!.occurrence).toMatchObject({
      articleId: '04.3456',
      articleIdSource: { page: 1, sourceItemIds: ['1:aarticle'] },
    })
    expect(result.draft!.lines[1]!.description.source?.sourceItemIds).toEqual([
      '1:barticle',
      '1:b-name',
      '1:b-code',
    ])
    expect(result.draft!.lines[2]!.description.source?.sourceItemIds).toEqual([
      '1:carticle',
      '1:c-name',
      '1:c-code',
      '1:c-wrap',
    ])
    expect(
      result.draft!.lines.flatMap(
        (line) => line.description.source?.sourceItemIds ?? [],
      ),
    ).not.toContain('1:footer-code')
    expect(result.draft!.lines.map((line) => line.quantity.value)).toEqual([
      3, 3, 3, 3,
    ])
    expect(
      result.draft!.lines.map((line) => line.priceBasisQuantity?.value),
    ).toEqual([100, 100, 100, 100])
  })

  it('joins fragmented dotted-hyphenated codes without converting them to amounts', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            ...anchor(1, 'a', '01', '000042 Synthetic part', 680),
            item('1:first', '01234', 160, 665, 25),
            item('1:dot', '.', 185, 665, 4),
            item('1:second', '05678', 189, 665, 25),
            item('1:dash1', '-', 214, 665, 4),
            item('1:third', '90', 218, 665, 10),
            item('1:dash2', '-', 228, 665, 4),
            item('1:last', '12345', 232, 665, 25),
          ],
        },
      ],
    })
    expect(result.draft!.lines[0]!.description.value).toBe(
      'Synthetic part 01234.05678-90-12345',
    )
    expect(result.draft!.lines[0]!.description.source?.sourceItemIds).toEqual([
      '1:aarticle',
      '1:first',
      '1:dot',
      '1:second',
      '1:dash1',
      '1:third',
      '1:dash2',
      '1:last',
    ])
    expect(result.draft!.lines[0]!.unitPriceMinor.value).toBe(100)
    expect(result.draft!.lines[0]!.netAmountMinor.value).toBe(3)
  })

  it.each(['AB.012-009', 'ab.012-009'])(
    'retains a mixed dotted and hyphenated code %s',
    async (code) => {
      const result = await runInvoiceExtraction({
        pages: [
          {
            number: 1,
            textItems: [
              ...header(1),
              ...anchor(1, 'a', '01', '000042 Synthetic part', 680),
              item('1:code', code, 160, 665, 65),
            ],
          },
        ],
      })
      expect(result.draft!.lines[0]!.description.value).toBe(
        `Synthetic part ${code}`,
      )
      expect(result.draft!.lines[0]!.description.source?.sourceItemIds).toEqual(
        ['1:aarticle', '1:code'],
      )
    },
  )

  it.each([
    '12.34',
    '12,34',
    '1.234',
    '1.234,56',
    '2025.10.31',
    '2025-10-31',
    '31.10.2025',
    '31-10-2025',
  ])(
    'keeps a price- or date-shaped article-column token %s unresolved',
    async (ambiguous) => {
      const result = await runInvoiceExtraction({
        pages: [
          {
            number: 1,
            textItems: [
              ...header(1),
              ...anchor(1, 'a', '01', '000042 Synthetic part', 680),
              item('1:ambiguous', ambiguous, 160, 665, 65),
              ...anchor(1, 'b', '02', '000093 Other part', 630),
            ],
          },
        ],
      })
      expect(result.draft!.lines[0]!.description.value).toBe('Synthetic part')
      expect(result.draft!.lines[0]!.reconciliationRequired).toBe(true)
      expect(
        result.draft!.lines[0]!.occurrence?.alternateLocations?.[0],
      ).toMatchObject({ page: 1, sourceItemIds: ['1:ambiguous'] })
      expect(result.draft!.lines[1]!.description.value).toBe('Other part')
    },
  )
  it('keeps numeric, hyphenated and alphanumeric codes without importing other columns or totals', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            ...anchor(1, 'a', '01', '000045-07 Synthetic component', 680),
            item('1:a-code1', '0000314', 160, 665, 45),
            item('1:a-code2', '0042-0098', 160, 650, 55),
            item('1:a-code3', 'AB-0037', 160, 635, 55),
            item('1:neighbor', '88', 90, 620),
            ...anchor(1, 'b', '02', '000081 Synthetic component', 590),
            item('1:b-code', '0000314', 160, 575, 45),
            item('1:net', 'Nettosumme', 160, 540, 70),
            item('1:net-amount', '0,06', 470, 540),
            item('1:footer-code', '998877', 160, 525, 50),
            item('1:vat', '19% MwSt', 160, 510, 70),
            item('1:vat-amount', '0,01', 470, 510),
            item('1:payment', 'Zahlbar in 14 Tagen', 160, 490, 100),
          ],
        },
      ],
    })
    expect(
      result.candidates.lines.map((line) => line.value.description),
    ).toEqual([
      'Synthetic component 0000314 0042-0098 AB-0037',
      'Synthetic component 0000314',
    ])
    expect(result.candidates.lines.map((line) => line.value.articleId)).toEqual(
      ['000045-07', '000081'],
    )
    expect(result.draft!.lines[0]!.occurrence).toMatchObject({
      articleId: '000045-07',
      articleIdSource: { page: 1, sourceItemIds: ['1:aarticle'] },
    })
    expect(result.draft!.lines[0]!.description.source?.sourceItemIds).toEqual([
      '1:aarticle',
      '1:a-code1',
      '1:a-code2',
      '1:a-code3',
    ])
    expect(
      result.draft!.lines[0]!.description.source?.sourceItemIds,
    ).not.toContain('1:neighbor')
    expect(result.draft!.lines[1]!.description.source?.sourceItemIds).toEqual([
      '1:barticle',
      '1:b-code',
    ])
    expect(result.draft!.lines.map((line) => line.quantity.value)).toEqual([
      3, 3,
    ])
    expect(
      result.draft!.lines.map((line) => line.priceBasisQuantity?.value),
    ).toEqual([100, 100])
    expect(
      result.draft!.lines.map((line) => line.unitPriceMinor.value),
    ).toEqual([100, 100])
  })

  it('separates a leading article identifier even when the name is a separate text item', async () => {
    const first = anchor(1, 'a', '01', '000042', 680).map((entry) =>
      entry.id === '1:aarticle'
        ? { ...entry, boundingBox: { x: 160, y: 680, width: 35, height: 10 } }
        : entry,
    )
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            ...first,
            item('1:name', 'Synthetic part', 200, 680, 65),
            item('1:code', '003-098', 160, 665, 50),
          ],
        },
      ],
    })
    expect(result.candidates.lines[0]!.value).toMatchObject({
      articleId: '000042',
      description: 'Synthetic part 003-098',
    })
    expect(result.draft!.lines[0]!.description.source?.sourceItemIds).toEqual([
      '1:aarticle',
      '1:name',
      '1:code',
    ])
  })

  it('joins contiguous numeric fragments of the initial article identifier', async () => {
    const first = anchor(1, 'a', '01', '000', 680).map((entry) =>
      entry.id === '1:aarticle'
        ? { ...entry, boundingBox: { x: 160, y: 680, width: 14, height: 10 } }
        : entry,
    )
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            ...first,
            item('1:id-rest', '042', 174, 680, 14),
            item('1:name', 'Synthetic part', 195, 680, 65),
            item('1:code', '003-098', 160, 665, 50),
          ],
        },
      ],
    })
    expect(result.candidates.lines[0]!.value).toMatchObject({
      articleId: '000042',
      description: 'Synthetic part 003-098',
    })
    expect(
      result.draft!.lines[0]!.occurrence?.articleIdSource?.sourceItemIds,
    ).toEqual(['1:aarticle', '1:id-rest'])
    expect(result.draft!.lines[0]!.description.source?.sourceItemIds).toEqual([
      '1:aarticle',
      '1:id-rest',
      '1:name',
      '1:code',
    ])
  })

  it('accepts an indented article code but excludes a nearby quantity-column number', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            ...anchor(1, 'a', '01', '000042 Synthetic part', 680),
            item('1:quantity-neighbor', '77', 140, 665, 12),
            item('1:indented-code', '000239-05', 200, 650, 50),
            ...anchor(1, 'b', '02', '000099 Other part', 620),
          ],
        },
      ],
    })
    expect(result.draft!.lines.map((line) => line.description.value)).toEqual([
      'Synthetic part 000239-05',
      'Other part',
    ])
    expect(result.draft!.lines[0]!.description.source?.sourceItemIds).toEqual([
      '1:aarticle',
      '1:indented-code',
    ])
  })

  it('joins adjacent fragments without joining distinct spaced codes', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            ...anchor(1, 'a', '01', '000042 Synthetic part', 680),
            item('1:first', '003', 160, 665, 15),
            item('1:dash', '-', 175, 665, 4),
            item('1:last', '098', 179, 665, 15),
            item('1:code1', '00044', 160, 650, 25),
            item('1:code2', '00055', 195, 650, 25),
          ],
        },
      ],
    })
    expect(result.draft!.lines[0]!.description.value).toBe(
      'Synthetic part 003-098 00044 00055',
    )
    expect(result.draft!.lines[0]!.description.source?.sourceItemIds).toEqual([
      '1:aarticle',
      '1:first',
      '1:dash',
      '1:last',
      '1:code1',
      '1:code2',
    ])
  })

  it.each(['003 - 098', '001‐009', '001‑009', '001–009', '001−009'])(
    'preserves the printed continuation code %s',
    async (code) => {
      const result = await runInvoiceExtraction({
        pages: [
          {
            number: 1,
            textItems: [
              ...header(1),
              ...anchor(1, 'a', '01', '000042 Synthetic part', 680),
              item('1:code', code, 160, 665, 55),
            ],
          },
        ],
      })
      expect(result.draft!.lines[0]!.description.value).toBe(
        `Synthetic part ${code}`,
      )
      expect(result.draft!.lines[0]!.description.source?.sourceItemIds).toEqual(
        ['1:aarticle', '1:code'],
      )
    },
  )

  it.each([
    '3D printed adapter',
    '2025-08-31 maintenance',
    '31-08-2025 maintenance',
  ])(
    'does not silently strip the ordinary prefix in %s',
    async (description) => {
      const result = await runInvoiceExtraction({
        pages: [
          {
            number: 1,
            textItems: [
              ...header(1),
              ...anchor(1, 'a', '01', description, 680),
            ],
          },
        ],
      })
      expect(result.candidates.lines[0]!.value.description).toBe(description)
      expect(result.candidates.lines[0]!.value.articleId).toBeUndefined()
    },
  )

  it('does not strip numeric-leading descriptions under a non-article header', async () => {
    const headings = header(1).map((entry) =>
      entry.id === '1:harticle' ? { ...entry, text: 'Beschreibung' } : entry,
    )
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...headings,
            ...anchor(1, 'a', '01', '000042 named material', 680),
          ],
        },
      ],
    })
    expect(result.candidates.lines[0]!.value.description).toBe(
      '000042 named material',
    )
    expect(result.candidates.lines[0]!.value.articleId).toBeUndefined()
  })

  it('separates a lowercase alphanumeric article identifier', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            ...anchor(1, 'a', '01', 'ab-007 Synthetic part', 680),
            item('1:code', '00-394', 160, 665, 50),
          ],
        },
      ],
    })
    expect(result.candidates.lines[0]!.value).toMatchObject({
      articleId: 'ab-007',
      description: 'Synthetic part 00-394',
    })
  })

  it('assembles codes under an ordinary Artikel profile without PE', async () => {
    const first = legacyAnchor('1', '01', 'AB-0042 Synthetic work', 680).map(
      (entry) =>
        entry.id === 'q1'
          ? { ...entry, text: '2 Std' }
          : entry.id === 't1'
            ? { ...entry, text: '10,00' }
            : entry,
    )
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...legacyHeader(),
            ...first,
            item('c1', '001207', 160, 665, 45),
            item('c2', '009-014', 160, 650, 50),
            item('c3', 'ZX-8004', 160, 635, 55),
            item('c4a', '004', 160, 620, 15),
            item('c4dash', '-', 175, 620, 4),
            item('c4b', '027', 179, 620, 15),
            item('c5', '01234.05678-90-12345', 160, 605, 90),
            item('sum', 'Nettosumme', 160, 575, 70),
            item('sum-value', '10,00', 430, 575),
          ],
        },
      ],
    })
    expect(result.candidates.lines).toHaveLength(1)
    expect(result.candidates.lines[0]!.value).toMatchObject({
      articleId: 'AB-0042',
      description:
        'Synthetic work 001207 009-014 ZX-8004 004-027 01234.05678-90-12345',
      quantity: 2,
      unitCode: 'HUR',
      unitPriceMinor: 500,
      netAmountMinor: 1000,
    })
    expect(result.draft!.lines[0]!.description.source?.sourceItemIds).toEqual([
      'a1',
      'c1',
      'c2',
      'c3',
      'c4a',
      'c4dash',
      'c4b',
      'c5',
    ])
    expect(result.draft!.lines[0]!.occurrence?.articleId).toBe('AB-0042')
  })

  it('separates a dotted initial identifier under an ordinary Artikel profile', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...legacyHeader(),
            ...legacyAnchor('1', '01', '04.3456 Synthetic work', 680),
            item('dotted-code', '01234.05678-90-12345', 160, 665, 90),
          ],
        },
      ],
    })
    expect(result.candidates.lines[0]!.value).toMatchObject({
      articleId: '04.3456',
      description: 'Synthetic work 01234.05678-90-12345',
    })
    expect(
      result.draft!.lines[0]!.occurrence?.articleIdSource?.sourceItemIds,
    ).toEqual(['a1'])
    expect(result.draft!.lines[0]!.description.source?.sourceItemIds).toEqual([
      'a1',
      'dotted-code',
    ])
  })

  it('retains ordered codes with separate leading-zero IDs under a custom article profile', async () => {
    const options = {
      includeHeaderless: false,
      headerProfiles: [
        {
          id: 'custom-article-number',
          kind: 'quantity-price',
          headers: {
            position: ['Line'],
            quantity: ['Count'],
            description: ['Artikel-Nr.'],
            unitPrice: ['Einzelpreis'],
            lineTotal: ['Betrag'],
          },
        },
      ],
    } satisfies LineItemExtractionOptions
    const result = await runInvoiceExtraction(
      {
        pages: [
          {
            number: 1,
            textItems: [
              item('custom:hpos', 'Line', 20, 700),
              item('custom:hqty', 'Count', 90, 700),
              item('custom:article-header', 'Artikel-Nr.', 160, 700, 55),
              item('custom:hprice', 'Einzelpreis', 330, 700, 55),
              item('custom:htotal', 'Betrag', 430, 700, 40),
              item('custom:first-position', '01', 20, 680),
              item('custom:first-quantity', '1 Stk', 90, 680, 30),
              item(
                'custom:first-article',
                '000045-07 Synthetic part',
                160,
                680,
                115,
              ),
              item('custom:first-price', '5,00', 330, 680),
              item('custom:first-total', '5,00', 430, 680),
              item('custom:numeric-code', '0000314', 160, 670, 45),
              item('custom:hyphenated-code', '0042-0098', 160, 660, 55),
              item('custom:mixed-code', 'AB-0037', 160, 650, 50),
              item('custom:second-position', '02', 20, 620),
              item('custom:second-quantity', '2 Stk', 90, 620, 30),
              item(
                'custom:second-article',
                '000081-09 Other work',
                160,
                620,
                110,
              ),
              item('custom:second-price', '3,00', 330, 620),
              item('custom:second-total', '6,00', 430, 620),
              item('custom:summary', 'Nettosumme', 160, 590, 70),
              item('custom:summary-amount', '11,00', 430, 590),
              item('custom:footer-code', '009911', 160, 575, 45),
            ],
          },
        ],
      },
      { lineItems: options },
    )

    expect(result.candidates.lines.map((line) => line.value)).toMatchObject([
      {
        articleId: '000045-07',
        description: 'Synthetic part 0000314 0042-0098 AB-0037',
      },
      { articleId: '000081-09', description: 'Other work' },
    ])
    expect(result.draft!.lines[0]!.description.source).toEqual({
      page: 1,
      sourceText: '000045-07 Synthetic part 0000314 0042-0098 AB-0037',
      sourceItemIds: [
        'custom:first-article',
        'custom:numeric-code',
        'custom:hyphenated-code',
        'custom:mixed-code',
      ],
    })
    expect(result.draft!.lines[1]!.description.source?.sourceItemIds).toEqual([
      'custom:second-article',
    ])
  })
})
