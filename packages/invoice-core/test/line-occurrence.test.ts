import { describe, expect, it } from 'vitest'
import {
  occurrenceContextKey,
  tombstoneDisposition,
} from '../src/line-occurrence'
import type { InvoiceDraft } from '../src/index'

const line = (
  page: number,
  ids: Array<string>,
  position = '01',
): InvoiceDraft['lines'][number] => ({
  occurrence: { page, sourceItemIds: ids, position, tableContext: 'table' },
  description: { status: 'missing' },
  quantity: { status: 'missing' },
  unitCode: { status: 'missing' },
  unitPriceMinor: { status: 'missing' },
  netAmountMinor: { status: 'missing' },
  vatRateBasisPoints: { status: 'missing' },
})

describe('occurrence tombstones', () => {
  it.each(['not json', '{}', '[1]', '["1",["a"]]', '[1,["a",2]]'])(
    'ignores malformed source keys in both tombstone forms: %s',
    (sourceKey) => {
      const current = line(1, ['a'])
      const contextKey = occurrenceContextKey(current)!
      expect(tombstoneDisposition(current, [current], [sourceKey])).toBe('keep')
      expect(
        tombstoneDisposition(
          current,
          [current],
          [],
          [{ sourceKey, contextKey }],
        ),
      ).toBe('keep')
    },
  )

  it('only removes a uniquely overlapping occurrence on the same page', () => {
    const first = line(1, ['a', 'b'])
    const otherPage = line(2, ['a'])
    const key = JSON.stringify([1, ['a']])
    expect(tombstoneDisposition(first, [first, otherPage], [key])).toBe(
      'removed',
    )
    expect(tombstoneDisposition(otherPage, [first, otherPage], [key])).toBe(
      'keep',
    )
    const ambiguous = line(1, ['a', 'c'], '02')
    expect(tombstoneDisposition(first, [first, ambiguous], [key])).toBe(
      'ambiguous',
    )
  })

  it('falls back to a unique context only when the old anchors disappeared', () => {
    const replacement = line(1, ['new'])
    const contextKey = occurrenceContextKey(replacement)!
    const sourceKey = JSON.stringify([1, ['old']])
    const contexts = [{ sourceKey, contextKey }]
    expect(tombstoneDisposition(replacement, [replacement], [], contexts)).toBe(
      'removed',
    )
    const duplicate = line(1, ['another'])
    expect(
      tombstoneDisposition(replacement, [replacement, duplicate], [], contexts),
    ).toBe('ambiguous')
    const oldAnchorElsewhere = line(1, ['old'], '02')
    expect(
      tombstoneDisposition(
        replacement,
        [replacement, oldAnchorElsewhere],
        [],
        contexts,
      ),
    ).toBe('keep')
  })
})
