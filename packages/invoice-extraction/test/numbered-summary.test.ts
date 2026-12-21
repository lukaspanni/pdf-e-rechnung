import { describe, expect, it } from 'vitest'
import { runInvoiceExtraction } from '../src/runner'
import { mergeEquivalentCandidates } from '../src/candidate-tools'

const cell = (id: string, text: string, x: number, y: number, width = 25) => ({
  id,
  text,
  boundingBox: { x, y, width, height: 10 },
})

describe('numbered summary boundaries', () => {
  it.each(['Total', 'Gross total', 'Payment due', 'Zahlung', '19% MwSt'])(
    'does not parse %s as a six-column position',
    async (label) => {
      const result = await runInvoiceExtraction({
        pages: [
          {
            number: 1,
            textItems: [
              cell('hp', 'Pos', 20, 700),
              cell('hq', 'Menge', 90, 700),
              cell('hd', 'Artikel', 160, 700),
              cell('hb', 'PE', 330, 700),
              cell('hu', 'E-Preis', 390, 700, 30),
              cell('ht', 'G-Preis', 470, 700, 30),
              cell('p', '19', 20, 680),
              cell('d', label, 160, 680, 70),
              cell('t', '12,00', 470, 680),
            ],
          },
        ],
      })
      expect(result.candidates.lines).toEqual([])
    },
  )

  it.each(['Total', 'Gross total', 'Payment due', 'Zahlung', '19% MwSt'])(
    'does not parse %s as a conventional numbered position',
    async (label) => {
      const result = await runInvoiceExtraction({
        pages: [
          {
            number: 1,
            textItems: [
              cell('hp', 'Position', 20, 700, 40),
              cell('hd', 'Description', 100, 700, 50),
              cell('hq', 'Quantity', 220, 700, 40),
              cell('hu', 'Unit price', 320, 700, 50),
              cell('ht', 'Line total', 430, 700, 50),
              cell('p', '19', 20, 680),
              cell('d', label, 100, 680, 70),
              cell('t', '12.00', 430, 680),
            ],
          },
        ],
      })
      expect(result.candidates.lines).toEqual([])
    },
  )
})

describe('physical occurrence deduplication', () => {
  it('retains and flags conflicting readings of the same anchors', () => {
    const candidate = {
      value: { description: 'Synthetic', position: '01', quantity: 1 },
      page: 1,
      certainty: 'medium' as const,
      sourceText: 'Synthetic',
      sourceItemIds: ['a', 'b'],
    }
    const other = { ...candidate, value: { ...candidate.value, quantity: 2 } }
    const result = mergeEquivalentCandidates(
      'lines',
      [candidate, other],
      'test',
    )
    expect(result).toHaveLength(2)
    expect(result.map((item) => item.value)).toEqual([
      { ...candidate.value, hasAmbiguousCells: true },
      { ...other.value, hasAmbiguousCells: true },
    ])
  })

  it('does not merge separate rows because one shared anchor is a subset', () => {
    const candidate = {
      value: { description: 'Synthetic' },
      page: 1,
      certainty: 'medium' as const,
      sourceText: 'Synthetic',
      sourceItemIds: ['shared'],
    }
    const other = { ...candidate, sourceItemIds: ['shared', 'second', 'third'] }
    expect(
      mergeEquivalentCandidates('lines', [candidate, other], 'test'),
    ).toHaveLength(2)
  })
})
