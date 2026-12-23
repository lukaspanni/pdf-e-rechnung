import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import { InvoiceEditor } from './invoice-editor'
import { InvoiceReview } from './invoice-editor-review'

describe('desktop export checklist targets', () => {
  it('focuses the controls for identity, missing groups, payment and page copies', () => {
    const draft = createInvoiceDraft()
    draft.lines = []
    draft.vatBreakdown = []
    draft.duplicatePageProposals = [
      {
        originalPage: 1,
        copyPage: 2,
        fingerprint: 'synthetic',
        decision: 'pending',
      },
    ]
    render(<InvoiceEditor draft={draft} onChange={() => {}} />)
    const checklist = within(
      screen.getByRole('region', { name: 'Prüfcheckliste' }),
    )
    for (const [label, id] of [
      [/Identität der Quelldatei fehlt/, 'invoice-review-global'],
      [/Mindestens eine Position hinzufügen/, 'invoice-line-add'],
      [/Umsatzsteuergruppe hinzufügen/, 'invoice-vat-add'],
      [/Unbedingten Zahlbetrag selbst/, 'invoice-payment-printedPayable'],
      [/Seiten 1 und 2 vergleichen/, 'invoice-copy-1-2-collapse'],
    ] as const) {
      fireEvent.click(checklist.getByRole('button', { name: label }))
      expect(document.getElementById(id)).toHaveFocus()
    }
  })

  it('uses a readable unit label and displays completed warnings and errors as done', () => {
    const draft = createInvoiceDraft()
    const items = [
      {
        path: 'lines.0.unitCode',
        message: 'Einheit prüfen',
        severity: 'warning' as const,
        priority: 1,
      },
      {
        path: 'payment.printedPayable',
        message: 'Zahlbetrag eingeben',
        severity: 'error' as const,
        priority: 1,
      },
    ]
    const completed = new Map(
      items.map((issue) => [issue.path, { ...issue, fingerprint: '' }]),
    )
    const { rerender } = render(
      <InvoiceReview
        draft={draft}
        reviewQueue={items}
        reviewItems={items}
        completedReviews={new Map()}
        selectedPath={null}
        canGenerate={false}
        generating={false}
      />,
    )
    expect(screen.getByText('Position 1 · Einheit')).toBeInTheDocument()
    expect(screen.queryByText(/unitCode/)).not.toBeInTheDocument()
    expect(screen.getByText('Prüfen')).toBeInTheDocument()
    rerender(
      <InvoiceReview
        draft={draft}
        reviewQueue={[]}
        reviewItems={items}
        completedReviews={completed}
        selectedPath={null}
        canGenerate={false}
        generating={false}
      />,
    )
    expect(screen.getAllByText('Erledigt')).toHaveLength(2)
    expect(screen.queryByText('Prüfen')).not.toBeInTheDocument()
  })
})
