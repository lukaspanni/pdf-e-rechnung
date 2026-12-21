import { describe, expect, it } from 'vitest'
import {
  confirmDraftField,
  createInvoiceDraft,
  editDraftField,
  netDueDateSuggestion,
  refreshPaymentConditions,
  selectedPaymentAnchor,
  validateInvoiceDraft,
} from '@app/invoice-core'
import { reconcileExtraction } from './reconcile-extraction'
import type { InvoiceDraft } from '@app/invoice-core'

const terms = 'innerhalb 10 Tagen 2 % Skonto, ansonsten 30 Tage netto'

function extraction(text = terms): InvoiceDraft {
  const draft = createInvoiceDraft()
  draft.documentIdentity = 'synthetic-payment'
  draft.issueDate = { value: '2026-01-01', status: 'extracted' }
  draft.payment.terms = { value: text, status: 'extracted' }
  return refreshPaymentConditions(draft)
}

function reviewedDraft(): InvoiceDraft {
  const draft = extraction()
  draft.issueDate = confirmDraftField(draft.issueDate)
  draft.payment.terms = confirmDraftField(draft.payment.terms)
  const net = draft.payment.conditions?.net
  if (!net || net.value?.kind !== 'relative')
    throw new Error('Expected net term')
  draft.payment.conditions!.net = confirmDraftField({
    ...net,
    value: {
      ...net.value,
      anchor: selectedPaymentAnchor('invoice-date', draft.issueDate),
    },
  })
  const suggestion = netDueDateSuggestion(draft)
  if (!suggestion) throw new Error('Expected due-date suggestion')
  draft.payment.derivedDueDate = suggestion
  draft.dueDate = {
    value: suggestion.date,
    status: 'user-confirmed',
    extractionMethod: 'deterministic',
  }
  return draft
}

describe('payment reconciliation', () => {
  it('keeps reviews and derived date for unchanged evidence, but invalidates the date on conflicting terms', () => {
    const current = reviewedDraft()
    const unchanged = reconcileExtraction(extraction(), current)
    expect(unchanged.payment.conditions?.net?.status).toBe('user-confirmed')
    expect(unchanged.dueDate.value).toBe('2026-01-31')

    const changed = reconcileExtraction(
      extraction('innerhalb 10 Tagen 2 % Skonto, ansonsten 45 Tage netto'),
      current,
    )
    expect(changed.payment.terms).toMatchObject({
      value: terms,
      competingEvidence: {
        value: 'innerhalb 10 Tagen 2 % Skonto, ansonsten 45 Tage netto',
      },
    })
    expect(changed.payment.conditions?.net?.value).toMatchObject({
      days: 30,
      anchor: { kind: 'invoice-date', date: '2026-01-01' },
    })
    expect(netDueDateSuggestion(changed)).toBeUndefined()
    expect(changed.payment.derivedDueDate).toBeUndefined()
    expect(changed.dueDate.value).toBeUndefined()
  })

  it('preserves a manual due date and unconfirmed clause edits while extraction is in flight', () => {
    const current = reviewedDraft()
    current.dueDate = editDraftField(current.dueDate, '2026-04-15')
    delete current.payment.derivedDueDate
    const net = current.payment.conditions?.net
    if (!net || net.value?.kind !== 'relative')
      throw new Error('Expected net term')
    current.payment.conditions!.net = {
      ...editDraftField(net, { ...net.value, days: 31 }),
      status: 'uncertain',
    }

    const result = reconcileExtraction(extraction(), current)
    expect(result.dueDate.value).toBe('2026-04-15')
    expect(result.payment.conditions?.net).toMatchObject({
      value: { days: 31 },
      status: 'uncertain',
    })
    expect(netDueDateSuggestion(result)).toBeUndefined()
  })

  it('keeps a manual due date on conflicting terms and exposes the conflict after text review', () => {
    const current = reviewedDraft()
    current.dueDate = editDraftField(current.dueDate, '2026-04-15')
    delete current.payment.derivedDueDate
    const result = reconcileExtraction(
      extraction('innerhalb 10 Tagen 2 % Skonto, ansonsten 45 Tage netto'),
      current,
    )
    expect(result.dueDate.value).toBe('2026-04-15')
    expect(netDueDateSuggestion(result)).toBeUndefined()
    result.payment.terms = confirmDraftField(result.payment.terms)
    expect(validateInvoiceDraft(result)).toContainEqual(
      expect.objectContaining({
        path: 'dueDate',
        message: 'Fälligkeit widerspricht der bestätigten Nettofrist',
        severity: 'error',
      }),
    )
  })
})
