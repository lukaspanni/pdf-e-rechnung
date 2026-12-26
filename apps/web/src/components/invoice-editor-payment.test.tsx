import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  applySellerProfile,
  confirmDraftField,
  createInvoiceDraft,
  editDraftField,
  refreshPaymentConditions,
} from '@app/invoice-core'
import { InvoiceEditor } from './invoice-editor'
import type { InvoiceDraft } from '@app/invoice-core'

const profile = {
  name: 'Fiktiv GmbH',
  iban: 'DE89370400440532013000',
  bic: 'COBADEFFXXX',
}

function ProfileEditor({ initial }: { initial: InvoiceDraft }) {
  const [draft, setDraft] = useState(initial)
  return (
    <InvoiceEditor
      draft={draft}
      sellerProfile={profile}
      onChange={setDraft}
      onUpdate={(update) =>
        setDraft((current) => applySellerProfile(update(current), profile))
      }
    />
  )
}

describe('payment review', () => {
  it('stacks payment deadlines and aligns their controls with review fields', () => {
    const initial = createInvoiceDraft()
    initial.payment.terms = {
      value: 'innerhalb 10 Tagen 2 % Skonto, ansonsten 30 Tage netto',
      status: 'user-confirmed',
    }
    function Editor() {
      const [draft, setDraft] = useState(() =>
        refreshPaymentConditions(initial),
      )
      return <InvoiceEditor draft={draft} onChange={setDraft} />
    }
    render(<Editor />)

    const discountDays = screen.getByLabelText('Skontofrist Kalendertage')
    const netDays = screen.getByLabelText('Nettofälligkeit Kalendertage')
    const deadlineGroup = discountDays.closest('div.grid.gap-1')
    const deadlineLayout = deadlineGroup?.parentElement

    expect(deadlineLayout).toHaveClass('grid', 'gap-3', 'sm:col-span-2')
    expect(deadlineLayout).toContainElement(netDays)
    expect(netDays.closest('div.grid.gap-1')?.parentElement).toBe(
      deadlineLayout,
    )

    expect(screen.getByLabelText('Rechnungsnummer')).toHaveClass(
      'w-full',
      'min-w-0',
    )
    expect(screen.getByLabelText('Beginn der Skontofrist')).toHaveClass(
      'w-full',
      'min-w-0',
    )
    expect(
      screen.getByLabelText('Beginn der Skontofrist').parentElement,
    ).toHaveClass('grid', 'min-w-0')
  })

  it.each(['formatted', 'legacy', 'previously released'] as const)(
    'blocks manual approval for an unchanged %s profile BIC and a different IBAN',
    (variant) => {
      const draft = applySellerProfile(createInvoiceDraft(), profile)
      draft.payment.bic = confirmDraftField(draft.payment.bic!)
      draft.payment.bic.value = 'coba deffxxx'
      draft.payment.iban = editDraftField(
        draft.payment.iban,
        'DE00123456789012345678',
      )
      if (variant === 'legacy') delete draft.payment.bic.profileValue
      if (variant === 'previously released') {
        draft.payment.bic.profileAccountReleased = true
        draft.payment.bic.profileAccountReleaseIban = 'DE00123456789012345678'
      }
      render(<ProfileEditor initial={draft} />)
      expect(
        screen.getByText(
          /Die BIC aus den Einstellungen gehört nicht zur aktuellen IBAN/,
        ),
      ).toHaveTextContent('BIC ändern oder entfernen')
      expect(
        screen.queryByRole('button', {
          name: 'Kontodaten als zusammengehörig manuell bestätigen',
        }),
      ).not.toBeInTheDocument()
      expect(screen.getByLabelText('BIC')).toHaveValue('coba deffxxx')
    },
  )

  it('does not warn when the current IBAN matches after normalization', () => {
    const draft = applySellerProfile(createInvoiceDraft(), profile)
    draft.payment.bic = confirmDraftField(draft.payment.bic!)
    draft.payment.iban = editDraftField(
      draft.payment.iban,
      'de89 3704 0044 0532 0130 00',
    )
    render(<ProfileEditor initial={draft} />)
    expect(
      screen.queryByText(
        /Die BIC aus den Einstellungen gehört nicht zur aktuellen IBAN/,
      ),
    ).not.toBeInTheDocument()
  })

  it('reviews printed amounts separately and flags disagreement with text', () => {
    const initial = createInvoiceDraft()
    initial.payment.terms = {
      value:
        'innerhalb 10 Tagen 2 % Skonto Skontobetrag: 2,38 EUR Zahlbetrag mit Skonto: 116,62 EUR\n30 Tage netto Zahlbetrag ohne Skonto: 119,00 EUR',
      status: 'user-confirmed',
    }
    function Editor() {
      const [draft, setDraft] = useState(() =>
        refreshPaymentConditions(initial),
      )
      return <InvoiceEditor draft={draft} onChange={setDraft} />
    }
    render(<Editor />)
    expect(screen.getByLabelText('Skontobetrag')).toHaveValue('2,38')
    expect(screen.getByLabelText('Zahlbetrag mit Skonto')).toHaveValue('116,62')
    expect(screen.getByLabelText('Zahlbetrag ohne Skonto')).toHaveValue(
      '119,00',
    )
    fireEvent.change(screen.getByLabelText('Skontobetrag'), {
      target: { value: '3.00' },
    })
    expect(
      screen.getAllByText('Betrag widerspricht dem Zahlungstext'),
    ).not.toHaveLength(0)
    fireEvent.change(screen.getByLabelText('Zahlungsbedingungen'), {
      target: {
        value:
          'innerhalb 10 Tagen 2 % Skonto Skontobetrag: 3,00 EUR Zahlbetrag mit Skonto: 116,62 EUR\n30 Tage netto Zahlbetrag ohne Skonto: 119,00 EUR',
      },
    })
    fireEvent.blur(screen.getByLabelText('Skontobetrag'))
    expect(screen.getByLabelText('Skontobetrag')).toHaveValue('3,00')
    expect(
      screen.queryAllByText('Betrag widerspricht dem Zahlungstext'),
    ).toHaveLength(0)
  })

  it('offers only the reviewed absolute net deadline', () => {
    const initial = createInvoiceDraft()
    initial.payment.terms = {
      value: 'bis 10.01.2026 2 % Skonto\nzahlbar bis 31.01.2026 netto',
      status: 'user-confirmed',
    }
    function Editor() {
      const [draft, setDraft] = useState(() =>
        refreshPaymentConditions(initial),
      )
      return <InvoiceEditor draft={draft} onChange={setDraft} />
    }
    render(<Editor />)
    fireEvent.click(
      screen.getByRole('button', { name: 'Skontofrist bestätigen' }),
    )
    expect(
      screen.queryByText(/Vorschlag Nettofälligkeit/),
    ).not.toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', { name: 'Nettofälligkeit bestätigen' }),
    )
    expect(
      screen.getByText(/Vorschlag Nettofälligkeit: 2026-01-31/),
    ).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Nettofälligkeit Datum'), {
      target: { value: '2026-02-01' },
    })
    expect(
      screen.getAllByText('Frist oder Beginn widerspricht dem Zahlungstext'),
    ).not.toHaveLength(0)
    expect(
      screen.queryByText(/Vorschlag Nettofälligkeit/),
    ).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Zahlungsbedingungen'), {
      target: {
        value: 'bis 10.01.2026 2 % Skonto\nzahlbar bis 01.02.2026 netto',
      },
    })
    expect(screen.getByLabelText('Nettofälligkeit Datum')).toHaveValue(
      '2026-02-01',
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Nettofälligkeit bestätigen' }),
    )
    expect(
      screen.getByText(/Vorschlag Nettofälligkeit: 2026-02-01/),
    ).toBeInTheDocument()
  })
  it('reviews independent terms and invalidates a derived net date', () => {
    const initial = createInvoiceDraft()
    initial.payment.terms = {
      value: 'innerhalb 10 Tagen 2 % Skonto, ansonsten 30 Tage netto',
      status: 'user-confirmed',
    }
    function Editor() {
      const [draft, setDraft] = useState(() =>
        refreshPaymentConditions(initial),
      )
      return <InvoiceEditor draft={draft} onChange={setDraft} />
    }
    render(<Editor />)
    expect(screen.getByText('10 Kalendertage · 2 % Skonto')).toBeInTheDocument()
    expect(screen.getByText('30 Kalendertage')).toBeInTheDocument()
    expect(screen.getByLabelText('Beginn der Skontofrist')).toHaveValue(
      'unknown',
    )
    fireEvent.change(screen.getByLabelText('Beginn der Nettofälligkeit'), {
      target: { value: 'receipt-date' },
    })
    fireEvent.change(screen.getByLabelText('Nettofälligkeit Beginn am'), {
      target: { value: '2026-01-01' },
    })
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
    fireEvent.click(
      screen.getByRole('button', { name: 'Vorschlag übernehmen und prüfen' }),
    )
    expect(screen.getByLabelText('Fällig am')).toHaveValue('2026-01-31')
    fireEvent.change(screen.getByLabelText('Nettofälligkeit Beginn am'), {
      target: { value: '2026-01-02' },
    })
    expect(screen.getByLabelText('Fällig am')).toHaveValue('')
    expect(screen.getByLabelText('Beginn der Skontofrist')).toHaveValue(
      'unknown',
    )
  })
})
