import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  createInvoiceDraft,
  netDueDateSuggestion,
  refreshPaymentConditions,
} from '@app/invoice-core'
import { InvoiceEditor } from './invoice-editor'
import type { InvoiceDraft } from '@app/invoice-core'

const chooseInvoiceDateName = 'Rechnungsdatum als Fristbeginn wählen'
const confirmNetName = 'Nettofälligkeit und Beginn bestätigen'
const acceptSuggestionName = 'Vorschlag übernehmen und prüfen'

function draftWithUnreviewedTerms({
  issueDate,
  terms,
}: {
  issueDate: string
  terms: string
}): InvoiceDraft {
  const draft = createInvoiceDraft()
  draft.issueDate = { value: issueDate, status: 'extracted' }
  draft.payment.terms = { value: terms, status: 'extracted' }
  return draft
}

function StatefulEditor({
  initial,
  onDraftChange,
}: {
  initial: InvoiceDraft
  onDraftChange?: (draft: InvoiceDraft) => void
}) {
  const [draft, setDraft] = useState(() => refreshPaymentConditions(initial))
  return (
    <InvoiceEditor
      draft={draft}
      onChange={(next) => {
        onDraftChange?.(next)
        setDraft(next)
      }}
    />
  )
}

describe('relative net due-date calculation', () => {
  it.each([
    {
      issueDate: '2026-10-20',
      terms: '30 Tage netto',
      expectedDueDate: '2026-11-19',
    },
    {
      issueDate: '2026-10-10',
      terms: 'zahlbar innerhalb 14 Tagen',
      expectedDueDate: '2026-10-24',
    },
  ])(
    'lets the user explicitly choose invoice date, complete each review, and accept $expectedDueDate',
    ({ issueDate, terms, expectedDueDate }) => {
      const changes: Array<InvoiceDraft> = []
      const { container } = render(
        <StatefulEditor
          initial={draftWithUnreviewedTerms({ issueDate, terms })}
          onDraftChange={(draft) => changes.push(draft)}
        />,
      )

      expect(screen.queryByText(/Vorschlag Nettofälligkeit/)).toBeNull()
      expect(screen.getByText(/Fristbeginn nicht erkannt/)).toBeInTheDocument()
      fireEvent.click(
        screen.getByRole('button', { name: chooseInvoiceDateName }),
      )

      expect(screen.getByLabelText('Beginn der Nettofälligkeit')).toHaveValue(
        'invoice-date',
      )
      expect(
        screen.getByText(
          /Rechnungsdatum unter „Allgemein“ prüfen und bestätigen/,
        ),
      ).toBeInTheDocument()
      expect(screen.queryByText(/Vorschlag Nettofälligkeit/)).toBeNull()

      const confirmIssueDate = screen.getByRole('button', {
        name: 'Bestätigen: Rechnungsdatum',
      })
      fireEvent.click(confirmIssueDate)
      expect(screen.getByLabelText('Nettofälligkeit Beginn am')).toHaveValue(
        issueDate,
      )
      expect(
        screen.getByText(/Zahlungsbedingungen oben prüfen und bestätigen/),
      ).toBeInTheDocument()
      expect(screen.queryByText(/Vorschlag Nettofälligkeit/)).toBeNull()

      fireEvent.click(
        screen.getByRole('button', {
          name: 'Bestätigen: Zahlungsbedingungen',
        }),
      )
      expect(
        screen.getByText(/Nettofälligkeit und Fristbeginn bestätigen/),
      ).toBeInTheDocument()
      expect(screen.queryByText(/Vorschlag Nettofälligkeit/)).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: confirmNetName }))
      const reviewed = changes.at(-1)
      if (!reviewed) throw new Error('Expected the reviewed net clause')
      expect(netDueDateSuggestion(reviewed)).toMatchObject({
        date: expectedDueDate,
      })
      expect(
        screen.getByText(
          new RegExp(`Vorschlag Nettofälligkeit: ${expectedDueDate}`),
        ),
      ).toBeInTheDocument()
      expect(screen.getByLabelText('Fällig am')).toHaveValue('')

      fireEvent.click(
        screen.getByRole('button', { name: acceptSuggestionName }),
      )
      expect(screen.getByLabelText('Fällig am')).toHaveValue(expectedDueDate)
      expect(
        screen.getByRole('button', { name: 'Bestätigen: Fällig am' }),
      ).toBeInTheDocument()
      expect(
        container.querySelector(
          '#invoice-payment-conditions-net-choose-invoice-date',
        ),
      ).toBeNull()
    },
  )

  it('does not replace an existing manual due date with the calculation', () => {
    const draft = createInvoiceDraft()
    draft.issueDate = { value: '2026-10-20', status: 'user-confirmed' }
    draft.payment.terms = { value: '30 Tage netto', status: 'user-confirmed' }
    draft.dueDate = {
      value: '2026-11-30',
      status: 'user-edited',
      extractionMethod: 'user',
    }
    render(<StatefulEditor initial={draft} />)

    fireEvent.click(screen.getByRole('button', { name: chooseInvoiceDateName }))
    fireEvent.click(screen.getByRole('button', { name: confirmNetName }))

    expect(
      screen.getByText(/Vorschlag Nettofälligkeit: 2026-11-19/),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Fällig am')).toHaveValue('2026-11-30')
    expect(
      screen.getByText(
        /Abweichende Fälligkeit: Bitte manuell prüfen oder leeren/,
      ),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: acceptSuggestionName }),
    ).toBeNull()
  })

  it('does not offer the invoice-date shortcut for an explicitly anchored receipt term', () => {
    const draft = createInvoiceDraft()
    draft.issueDate = { value: '2026-10-20', status: 'user-confirmed' }
    draft.payment.terms = {
      value: 'zahlbar innerhalb 30 Tagen nach Rechnungseingang',
      status: 'user-confirmed',
    }
    render(<StatefulEditor initial={draft} />)

    expect(screen.getByLabelText('Beginn der Nettofälligkeit')).toHaveValue(
      'receipt-date',
    )
    expect(
      screen.queryByRole('button', { name: chooseInvoiceDateName }),
    ).toBeNull()
    expect(screen.queryByText(/Vorschlag Nettofälligkeit/)).toBeNull()
  })
})
