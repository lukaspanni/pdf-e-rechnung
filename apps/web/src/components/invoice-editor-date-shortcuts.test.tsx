import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  confirmDraftField,
  createInvoiceDraft,
  editDraftField,
  refreshPaymentConditions,
  validateInvoiceDraft,
} from '@app/invoice-core'
import { InvoiceEditor } from './invoice-editor'
import type { InvoiceDraft } from '@app/invoice-core'

const deliveryCopyName = 'Rechnungsdatum als Leistungsdatum übernehmen'
const dueCopyName = 'Rechnungsdatum als Fälligkeit übernehmen'

function draftWithReviewedInvoiceDate(): InvoiceDraft {
  const draft = createInvoiceDraft()
  draft.issueDate = { value: '2026-10-10', status: 'user-confirmed' }
  return draft
}

function StatefulEditor({
  initial,
  onDraftChange = vi.fn(),
}: {
  initial: InvoiceDraft
  onDraftChange?: (draft: InvoiceDraft) => void
}) {
  const [draft, setDraft] = useState(initial)
  return (
    <InvoiceEditor
      draft={draft}
      onChange={(next) => {
        onDraftChange(next)
        setDraft(next)
      }}
    />
  )
}

describe('invoice-date copy shortcuts', () => {
  it('copies a reviewed invoice date into both empty date fields as a user edit', () => {
    const onDraftChange = vi.fn<(draft: InvoiceDraft) => void>()
    const draft = draftWithReviewedInvoiceDate()
    render(<StatefulEditor initial={draft} onDraftChange={onDraftChange} />)

    fireEvent.click(screen.getByRole('button', { name: deliveryCopyName }))
    expect(screen.getByLabelText('Liefer-/Leistungsdatum')).toHaveValue(
      '2026-10-10',
    )
    expect(onDraftChange.mock.lastCall?.[0].deliveryDate).toMatchObject({
      value: '2026-10-10',
      status: 'user-edited',
      extractionMethod: 'user',
    })

    fireEvent.click(screen.getByRole('button', { name: dueCopyName }))
    expect(screen.getByLabelText('Fällig am')).toHaveValue('2026-10-10')
    expect(onDraftChange.mock.lastCall?.[0].dueDate).toMatchObject({
      value: '2026-10-10',
      status: 'user-edited',
      extractionMethod: 'user',
    })
  })

  it('offers no copy action for an unreviewed, invalid, or conflicting invoice date', () => {
    const unreviewed = draftWithReviewedInvoiceDate()
    unreviewed.issueDate.status = 'extracted'
    const unreviewedView = render(
      <InvoiceEditor draft={unreviewed} onChange={vi.fn()} />,
    )
    expect(screen.queryByRole('button', { name: deliveryCopyName })).toBeNull()
    expect(screen.queryByRole('button', { name: dueCopyName })).toBeNull()
    unreviewedView.unmount()

    const invalid = draftWithReviewedInvoiceDate()
    invalid.issueDate.value = '2026-02-30'
    const invalidView = render(
      <InvoiceEditor draft={invalid} onChange={vi.fn()} />,
    )
    expect(screen.queryByRole('button', { name: deliveryCopyName })).toBeNull()
    expect(screen.queryByRole('button', { name: dueCopyName })).toBeNull()
    invalidView.unmount()

    const conflicting = draftWithReviewedInvoiceDate()
    conflicting.issueDate.competingEvidence = { value: '2026-10-11' }
    render(<InvoiceEditor draft={conflicting} onChange={vi.fn()} />)
    expect(screen.queryByRole('button', { name: deliveryCopyName })).toBeNull()
    expect(screen.queryByRole('button', { name: dueCopyName })).toBeNull()
  })

  it.each([
    ['deliveryDate', deliveryCopyName, 'Liefer-/Leistungsdatum'],
    ['dueDate', dueCopyName, 'Fällig am'],
  ] as const)(
    'shows the %s copy action and fills the field when its value is empty',
    (target, buttonName, label) => {
      const draft = draftWithReviewedInvoiceDate()
      draft[target] = editDraftField(draft[target], '')
      render(<StatefulEditor initial={draft} />)

      fireEvent.click(screen.getByRole('button', { name: buttonName }))

      expect(screen.getByLabelText(label)).toHaveValue('2026-10-10')
    },
  )

  it('offers no copy action when either target already has a value', () => {
    const draft = draftWithReviewedInvoiceDate()
    draft.deliveryDate = { value: '2026-10-12', status: 'user-confirmed' }
    draft.dueDate = { value: '2026-10-24', status: 'user-edited' }
    render(<StatefulEditor initial={draft} />)

    expect(screen.queryByRole('button', { name: deliveryCopyName })).toBeNull()
    expect(screen.queryByRole('button', { name: dueCopyName })).toBeNull()
    expect(screen.getByLabelText('Liefer-/Leistungsdatum')).toHaveValue(
      '2026-10-12',
    )
    expect(screen.getByLabelText('Fällig am')).toHaveValue('2026-10-24')
  })

  it.each([
    ['deliveryDate', deliveryCopyName],
    ['dueDate', dueCopyName],
  ] as const)(
    'does not overwrite a %s value entered after the copy action was queued',
    (target, buttonName) => {
      const draft = draftWithReviewedInvoiceDate()
      const updates: Array<(current: InvoiceDraft) => InvoiceDraft> = []
      render(
        <InvoiceEditor
          draft={draft}
          onChange={vi.fn()}
          onUpdate={(update) => updates.push(update)}
        />,
      )

      fireEvent.click(screen.getByRole('button', { name: buttonName }))
      expect(updates).toHaveLength(1)
      const latest = structuredClone(draft)
      latest[target] = editDraftField(
        latest[target],
        target === 'deliveryDate' ? '2026-10-12' : '2026-10-24',
      )
      expect(updates[0]?.(latest)).toBe(latest)
    },
  )

  it.each([
    ['deliveryDate', deliveryCopyName],
    ['dueDate', dueCopyName],
  ] as const)(
    'allows the queued %s copy when the latest target value is empty',
    (target, buttonName) => {
      const draft = draftWithReviewedInvoiceDate()
      const updates: Array<(current: InvoiceDraft) => InvoiceDraft> = []
      render(
        <InvoiceEditor
          draft={draft}
          onChange={vi.fn()}
          onUpdate={(update) => updates.push(update)}
        />,
      )

      fireEvent.click(screen.getByRole('button', { name: buttonName }))
      const latest = structuredClone(draft)
      latest[target] = editDraftField(latest[target], '')

      expect(updates[0]?.(latest)[target]).toMatchObject({
        value: '2026-10-10',
        status: 'user-edited',
      })
    },
  )

  it('does not copy after the invoice date loses review while an update is queued', () => {
    const draft = draftWithReviewedInvoiceDate()
    const updates: Array<(current: InvoiceDraft) => InvoiceDraft> = []
    render(
      <InvoiceEditor
        draft={draft}
        onChange={vi.fn()}
        onUpdate={(update) => updates.push(update)}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: dueCopyName }))
    const latest = structuredClone(draft)
    latest.issueDate.status = 'extracted'
    expect(updates[0]?.(latest)).toBe(latest)
  })

  it('keeps payment-term review intact and exposes a conflict after copying due date', () => {
    const draft = draftWithReviewedInvoiceDate()
    draft.payment.terms = {
      value: 'zahlbar bis 31.10.2026 netto',
      status: 'user-confirmed',
    }
    const refreshed = refreshPaymentConditions(draft)
    const net = refreshed.payment.conditions?.net
    if (!net) throw new Error('Expected the absolute net deadline')
    refreshed.payment.conditions!.net = confirmDraftField(net)
    const onDraftChange = vi.fn<(next: InvoiceDraft) => void>()
    render(<StatefulEditor initial={refreshed} onDraftChange={onDraftChange} />)

    fireEvent.click(screen.getByRole('button', { name: dueCopyName }))

    const copied = onDraftChange.mock.lastCall?.[0]
    if (!copied) throw new Error('Expected copied due date')
    expect(copied.dueDate.value).toBe('2026-10-10')
    expect(copied.payment.terms).toEqual(refreshed.payment.terms)
    expect(copied.payment.conditions?.net).toMatchObject({
      status: 'user-confirmed',
      value: { kind: 'absolute', date: '2026-10-31' },
    })
    expect(validateInvoiceDraft(copied)).toContainEqual(
      expect.objectContaining({
        path: 'dueDate',
        message: 'Fälligkeit widerspricht der bestätigten Nettofrist',
        severity: 'error',
      }),
    )
  })
})
