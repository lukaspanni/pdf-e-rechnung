import { describe, expect, it } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import { buildReviewQueue, fieldNeedsReview } from './review'
import type { DraftField } from '@app/invoice-core'

describe('review queue', () => {
  it('orders missing required values before uncertain values and arithmetic issues', () => {
    const draft = createInvoiceDraft()
    draft.number = { value: 'INV-1', status: 'uncertain' }
    draft.issueDate = { value: '2026-01-01', status: 'extracted' }
    draft.buyer.name = { value: 'Buyer', status: 'extracted' }
    draft.netTotalMinor = { value: 100, status: 'extracted' }
    draft.taxTotalMinor = { value: 19, status: 'extracted' }
    draft.grossTotalMinor = { value: 100, status: 'extracted' }

    const queue = buildReviewQueue(draft)

    expect(queue.map((issue) => issue.path)).toEqual(
      expect.arrayContaining([
        'seller.name',
        'number',
        'issueDate',
        'buyer.name',
        'netTotalMinor',
        'taxTotalMinor',
        'grossTotalMinor',
      ]),
    )
  })

  it('includes extracted candidates until explicitly confirmed', () => {
    const draft = createInvoiceDraft()
    draft.number = { value: 'INV-1', status: 'extracted' }

    expect(buildReviewQueue(draft)).toContainEqual(
      expect.objectContaining({ path: 'number', priority: 1 }),
    )
  })

  it.each<{
    path: string
    field: DraftField<string>
    expected: boolean
  }>([
    { path: 'payment.bic', field: { status: 'extracted' }, expected: true },
    { path: 'payment.bic', field: { status: 'uncertain' }, expected: true },
    {
      path: 'payment.bic',
      field: { status: 'profile-suggested', value: 'COBADEFF' },
      expected: true,
    },
    {
      path: 'payment.bic',
      field: {
        status: 'user-confirmed',
        value: 'COBADEFF',
        competingEvidence: { value: 'ABCDEFGH' },
      },
      expected: true,
    },
    {
      path: 'payment.bic',
      field: { status: 'user-confirmed', value: 'COBADEFF' },
      expected: false,
    },
    {
      path: 'payment.bic',
      field: { status: 'user-edited', value: '' },
      expected: false,
    },
    {
      path: 'lines.0.unitCode',
      field: { status: 'missing', value: 'C62' },
      expected: true,
    },
    { path: 'lines.0.unitCode', field: { status: 'missing' }, expected: false },
    {
      path: 'payment.bic',
      field: { status: 'missing', value: 'C62' },
      expected: false,
    },
  ])(
    'applies the same review rule to $path ($field.status)',
    ({ path, field, expected }) => {
      expect(fieldNeedsReview(path, field)).toBe(expected)
    },
  )
})
