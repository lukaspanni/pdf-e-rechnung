import { describe, expect, it } from 'vitest'
import {
  confirmDraftField,
  confirmPaymentReview,
  createInvoiceDraft,
  editDraftField,
  invalidateDerivedDueDate,
  netDueDateSuggestion,
  paymentAnchorIssue,
  refreshPaymentConditions,
  selectedPaymentAnchor,
  synchronizePaymentInvoiceDate,
  validateInvoiceDraft,
  verifyInvoiceDraft,
} from '../src/index'
import { mockInvoice } from '../src/mock-invoice'
import { reviewedSyntheticPayload } from './reviewed-payload-fixture'
import { reviewedProfileDraft } from './reviewed-profile-fixture'

const terms = 'innerhalb 10 Tagen 2 % Skonto, ansonsten 30 Tage netto'

function draftWithTerms() {
  const draft = createInvoiceDraft()
  draft.issueDate = { value: '2026-01-01', status: 'user-confirmed' }
  draft.payment.terms = { value: terms, status: 'user-confirmed' }
  return refreshPaymentConditions(draft)
}

describe('payment anchor review', () => {
  it('binds only an explicitly selected invoice date and still requires clause confirmation', () => {
    const draft = draftWithTerms()
    expect(draft.payment.conditions?.net?.value).toMatchObject({
      anchor: { kind: 'unknown' },
    })
    const selected = selectedPaymentAnchor('invoice-date', draft.issueDate)
    expect(selected).toEqual({ kind: 'invoice-date', date: '2026-01-01' })
    const net = draft.payment.conditions!.net!
    if (net.value?.kind !== 'relative')
      throw new Error('Expected relative net term')
    draft.payment.conditions!.net = {
      ...net,
      value: { ...net.value, anchor: selected },
      status: 'uncertain',
    }
    expect(netDueDateSuggestion(draft)).toBeUndefined()
    draft.payment.conditions!.net = confirmDraftField(
      draft.payment.conditions!.net,
    )
    expect(netDueDateSuggestion(draft)?.date).toBe('2026-01-31')
    expect(draft.payment.conditions?.discount?.value).toMatchObject({
      anchor: { kind: 'unknown' },
    })
  })

  it('leaves unconfirmed or invalid invoice dates unbound and flags incomplete known anchors', () => {
    const draft = draftWithTerms()
    draft.issueDate = { value: '2026-01-01', status: 'extracted' }
    expect(selectedPaymentAnchor('invoice-date', draft.issueDate)).toEqual({
      kind: 'invoice-date',
    })
    const net = draft.payment.conditions!.net!
    if (net.value?.kind !== 'relative')
      throw new Error('Expected relative net term')
    draft.payment.conditions!.net = {
      ...net,
      value: { ...net.value, anchor: { kind: 'invoice-date' } },
      status: 'user-confirmed',
    }
    expect(netDueDateSuggestion(draft)).toBeUndefined()
    expect(validateInvoiceDraft(draft)).toContainEqual(
      expect.objectContaining({
        path: 'payment.conditions.net',
        severity: 'error',
      }),
    )
    expect(
      invalidateDerivedDueDate(draft).payment.conditions?.net?.status,
    ).toBe('uncertain')
    draft.issueDate = { value: '2026-02-30', status: 'user-confirmed' }
    expect(selectedPaymentAnchor('invoice-date', draft.issueDate)).toEqual({
      kind: 'invoice-date',
    })
    draft.issueDate = {
      value: '2026-01-01',
      status: 'user-confirmed',
      competingEvidence: { value: '2026-01-02' },
    }
    expect(selectedPaymentAnchor('invoice-date', draft.issueDate)).toEqual({
      kind: 'invoice-date',
    })
    expect(
      paymentAnchorIssue(
        { kind: 'relative', days: 30, anchor: { kind: 'receipt-date' } },
        undefined,
      ),
    ).toBeDefined()
    expect(
      paymentAnchorIssue(
        { kind: 'relative', days: 30, anchor: { kind: 'unknown' } },
        undefined,
      ),
    ).toBeUndefined()
  })

  it('keeps API legacy and unknown anchors valid but rejects missing or conflicting known dates', () => {
    const payload = (anchor: object) => ({
      ...mockInvoice,
      payment: {
        ...mockInvoice.payment,
        terms: '30 Tage netto',
        conditions: { net: { kind: 'relative', days: 30, anchor } },
      },
    })
    expect(() => reviewedSyntheticPayload(mockInvoice, 35700)).not.toThrow()
    expect(() =>
      reviewedSyntheticPayload(payload({ kind: 'unknown' }), 35700),
    ).not.toThrow()
    expect(() =>
      reviewedSyntheticPayload(payload({ kind: 'receipt-date' }), 35700),
    ).toThrow()
    expect(() =>
      reviewedSyntheticPayload(
        payload({ kind: 'invoice-date', date: '2020-01-01' }),
        35700,
      ),
    ).toThrow()
    expect(() =>
      reviewedSyntheticPayload(
        payload({ kind: 'invoice-date', date: mockInvoice.issueDate }),
        35700,
      ),
    ).not.toThrow()
  })

  it('invalidates a derived date and review when the linked invoice date changes, preserving manual dates', () => {
    const previous = draftWithTerms()
    const net = previous.payment.conditions!.net!
    if (net.value?.kind !== 'relative')
      throw new Error('Expected relative net term')
    previous.payment.conditions!.net = {
      ...net,
      value: {
        ...net.value,
        anchor: selectedPaymentAnchor('invoice-date', previous.issueDate),
      },
      status: 'user-confirmed',
    }
    const suggestion = netDueDateSuggestion(previous)!
    previous.payment.derivedDueDate = suggestion
    previous.dueDate = {
      value: suggestion.date,
      status: 'user-confirmed',
      extractionMethod: 'deterministic',
    }
    const changed = structuredClone(previous)
    changed.issueDate = editDraftField(changed.issueDate, '2026-02-01')
    const next = invalidateDerivedDueDate(
      synchronizePaymentInvoiceDate(changed, previous),
    )
    expect(next.payment.conditions?.net).toMatchObject({
      status: 'uncertain',
      value: { anchor: { kind: 'invoice-date', date: '2026-02-01' } },
    })
    expect(next.payment.conditions?.discount?.value).toMatchObject({
      anchor: { kind: 'unknown' },
    })
    expect(next.dueDate.value).toBeUndefined()
    expect(netDueDateSuggestion(next)).toBeUndefined()
    next.payment.conditions!.net = confirmDraftField(
      next.payment.conditions!.net!,
    )
    expect(netDueDateSuggestion(next)?.date).toBe('2026-03-03')
    changed.dueDate = {
      value: '2026-04-15',
      status: 'user-edited',
      extractionMethod: 'user',
    }
    delete changed.payment.derivedDueDate
    expect(
      invalidateDerivedDueDate(synchronizePaymentInvoiceDate(changed, previous))
        .dueDate.value,
    ).toBe('2026-04-15')
  })

  it('blocks verification of a previously confirmed incomplete anchor without blocking unknown', () => {
    let draft = reviewedProfileDraft()
    draft.payment.terms = { value: '30 Tage netto', status: 'user-confirmed' }
    draft = refreshPaymentConditions(draft)
    const net = draft.payment.conditions!.net!
    if (net.value?.kind !== 'relative')
      throw new Error('Expected relative net term')
    draft.payment.conditions!.net = {
      ...net,
      value: { ...net.value, anchor: { kind: 'other' } },
      status: 'user-confirmed',
    }
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Datum des Beginns/)
    draft.payment.conditions!.net = { ...net, status: 'user-confirmed' }
    draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
    draft = confirmPaymentReview(draft)
    expect(() => verifyInvoiceDraft(draft)).not.toThrow()
  })
})
