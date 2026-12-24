import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createInvoiceDraft, refreshPaymentConditions } from '@app/invoice-core'
import { InvoiceEditor } from './invoice-editor'
import type { InvoiceDraft } from '@app/invoice-core'

function renderEditor(initial: InvoiceDraft) {
  function Editor() {
    const [draft, setDraft] = useState(() => refreshPaymentConditions(initial))
    return <InvoiceEditor draft={draft} onChange={setDraft} />
  }
  return render(<Editor />)
}

function draftWithTerms(): InvoiceDraft {
  const draft = createInvoiceDraft()
  draft.issueDate = { value: '2026-01-01', status: 'user-confirmed' }
  draft.payment.terms = {
    value: 'innerhalb 10 Tagen 2 % Skonto, ansonsten 30 Tage netto',
    status: 'user-confirmed',
  }
  return draft
}

describe('invoice-date payment anchor', () => {
  it('uses the confirmed invoice date after selection, then requires clause review', () => {
    renderEditor(draftWithTerms())
    expect(screen.getByLabelText('Beginn der Nettofälligkeit')).toHaveValue(
      'unknown',
    )
    fireEvent.change(screen.getByLabelText('Beginn der Nettofälligkeit'), {
      target: { value: 'invoice-date' },
    })
    expect(screen.getByLabelText('Nettofälligkeit Beginn am')).toHaveValue(
      '2026-01-01',
    )
    expect(
      screen.queryByText(/Vorschlag Nettofälligkeit/),
    ).not.toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Nettofälligkeit und Beginn bestätigen',
      }),
    )
    expect(
      screen.getByText(/Vorschlag Nettofälligkeit: 2026-01-31/),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Fällig am')).toHaveValue('')
    expect(screen.getByLabelText('Beginn der Skontofrist')).toHaveValue(
      'unknown',
    )
  })

  it('does not treat editing the period as confirmation of an unreviewed anchor', () => {
    renderEditor(draftWithTerms())
    fireEvent.change(screen.getByLabelText('Beginn der Nettofälligkeit'), {
      target: { value: 'invoice-date' },
    })
    fireEvent.change(screen.getByLabelText('Nettofälligkeit Kalendertage'), {
      target: { value: '31' },
    })
    fireEvent.change(screen.getByLabelText('Nettofälligkeit Kalendertage'), {
      target: { value: '30' },
    })
    expect(
      screen.queryByText(/Vorschlag Nettofälligkeit/),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Nettofälligkeit und Beginn bestätigen',
      }),
    ).toBeEnabled()
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Nettofälligkeit und Beginn bestätigen',
      }),
    )
    expect(
      screen.getByText(/Vorschlag Nettofälligkeit: 2026-01-31/),
    ).toBeInTheDocument()
  })

  it('exposes and resolves a conflicting invoice-date anchor without changing the invoice date', () => {
    renderEditor(draftWithTerms())
    fireEvent.change(screen.getByLabelText('Beginn der Nettofälligkeit'), {
      target: { value: 'invoice-date' },
    })
    fireEvent.change(screen.getByLabelText('Nettofälligkeit Beginn am'), {
      target: { value: '2026-01-02' },
    })
    expect(
      screen.getByRole('button', {
        name: 'Nettofälligkeit und Beginn bestätigen',
      }),
    ).toBeDisabled()
    expect(
      screen.getAllByText(
        'Beginn stimmt nicht mit dem bestätigten Rechnungsdatum überein.',
      ).length,
    ).toBeGreaterThan(0)
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Bestätigtes Rechnungsdatum übernehmen',
      }),
    )
    expect(screen.getByLabelText('Rechnungsdatum')).toHaveValue('2026-01-01')
    expect(screen.getByLabelText('Nettofälligkeit Beginn am')).toHaveValue(
      '2026-01-01',
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Nettofälligkeit und Beginn bestätigen',
      }),
    )
    expect(
      screen.getByText(/Vorschlag Nettofälligkeit: 2026-01-31/),
    ).toBeInTheDocument()
  })

  it('cannot confirm a known anchor until its date is valid; unknown stays selectable', () => {
    const initial = draftWithTerms()
    initial.issueDate.status = 'extracted'
    const { container } = renderEditor(initial)
    fireEvent.change(screen.getByLabelText('Beginn der Nettofälligkeit'), {
      target: { value: 'invoice-date' },
    })
    expect(screen.getByLabelText('Nettofälligkeit Beginn am')).toHaveValue('')
    expect(
      screen.getByRole('button', {
        name: 'Nettofälligkeit und Beginn bestätigen',
      }),
    ).toBeDisabled()
    expect(
      screen.getAllByText(
        'Rechnungsdatum zuerst gültig eingeben und bestätigen.',
      ).length,
    ).toBeGreaterThan(0)
    const confirmIssueDate = container.querySelector<HTMLButtonElement>(
      '#invoice-issueDate-confirm',
    )
    if (!confirmIssueDate) throw new Error('Expected issue-date confirmation')
    fireEvent.click(confirmIssueDate)
    expect(screen.getByLabelText('Nettofälligkeit Beginn am')).toHaveValue(
      '2026-01-01',
    )
    expect(
      screen.getByRole('button', {
        name: 'Nettofälligkeit und Beginn bestätigen',
      }),
    ).toBeEnabled()
    fireEvent.change(screen.getByLabelText('Beginn der Nettofälligkeit'), {
      target: { value: 'receipt-date' },
    })
    expect(
      screen.getByRole('button', {
        name: 'Nettofälligkeit und Beginn bestätigen',
      }),
    ).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Beginn der Nettofälligkeit'), {
      target: { value: 'unknown' },
    })
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Nettofälligkeit und Beginn bestätigen',
      }),
    )
    expect(
      screen.queryByText(/Vorschlag Nettofälligkeit/),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', {
        name: 'Nettofälligkeit und Beginn bestätigen',
      }),
    ).not.toBeInTheDocument()
  })

  it('invalidates linked reviews and derived dates on invoice-date or terms changes but preserves manual due dates', () => {
    renderEditor(draftWithTerms())
    fireEvent.change(screen.getByLabelText('Beginn der Nettofälligkeit'), {
      target: { value: 'invoice-date' },
    })
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Nettofälligkeit und Beginn bestätigen',
      }),
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Vorschlag übernehmen und prüfen' }),
    )
    expect(screen.getByLabelText('Fällig am')).toHaveValue('2026-01-31')
    fireEvent.change(screen.getByLabelText('Rechnungsdatum'), {
      target: { value: '2026-02-01' },
    })
    expect(screen.getByLabelText('Fällig am')).toHaveValue('')
    expect(screen.getByLabelText('Nettofälligkeit Beginn am')).toHaveValue(
      '2026-02-01',
    )
    expect(
      screen.queryByText(/Vorschlag Nettofälligkeit/),
    ).not.toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Nettofälligkeit und Beginn bestätigen',
      }),
    )
    expect(
      screen.getByText(/Vorschlag Nettofälligkeit: 2026-03-03/),
    ).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Fällig am'), {
      target: { value: '2026-04-15' },
    })
    expect(
      screen.getAllByText('Fälligkeit widerspricht der bestätigten Nettofrist')
        .length,
    ).toBeGreaterThan(0)
    fireEvent.change(screen.getByLabelText('Zahlungsbedingungen'), {
      target: {
        value: 'innerhalb 10 Tagen 2 % Skonto, ansonsten 30 Tage netto.',
      },
    })
    expect(screen.getByLabelText('Fällig am')).toHaveValue('2026-04-15')
    expect(
      screen.getByRole('button', {
        name: 'Nettofälligkeit und Beginn bestätigen',
      }),
    ).toBeEnabled()
  })
})
