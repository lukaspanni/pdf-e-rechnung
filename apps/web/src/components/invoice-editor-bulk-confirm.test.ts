import { describe, expect, it } from 'vitest'
import { createInvoiceDraft, effectiveInvoiceLines } from '@app/invoice-core'
import {
  bulkConfirmationCandidates,
  createBulkConfirmationPlan,
  eligibleBulkConfirmationCount,
  eligibleBulkConfirmationPaths,
} from './invoice-editor-bulk-confirm'
import type { DraftField, InvoiceDraft } from '@app/invoice-core'

const candidates = (
  ...fields: Array<[string, DraftField<unknown> | undefined]>
) => fields.flatMap(([path, field]) => (field ? [{ path, field }] : []))

describe('bulk confirmation eligibility', () => {
  it('fails closed when a line target is missing or out of range', () => {
    const draft = createInvoiceDraft()
    draft.lines = [
      {
        description: { value: 'Line A', status: 'extracted' },
        quantity: { value: 1, status: 'user-confirmed' },
        unitCode: { value: 'C62', status: 'user-confirmed' },
        unitPriceMinor: { value: 100, status: 'user-confirmed' },
        netAmountMinor: { value: 100, status: 'user-confirmed' },
        vatRateBasisPoints: { value: 1900, status: 'user-confirmed' },
      },
    ]

    // @ts-expect-error runtime defense: line candidate lookup requires a target
    expect(bulkConfirmationCandidates(draft, 'lines')).toEqual([])
    expect(bulkConfirmationCandidates(draft, 'lines', 1)).toEqual([])

    // @ts-expect-error runtime defense: line plans require a target index
    const unscopedPlan = createBulkConfirmationPlan({
      draft,
      section: 'lines',
      validationIssues: [],
    })
    expect(unscopedPlan).toBeUndefined()
    expect(
      createBulkConfirmationPlan({
        draft,
        section: 'lines',
        lineIndex: 1,
        validationIssues: [],
      }),
    ).toBeUndefined()
    expect(draft.lines[0]?.description.status).toBe('extracted')
  })

  it('counts a scoped line without iterating or snapshotting sibling lines', () => {
    const draft = createInvoiceDraft()
    draft.lines = [
      {
        description: { value: 'Line A', status: 'extracted' },
        quantity: { value: 1, status: 'user-confirmed' },
        unitCode: { value: 'C62', status: 'user-confirmed' },
        unitPriceMinor: { value: 100, status: 'user-confirmed' },
        netAmountMinor: { value: 100, status: 'user-confirmed' },
        vatRateBasisPoints: { value: 1900, status: 'user-confirmed' },
      },
      {
        description: { value: 'Line B', status: 'extracted' },
        quantity: { value: 1, status: 'user-confirmed' },
        unitCode: { value: 'C62', status: 'user-confirmed' },
        unitPriceMinor: { value: 100, status: 'user-confirmed' },
        netAmountMinor: { value: 100, status: 'user-confirmed' },
        vatRateBasisPoints: { value: 1900, status: 'user-confirmed' },
      },
    ]
    const lines = draft.lines
    draft.lines = new Proxy(lines, {
      get(target, property, receiver) {
        if (
          property === Symbol.iterator ||
          property === 'filter' ||
          property === 'map' ||
          property === 'forEach'
        )
          throw new Error('Scoped line count must not iterate the full list')
        return Reflect.get(target, property, receiver)
      },
    })

    expect(
      eligibleBulkConfirmationCount({
        draft,
        section: 'lines',
        lineIndex: 1,
        validationIssues: [],
      }),
    ).toBe(1)
  })

  it('matches effective invoice visibility for kept, hidden, pending, and unanchored lines', () => {
    const draft = createInvoiceDraft()
    const line = (
      description: string,
      occurrence?: InvoiceDraft['lines'][number]['occurrence'],
    ): InvoiceDraft['lines'][number] => ({
      ...(occurrence ? { occurrence } : {}),
      description: { value: description, status: 'extracted' },
      quantity: { status: 'missing' },
      unitCode: { status: 'missing' },
      unitPriceMinor: { status: 'missing' },
      netAmountMinor: { status: 'missing' },
      vatRateBasisPoints: { status: 'missing' },
    })
    draft.lines = [
      line('No occurrence'),
      line('Kept copy', { page: 1, sourceItemIds: ['kept-copy'] }),
      line('Collapsed copy', { page: 2, sourceItemIds: ['collapsed-copy'] }),
      line('Unresolved copy', { page: 3, sourceItemIds: ['pending-copy'] }),
    ]
    draft.duplicatePageProposals = [
      {
        originalPage: 10,
        copyPage: 1,
        fingerprint: 'kept-copy',
        decision: 'kept',
      },
      {
        originalPage: 10,
        copyPage: 2,
        fingerprint: 'collapsed-copy',
        decision: 'collapsed',
      },
      {
        originalPage: 10,
        copyPage: 3,
        fingerprint: 'unresolved-copy',
        decision: 'pending',
      },
    ]
    const effectiveLines = new Set(effectiveInvoiceLines(draft))

    expect(
      draft.lines.map((item, lineIndex) => ({
        line: item.description.value,
        eligibleCount: eligibleBulkConfirmationCount({
          draft,
          section: 'lines',
          lineIndex,
          validationIssues: [],
        }),
        isEffective: effectiveLines.has(item),
      })),
    ).toEqual([
      { line: 'No occurrence', eligibleCount: 1, isEffective: true },
      { line: 'Kept copy', eligibleCount: 1, isEffective: true },
      { line: 'Collapsed copy', eligibleCount: 0, isEffective: false },
      { line: 'Unresolved copy', eligibleCount: 0, isEffective: false },
    ])
  })

  it('returns distinct populated reviewable paths only', () => {
    const draft = createInvoiceDraft()
    draft.number = { value: 'INV-42', status: 'extracted' }
    draft.currency = { value: 'EUR', status: 'user-confirmed' }
    draft.issueDate = { status: 'extracted' }

    expect(
      eligibleBulkConfirmationPaths({
        draft,
        candidates: candidates(
          ['number', draft.number],
          ['currency', draft.currency],
          ['issueDate', draft.issueDate],
          ['number', draft.number],
        ),
      }),
    ).toEqual(['number'])
  })

  it('allows a populated suggested unit despite its confirm-required validation message', () => {
    const draft = createInvoiceDraft()
    draft.lines = [
      {
        description: { status: 'missing' },
        quantity: { status: 'missing' },
        unitCode: { value: 'C62', status: 'missing' },
        unitPriceMinor: { status: 'missing' },
        netAmountMinor: { status: 'missing' },
        vatRateBasisPoints: { status: 'missing' },
      },
    ]

    expect(
      eligibleBulkConfirmationPaths({
        draft,
        candidates: candidates(['lines.0.unitCode', draft.lines[0]?.unitCode]),
      }),
    ).toEqual(['lines.0.unitCode'])
  })

  it('blocks invalid values and preserves competing or stale-PDF evidence', () => {
    const draft = createInvoiceDraft()
    draft.issueDate = { value: '2026-02-30', status: 'extracted' }
    draft.number = {
      value: 'INV-42',
      status: 'extracted',
      competingEvidence: { value: 'INV-43' },
    }
    draft.netTotalMinor = {
      value: 1000,
      status: 'extracted',
      latestEvidenceMissing: true,
    }

    expect(
      eligibleBulkConfirmationPaths({
        draft,
        candidates: candidates(
          ['issueDate', draft.issueDate],
          ['number', draft.number],
          ['netTotalMinor', draft.netTotalMinor],
        ),
      }),
    ).toEqual([])
  })

  it('does not bulk-confirm settings-profile values or dedicated safety fields', () => {
    const draft = createInvoiceDraft()
    draft.seller.name = {
      value: 'Example GmbH',
      status: 'profile-suggested',
      origin: 'settings-profile',
    }
    draft.payment.printedPayable = { value: 1000, status: 'extracted' }
    draft.zeroVatCategory = { value: 'Z', status: 'uncertain' }
    draft.zeroVatExemptionReason = { value: 'Befreit', status: 'extracted' }

    expect(
      eligibleBulkConfirmationPaths({
        draft,
        candidates: candidates(
          ['seller.name', draft.seller.name],
          ['payment.printedPayable', draft.payment.printedPayable],
          ['zeroVatCategory', draft.zeroVatCategory],
          ['zeroVatExemptionReason', draft.zeroVatExemptionReason],
        ),
      }),
    ).toEqual([])
    expect(draft.payment.reviewBinding).toBeUndefined()
    expect(draft.zeroVatReviewBinding).toBeUndefined()
  })

  it('keeps unevidenced seller and buyer country defaults out of bulk confirmation', () => {
    const draft = createInvoiceDraft()
    draft.seller.name = { value: 'Seller GmbH', status: 'extracted' }
    draft.buyer.name = { value: 'Buyer GmbH', status: 'extracted' }
    draft.seller.countryCode = {
      value: 'DE',
      status: 'profile-suggested',
      origin: 'settings-default',
    }
    draft.buyer.countryCode = {
      value: 'DE',
      status: 'profile-suggested',
      origin: 'settings-default',
    }

    expect(
      eligibleBulkConfirmationPaths({
        draft,
        candidates: candidates(
          ['seller.name', draft.seller.name],
          ['seller.countryCode', draft.seller.countryCode],
          ['buyer.name', draft.buyer.name],
          ['buyer.countryCode', draft.buyer.countryCode],
        ),
      }),
    ).toEqual(['seller.name', 'buyer.name'])
  })

  it('requires individual confirmation for extracted or alternative country readings', () => {
    const draft = createInvoiceDraft()
    draft.seller.name = { value: 'Seller GmbH', status: 'extracted' }
    draft.buyer.name = { value: 'Buyer GmbH', status: 'extracted' }
    draft.seller.countryCode = {
      value: 'IN',
      status: 'uncertain',
      source: { page: 1, sourceText: 'IN', sourceItemIds: ['seller-country'] },
    }
    draft.buyer.countryCode = {
      value: 'NL',
      status: 'uncertain',
      source: {
        page: 1,
        sourceText: 'NL / FR',
        sourceItemIds: ['buyer-country'],
      },
      alternatives: [
        {
          value: 'FR',
          source: {
            page: 1,
            sourceText: 'FR',
            sourceItemIds: ['buyer-country-alt'],
          },
        },
      ],
    }

    expect(
      eligibleBulkConfirmationPaths({
        draft,
        candidates: candidates(
          ['seller.name', draft.seller.name],
          ['seller.countryCode', draft.seller.countryCode],
          ['buyer.name', draft.buyer.name],
          ['buyer.countryCode', draft.buyer.countryCode],
        ),
      }),
    ).toEqual(['seller.name', 'buyer.name'])
  })

  it('skips hidden and reconciliation-required lines and VAT groups', () => {
    const draft = createInvoiceDraft()
    const line = {
      occurrence: { page: 2, sourceItemIds: ['copy-line'] },
      description: { value: 'Copy', status: 'extracted' as const },
      quantity: { value: 1, status: 'extracted' as const },
      unitCode: { value: 'C62', status: 'extracted' as const },
      unitPriceMinor: { value: 100, status: 'extracted' as const },
      netAmountMinor: { value: 100, status: 'extracted' as const },
      vatRateBasisPoints: { value: 1900, status: 'extracted' as const },
    }
    draft.lines = [
      line,
      {
        ...line,
        occurrence: { page: 3, sourceItemIds: ['reconciled-line'] },
        reconciliationRequired: true,
      },
    ]
    draft.duplicatePageProposals = [
      {
        originalPage: 1,
        copyPage: 2,
        fingerprint: 'copy',
        decision: 'collapsed',
      },
    ]
    draft.vatBreakdown = [
      {
        reconciliationRequired: true,
        rateBasisPoints: { value: 1900, status: 'extracted' },
        taxableAmountMinor: { value: 100, status: 'extracted' },
        taxAmountMinor: { value: 19, status: 'extracted' },
      },
    ]

    expect(
      eligibleBulkConfirmationPaths({
        draft,
        candidates: candidates(
          ['lines.0.description', draft.lines[0]?.description],
          ['lines.1.description', draft.lines[1]?.description],
          [
            'vatBreakdown.0.rateBasisPoints',
            draft.vatBreakdown[0]?.rateBasisPoints,
          ],
          [
            'vatBreakdown.0.taxableAmountMinor',
            draft.vatBreakdown[0]?.taxableAmountMinor,
          ],
        ),
      }),
    ).toEqual([])
  })

  it('skips VAT values requiring a retained-copy review', () => {
    const draft = createInvoiceDraft()
    const source = {
      page: 1,
      sourceText: 'VAT 19%',
      sourceItemIds: ['vat-1'],
      fragments: [{ page: 2, sourceText: 'VAT 19%', sourceItemIds: ['vat-2'] }],
    }
    draft.duplicatePageProposals = [
      {
        originalPage: 1,
        copyPage: 2,
        fingerprint: 'copy',
        decision: 'kept',
      },
    ]
    draft.vatBreakdown = [
      {
        rateBasisPoints: {
          value: 1900,
          extractedValue: 1900,
          source,
          status: 'extracted',
        },
        taxableAmountMinor: { value: 100, status: 'extracted' },
        taxAmountMinor: { value: 19, status: 'extracted' },
      },
    ]

    expect(
      eligibleBulkConfirmationPaths({
        draft,
        candidates: candidates([
          'vatBreakdown.0.rateBasisPoints',
          draft.vatBreakdown[0]?.rateBasisPoints,
        ]),
      }),
    ).toEqual([])
  })

  it('requires a valid payment anchor but leaves payment review binding separate', () => {
    const draft = createInvoiceDraft()
    draft.issueDate = { value: '2026-02-01', status: 'user-confirmed' }
    draft.payment.terms = { value: '30 Tage netto', status: 'user-confirmed' }
    draft.payment.conditions = {
      net: {
        value: {
          kind: 'relative',
          days: 30,
          anchor: { kind: 'invoice-date' },
        },
        status: 'uncertain',
      },
    }
    draft.payment.iban = {
      value: 'DE89370400440532013000',
      status: 'extracted',
    }

    expect(
      eligibleBulkConfirmationPaths({
        draft,
        candidates: candidates(
          ['payment.conditions.net', draft.payment.conditions.net],
          ['payment.iban', draft.payment.iban],
        ),
      }),
    ).toEqual(['payment.iban'])
    expect(draft.payment.reviewBinding).toBeUndefined()

    draft.payment.conditions = {
      net: {
        value: {
          kind: 'relative',
          days: 30,
          anchor: { kind: 'invoice-date', date: '2026-02-01' },
        },
        status: 'uncertain',
      },
    }
    expect(
      eligibleBulkConfirmationPaths({
        draft,
        candidates: candidates([
          'payment.conditions.net',
          draft.payment.conditions.net,
        ]),
      }),
    ).toEqual(['payment.conditions.net'])
    expect(draft.payment.reviewBinding).toBeUndefined()
  })
})
