import { describe, expect, it } from 'vitest'
import { verifyInvoiceDraft } from '@app/invoice-core'
import { runInvoiceExtraction } from '../src/runner'
import {
  anchor,
  header,
  item,
  legacyAnchor,
  legacyHeader,
} from './article-fixtures'

describe('article-column boundaries', () => {
  it('does not make a neighboring price line and article code into a false conventional row', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...legacyHeader(),
            ...legacyAnchor('1', '01', '000012 Synthetic work', 680),
            item('neighbor', '2,00', 330, 665),
            item('code', '003-098', 160, 650, 50),
            ...legacyAnchor('2', '02', '000099 Other work', 620),
          ],
        },
      ],
    })
    expect(result.draft!.lines.map((line) => line.description.value)).toEqual([
      'Synthetic work',
      'Other work',
    ])
    expect(result.draft!.lines[0]!.reconciliationRequired).toBe(true)
    expect(
      result.draft!.lines[0]!.occurrence?.alternateLocations?.[0],
    ).toMatchObject({ page: 1, sourceItemIds: ['code'] })
    expect(
      result.draft!.lines[0]!.description.source?.sourceItemIds,
    ).not.toContain('neighbor')
  })

  it('flags a price-shaped token in a conventional article column instead of appending it', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...legacyHeader(),
            ...legacyAnchor('1', '01', '000012 Synthetic work', 680),
            item('ambiguous', '12.34', 160, 665, 40),
            ...legacyAnchor('2', '02', '000099 Other work', 630),
          ],
        },
      ],
    })
    expect(result.draft!.lines.map((line) => line.description.value)).toEqual([
      'Synthetic work',
      'Other work',
    ])
    expect(result.draft!.lines[0]!.reconciliationRequired).toBe(true)
    expect(
      result.draft!.lines[0]!.occurrence?.alternateLocations?.[0],
    ).toMatchObject({ page: 1, sourceItemIds: ['ambiguous'] })
  })

  it('retains a split price-shaped token as ambiguous article evidence', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            ...anchor(1, 'a', '01', '000042 Synthetic part', 680),
            item('1:first', '12', 160, 665, 10),
            item('1:dot', '.', 170, 665, 4),
            item('1:last', '34', 174, 665, 10),
            ...anchor(1, 'b', '02', '000099 Other part', 630),
          ],
        },
      ],
    })
    expect(result.draft!.lines[0]!.description.value).toBe('Synthetic part')
    expect(result.draft!.lines[0]!.reconciliationRequired).toBe(true)
    expect(
      result.draft!.lines[0]!.occurrence?.alternateLocations?.[0],
    ).toMatchObject({ page: 1, sourceItemIds: ['1:first', '1:dot', '1:last'] })
  })

  it('does not silently classify a price-shaped initial token as an article identifier', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            ...anchor(1, 'a', '01', '12.34 Synthetic part', 680),
          ],
        },
      ],
    })
    expect(result.draft!.lines[0]!.description.value).toBe(
      '12.34 Synthetic part',
    )
    expect(result.draft!.lines[0]!.occurrence?.articleId).toBeUndefined()
    expect(result.draft!.lines[0]!.reconciliationRequired).toBe(true)
    expect(
      result.draft!.lines[0]!.occurrence?.alternateLocations?.[0],
    ).toMatchObject({ page: 1, sourceItemIds: ['1:aarticle'] })
  })

  it('keeps a conventional article continuation page-qualified', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...legacyHeader(),
            ...legacyAnchor('1', '01', '000012 Synthetic work,', 680),
          ],
        },
        {
          number: 2,
          textItems: [
            item('code', '003-098', 160, 710, 50),
            ...legacyAnchor('2', '02', '000099 Other work', 680),
          ],
        },
      ],
    })
    expect(result.draft!.lines.map((line) => line.description.value)).toEqual([
      'Synthetic work, 003-098',
      'Other work',
    ])
    expect(result.draft!.lines[0]!.description.source?.fragments).toEqual([
      { page: 2, sourceText: '003-098', sourceItemIds: ['code'] },
    ])
  })

  it('flags a page-leading code when a conventional next row has no separate article identifier', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...legacyHeader(),
            ...legacyAnchor('1', '01', '000012 Synthetic work,', 680),
          ],
        },
        {
          number: 2,
          textItems: [
            item('code', '003-098', 160, 710, 50),
            ...legacyAnchor('2', '02', 'Other work', 680),
          ],
        },
      ],
    })
    expect(result.draft!.lines.map((line) => line.description.value)).toEqual([
      'Synthetic work,',
      'Other work',
    ])
    expect(
      result.draft!.lines.every((line) => line.reconciliationRequired),
    ).toBe(true)
    expect(
      result.draft!.lines[1]!.occurrence?.alternateLocations?.[0],
    ).toMatchObject({ page: 2, sourceItemIds: ['code'] })
  })

  it('keeps page-qualified numeric continuations and does not append the following item', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            ...anchor(1, 'a', '01', '000042 Synthetic part,', 680),
          ],
        },
        {
          number: 2,
          textItems: [
            item('2:code', '0007-0024', 160, 710, 55),
            ...anchor(2, 'b', '02', '000093 Other part', 680),
            item('2:b-code', '001789', 160, 665, 45),
            item('2:sum', 'Nettosumme', 160, 620, 70),
            item('2:sum-amount', '0,06', 470, 620),
          ],
        },
      ],
    })
    expect(result.draft!.lines.map((line) => line.description.value)).toEqual([
      'Synthetic part, 0007-0024',
      'Other part 001789',
    ])
    expect(result.draft!.lines[0]!.description.source?.fragments).toEqual([
      { page: 2, sourceText: '0007-0024', sourceItemIds: ['2:code'] },
    ])
    expect(result.draft!.lines[1]!.description.source?.sourceItemIds).toEqual([
      '2:barticle',
      '2:b-code',
    ])
  })

  it('keeps split page-leading codes on the correct page', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            ...anchor(1, 'a', '01', '000042 Synthetic part,', 680),
          ],
        },
        {
          number: 2,
          textItems: [
            item('2:first', '003', 160, 710, 15),
            item('2:dash', '-', 175, 710, 4),
            item('2:last', '098', 179, 710, 15),
            ...anchor(2, 'b', '02', '000093 Other part', 680),
          ],
        },
      ],
    })
    expect(result.draft!.lines.map((line) => line.description.value)).toEqual([
      'Synthetic part, 003-098',
      'Other part',
    ])
    expect(
      result.draft!.lines[0]!.description.source?.fragments?.[0],
    ).toMatchObject({ page: 2, sourceItemIds: ['2:first', '2:dash', '2:last'] })
  })

  it('keeps consecutive numeric codes after an established page continuation', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            ...anchor(1, 'a', '01', '000042 Synthetic part,', 680),
          ],
        },
        {
          number: 2,
          textItems: [
            item('2:code1', '000876', 160, 710, 50),
            item('2:code2', '003-098', 160, 696, 50),
            ...anchor(2, 'b', '02', '000093 Other part', 665),
          ],
        },
      ],
    })
    expect(result.draft!.lines.map((line) => line.description.value)).toEqual([
      'Synthetic part, 000876 003-098',
      'Other part',
    ])
    expect(
      result.draft!.lines[0]!.description.source?.fragments?.map(
        (source) => source.sourceItemIds,
      ),
    ).toEqual([['2:code1'], ['2:code2']])
  })

  it.each(['Synthetic part', 'Synthetic part,'])(
    'does not silently assign a page-leading code that could belong to the next item (%s)',
    async (name) => {
      const result = await runInvoiceExtraction({
        pages: [
          {
            number: 1,
            textItems: [
              ...header(1),
              ...anchor(1, 'a', '01', `000042 ${name}`, 680),
            ],
          },
          {
            number: 2,
            textItems: [
              item('2:prefix', '000876', 160, 710, 50),
              ...anchor(2, 'b', '02', 'Other part', 680),
            ],
          },
        ],
      })
      expect(result.draft!.lines.map((line) => line.description.value)).toEqual(
        [name, 'Other part'],
      )
      expect(
        result.draft!.lines.every((line) => line.reconciliationRequired),
      ).toBe(true)
      expect(
        result.draft!.lines[0]!.occurrence?.alternateLocations?.[0],
      ).toMatchObject({ page: 2, sourceItemIds: ['2:prefix'] })
      expect(
        result.draft!.lines[1]!.occurrence?.alternateLocations?.[0],
      ).toMatchObject({ page: 2, sourceItemIds: ['2:prefix'] })
      expect(() => verifyInvoiceDraft(result.draft!)).toThrow(
        /zugeordnete Positionen/,
      )
    },
  )

  it.each([665, 650])(
    'does not silently assign a code near a neighboring-column value (y=%s)',
    async (codeY) => {
      const result = await runInvoiceExtraction({
        pages: [
          {
            number: 1,
            textItems: [
              ...header(1),
              ...anchor(1, 'a', '01', '000042 Synthetic part', 680),
              item('1:neighbor', '7', 90, 665),
              item('1:uncertain-code', '000876', 160, codeY, 45),
              ...anchor(1, 'b', '02', '000099 Other part', 620),
            ],
          },
        ],
      })
      expect(result.draft!.lines.map((line) => line.description.value)).toEqual(
        ['Synthetic part', 'Other part'],
      )
      expect(
        result.draft!.lines.every((line) => line.reconciliationRequired),
      ).toBe(true)
      expect(
        result.draft!.lines[0]!.occurrence?.alternateLocations?.[0],
      ).toMatchObject({ page: 1, sourceItemIds: ['1:uncertain-code'] })
      expect(
        result.draft!.lines[0]!.description.source?.sourceItemIds,
      ).not.toContain('1:neighbor')
    },
  )

  it('stops at a footer before a numeric footer identifier', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            ...anchor(1, 'a', '01', '000042 Synthetic part', 680),
            item('1:code', '003-098', 160, 665, 50),
            item('1:footer', 'Vielen Dank', 160, 650, 65),
            item('1:footer-number', '009911', 160, 635, 45),
          ],
        },
      ],
    })
    expect(result.draft!.lines).toHaveLength(1)
    expect(result.draft!.lines[0]!.description.value).toBe(
      'Synthetic part 003-098',
    )
    expect(result.draft!.lines[0]!.description.source?.sourceItemIds).toEqual([
      '1:aarticle',
      '1:code',
    ])
  })

  it('retains a code spanning multiple columns as reviewable evidence', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...header(1),
            ...anchor(1, 'a', '01', '000042 Synthetic part', 680),
            item('1:wide-code', '000876-002', 160, 665, 200),
          ],
        },
      ],
    })
    expect(result.draft!.lines[0]!.description.value).toBe('Synthetic part')
    expect(result.draft!.lines[0]!.reconciliationRequired).toBe(true)
    expect(
      result.draft!.lines[0]!.occurrence?.alternateLocations?.[0],
    ).toMatchObject({ page: 1, sourceItemIds: ['1:wide-code'] })
  })
})
