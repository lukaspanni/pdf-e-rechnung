import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import { InvoiceEditor } from './invoice-editor'

describe('export review controls', () => {
  it('lists required dates and countries and focuses their inputs', () => {
    render(<InvoiceEditor draft={createInvoiceDraft()} onChange={() => {}} />)
    for (const [label, input] of [
      [/Leistungsdatum: Pflichtangabe fehlt/, 'invoice-deliveryDate'],
      [
        /Rechnungssteller · Land: Pflichtangabe fehlt/,
        'invoice-seller-countryCode',
      ],
      [
        /Rechnungsempfänger · Land: Pflichtangabe fehlt/,
        'invoice-buyer-countryCode',
      ],
    ] as const) {
      fireEvent.click(screen.getByRole('button', { name: label }))
      expect(document.getElementById(input)).toHaveFocus()
    }
    expect(screen.queryByText('0 noch zu prüfen')).not.toBeInTheDocument()
  })

  it('requires an independent payment amount and comparison', () => {
    function Editor() {
      const [draft, setDraft] = useState(createInvoiceDraft)
      return <InvoiceEditor draft={draft} onChange={setDraft} />
    }
    render(<Editor />)
    const input = screen.getByLabelText('Unbedingter Zahlbetrag laut PDF')
    expect(input).toHaveValue('')
    const confirmation = screen.getByRole('button', {
      name: /Brutto, Währung, Zahlbetrag und Zahlungsdaten/,
    })
    expect(confirmation).toBeDisabled()
    fireEvent.change(input, { target: { value: '0' } })
    expect(confirmation).toBeEnabled()
  })
})
