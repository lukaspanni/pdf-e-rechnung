import { describe, expect, it } from 'vitest'
import { hasSectionLabel, isSectionBoundary } from '../src/table-sections'

describe('shared table section boundaries', () => {
  it.each([
    'Nettosumme',
    '19% MwSt',
    'Gesamtbetrag',
    'G e s a m t b e t r a g',
    'E n d b e t r a g',
    'zuzüglich MwSt',
    'Zahlbar in 14 Tagen',
    'Vielen Dank',
  ])('recognizes a section label: %s', (text) =>
    expect(isSectionBoundary(text)).toBe(true),
  )

  it.each(['Total quality service', 'VAT consulting', 'Synthetic component'])(
    'does not treat ordinary description text as a section: %s',
    (text) => expect(isSectionBoundary(text)).toBe(false),
  )

  it('recognizes a label in a separate item even if the whole line begins with a position', () => {
    expect(
      hasSectionLabel({
        text: '19 USt 19% 1,90',
        items: [
          { id: 'position', text: '19' },
          { id: 'label', text: 'USt 19%' },
          { id: 'amount', text: '1,90' },
        ],
      }),
    ).toBe(true)
  })
})
