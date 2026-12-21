import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createInvoiceDraft, refreshPaymentConditions } from '@app/invoice-core'
import { InvoiceEditor } from './invoice-editor'
import { draftFieldLocation } from './invoice-editor-path'
import { editPaymentClause } from './invoice-editor-payment-edit'
import type {
  DraftField,
  InvoiceDraft,
  PaymentConditions,
} from '@app/invoice-core'

describe('invoice editor field paths', () => {
  it('finds optional leaves but rejects missing parents and unsafe paths', () => {
    const draft = createInvoiceDraft()
    expect(draftFieldLocation(draft, 'seller.vatId')?.key).toBe('vatId')
    expect(draftFieldLocation(draft, 'lines.0.description')).toBeUndefined()
    expect(draftFieldLocation(draft, 'payment.conditions.net')).toBeUndefined()
    expect(draftFieldLocation(draft, 'seller.__proto__.value')).toBeUndefined()
    expect(draftFieldLocation(draft, 'seller..name')).toBeUndefined()
  })

  it('ignores a queued field edit when the payment conditions disappeared', () => {
    const initial = createInvoiceDraft()
    initial.payment.terms = {
      value: 'Skontobetrag: 2,38 EUR',
      status: 'user-confirmed',
    }
    const draft = refreshPaymentConditions(initial)
    const updates: Array<(current: InvoiceDraft) => InvoiceDraft> = []
    render(
      <InvoiceEditor
        draft={draft}
        onChange={() => {}}
        onUpdate={(update) => updates.push(update)}
      />,
    )
    fireEvent.change(screen.getByLabelText('Skontobetrag'), {
      target: { value: '3.00' },
    })
    expect(updates).toHaveLength(1)
    const current = structuredClone(draft)
    delete current.payment.conditions
    expect(updates[0]?.(current)).toBe(current)
  })

  it('ignores a queued confirmation when its field disappeared', () => {
    const initial = createInvoiceDraft()
    initial.payment.terms = {
      value: 'Skontobetrag: 2,38 EUR',
      status: 'user-confirmed',
    }
    const draft = refreshPaymentConditions(initial)
    const updates: Array<(current: InvoiceDraft) => InvoiceDraft> = []
    const { container } = render(
      <InvoiceEditor
        draft={draft}
        onChange={() => {}}
        onUpdate={(update) => updates.push(update)}
      />,
    )
    const confirm = container.querySelector<HTMLButtonElement>(
      '#invoice-payment-conditions-discountAmountMinor-confirm',
    )
    if (!confirm) throw new Error('Expected amount confirmation')
    fireEvent.click(confirm)
    expect(updates).toHaveLength(1)
    const current = structuredClone(draft)
    delete current.payment.conditions
    expect(updates[0]?.(current)).toBe(current)
  })

  it('applies a selected alternative to the latest draft', () => {
    const draft = createInvoiceDraft()
    draft.netTotalMinor = {
      value: 100,
      status: 'uncertain',
      alternatives: [{ value: 200 }],
    }
    const updates: Array<(current: InvoiceDraft) => InvoiceDraft> = []
    render(
      <InvoiceEditor
        draft={draft}
        onChange={() => {}}
        onUpdate={(update) => updates.push(update)}
      />,
    )
    fireEvent.change(
      screen.getByLabelText('Nettosumme – weitere erkannte Beträge'),
      { target: { value: '0' } },
    )
    expect(updates).toHaveLength(1)
    const current = structuredClone(draft)
    current.number = { value: 'newer', status: 'user-edited' }
    const result = updates[0]?.(current)
    expect(result?.number.value).toBe('newer')
    expect(result?.netTotalMinor.value).toBe(200)
    expect(result?.netTotalMinor.extractedValue).toBe(200)
  })
})

describe('payment clause edits', () => {
  it('preserves evidence and marks both relative and absolute edits for review', () => {
    const discount: DraftField<NonNullable<PaymentConditions['discount']>> = {
      value: {
        kind: 'relative',
        days: 10,
        percentBasisPoints: 200,
        anchor: { kind: 'unknown' },
      },
      extractedValue: {
        kind: 'relative',
        days: 10,
        percentBasisPoints: 200,
        anchor: { kind: 'unknown' },
      },
      status: 'user-confirmed',
      extractionMethod: 'deterministic',
    }
    const days = editPaymentClause(discount, 'days', '12')
    expect(days.value).toEqual({ ...discount.value, days: 12 })
    expect(days.status).toBe('uncertain')
    expect(days.originalExtractedValue).toEqual(discount.extractedValue)
    expect(days.originalExtractionMethod).toBe('deterministic')
    expect(editPaymentClause(days, 'percent', '2,5').value).toEqual({
      ...days.value,
      percentBasisPoints: 250,
    })
    expect(editPaymentClause(days, 'date', '2026-01-01')).toBe(days)

    const net: DraftField<NonNullable<PaymentConditions['net']>> = {
      value: { kind: 'absolute', date: '2026-01-31' },
      status: 'user-confirmed',
    }
    expect(editPaymentClause(net, 'date', '2026-02-01')).toMatchObject({
      value: { kind: 'absolute', date: '2026-02-01' },
      status: 'uncertain',
    })
    expect(editPaymentClause(net, 'percent', '2')).toBe(net)
  })
})
