import { describe, expect, it } from 'vitest'
import { createInvoiceDraft, refreshPaymentConditions } from '@app/invoice-core'
import { invoiceEditorTransitions } from './invoice-editor-transitions'
import type { InvoiceDraft } from '@app/invoice-core'

describe('invoice editor transitions', () => {
  it('applies queued edits to the latest draft and ignores missing fields', () => {
    const initial = createInvoiceDraft()
    initial.payment.terms = {
      value: 'Skontobetrag: 2,38 EUR',
      status: 'user-confirmed',
    }
    const draft = refreshPaymentConditions(initial)
    const updates: Array<(current: InvoiceDraft) => InvoiceDraft> = []
    const transitions = invoiceEditorTransitions({
      draft,
      applyUpdate: (update) => updates.push(update),
    })
    transitions.update('payment.conditions.discountAmountMinor', '3,00', true)
    const current = structuredClone(draft)
    delete current.payment.conditions
    expect(updates[0]?.(current)).toBe(current)
  })

  it('copies a reviewed invoice date only into an empty current field', () => {
    const draft = createInvoiceDraft()
    draft.issueDate = { value: '2025-01-02', status: 'user-confirmed' }
    const updates: Array<(current: InvoiceDraft) => InvoiceDraft> = []
    const transitions = invoiceEditorTransitions({
      draft,
      applyUpdate: (update) => updates.push(update),
    })
    transitions.copyInvoiceDate('dueDate')
    const current = structuredClone(draft)
    current.dueDate = { value: '2025-02-01', status: 'user-edited' }
    expect(updates[0]?.(current)).toBe(current)
    expect(updates[0]?.(draft).dueDate.value).toBe('2025-01-02')
  })
})
