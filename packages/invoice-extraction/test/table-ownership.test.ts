import { describe, expect, it } from 'vitest'
import { editDraftField } from '@app/invoice-core'
import { runInvoiceExtraction } from '../src/runner'
import { createExtractionContext } from '../src/context'
import { extractTableLines } from '../src/line-items'
import { tableIntervals } from '../src/table-ownership'

const cell = (id: string, text: string, x: number, y: number, width = 25) => ({
  id,
  text,
  boundingBox: { x, y, width, height: 10 },
})
const prefix = [
  cell('d1', 'First work', 20, 760, 70),
  cell('a1', '5.00', 400, 760),
  cell('d2', 'Second work', 20, 740, 70),
  cell('a2', '8.00', 400, 740),
]
const profile = [
  cell('hd', 'Description', 20, 700, 50),
  cell('hq', 'Quantity', 120, 700, 40),
  cell('hp', 'Unit price', 230, 700, 40),
  cell('ht', 'Line total', 340, 700, 40),
  cell('d3', 'Third work', 20, 680, 70),
  cell('q3', '1', 120, 680),
  cell('p3', '4.00', 230, 680),
  cell('a3', '4.00', 340, 680),
]
const position = [
  cell('pos', 'Pos', 20, 700),
  cell('qty', 'Menge', 90, 700, 30),
  cell('article', 'Artikel', 160, 700, 30),
  cell('basis', 'PE', 330, 700),
  cell('price', 'E-Preis', 390, 700, 30),
  cell('total', 'G-Preis', 470, 700, 30),
  cell('pos3', '01', 20, 680),
  cell('qty3', '1 Stk', 90, 680, 30),
  cell('article3', 'Third work', 160, 680, 70),
  cell('basis3', '1', 330, 680),
  cell('price3', '4.00', 390, 680),
  cell('total3', '4.00', 470, 680),
]

describe('bounded table ownership', () => {
  it('retains reviewed prefix evidence on rerun', async () => {
    const document = {
      pages: [{ number: 1, textItems: [...prefix, ...profile] }],
    }
    const first = await runInvoiceExtraction(document)
    const draft = first.draft!
    draft.lines[0]!.description = editDraftField(
      draft.lines[0]!.description,
      'Reviewed work',
    )
    const rerun = await runInvoiceExtraction(document, { existingDraft: draft })
    expect(rerun.draft!.lines).toHaveLength(3)
    expect(rerun.draft!.lines[0]!.description).toMatchObject({
      value: 'Reviewed work',
      status: 'user-edited',
      source: { sourceItemIds: ['d1'] },
    })
  })

  it.each([
    ['profile', profile],
    ['position', position],
  ])(
    'extracts a headerless prefix before a %s table once, in source order',
    async (_kind, headed) => {
      const document = {
        pages: [{ number: 1, textItems: [...prefix, ...headed] }],
      }
      const result = await runInvoiceExtraction(document)
      expect(
        result.candidates.lines.map((line) => line.value.description),
      ).toEqual(['First work', 'Second work', 'Third work'])
      expect(result.candidates.lines.map((line) => line.sourceItemIds)).toEqual(
        [
          ['d1', 'a1'],
          ['d2', 'a2'],
          expect.arrayContaining([headed.at(-1)!.id]),
        ],
      )
      expect(
        extractTableLines(createExtractionContext(document), {
          includeHeaderless: false,
        }).map((line) => line.value.description),
      ).toEqual(['Third work'])
    },
  )

  it('does not infer rows after a section boundary or join them to a prefix', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...profile,
            cell('sum', 'Nettosumme', 20, 640, 70),
            cell('sum-value', '17.00', 400, 640),
            cell('charge', 'Other charge', 20, 620, 70),
            cell('charge-value', '3.00', 400, 620),
            cell('charge2', 'Further charge', 20, 600, 70),
            cell('charge-value2', '2.00', 400, 600),
          ],
        },
      ],
    })
    expect(
      result.candidates.lines.map((line) => line.value.description),
    ).toEqual(['Third work'])
  })

  it('keeps page-qualified ownership and marks post-boundary material unknown', () => {
    const context = createExtractionContext({
      pages: [
        {
          number: 1,
          textItems: [
            ...prefix,
            ...profile,
            cell('end', 'Nettosumme', 20, 640),
          ],
        },
        { number: 2, textItems: [cell('d1', 'Other', 20, 700)] },
      ],
    })
    const intervals = tableIntervals(
      1,
      context.lines,
      (line) => line.items.some((item) => item.id === 'hd'),
      new Set(),
    )
    expect(intervals.map((interval) => [interval.page, interval.kind])).toEqual(
      [
        [1, 'unowned'],
        [1, 'headed'],
        [1, 'unknown'],
      ],
    )
    expect(
      intervals
        .flatMap((interval) => interval.lines)
        .every((line) => line.page === 1),
    ).toBe(true)
  })

  it('does not reclassify a later-page inherited table prefix as headerless', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        { number: 1, textItems: profile },
        {
          number: 2,
          textItems: [
            ...prefix,
            ...profile.map((item) => ({ ...item, id: `next-${item.id}` })),
          ],
        },
      ],
    })
    expect(
      result.candidates.lines
        .filter((line) => line.page === 2)
        .map((line) => line.value.description),
    ).toEqual(['Third work'])
  })

  it('does not extract an asymmetric prefix from identical page copies', async () => {
    const items = [...prefix, ...profile]
    const result = await runInvoiceExtraction({
      pages: [1, 2].map((number) => ({
        number,
        pageSize: { width: 600, height: 800 },
        textItems: items.map((item) => ({
          ...item,
          id: `${number}:${item.id}`,
        })),
      })),
    })
    expect(
      result.candidates.lines.map((line) => [
        line.page,
        line.value.description,
      ]),
    ).toEqual([
      [1, 'Third work'],
      [2, 'Third work'],
    ])
  })
})
