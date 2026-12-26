import { describe, expect, it } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import { eligibleBulkConfirmationPaths } from './invoice-editor-bulk-confirm'
import type { DraftField } from '@app/invoice-core'

const candidates = (
  ...fields: Array<[string, DraftField<unknown> | undefined]>
) => fields.flatMap(([path, field]) => (field ? [{ path, field }] : []))

describe('bulk confirmation eligibility', () => {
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
    draft.lines = [line]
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
