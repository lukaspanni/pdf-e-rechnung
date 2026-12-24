import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Field } from './invoice-editor-field'

describe('invoice field confirmation accessibility', () => {
  it('names each confirmation for its field while keeping the visible label concise', () => {
    const confirmDate = vi.fn()
    const confirmCurrency = vi.fn()
    render(
      <>
        <Field
          path="issueDate"
          label="Rechnungsdatum"
          field={{ value: '2026-08-14', status: 'extracted' }}
          onChange={vi.fn()}
          onConfirm={confirmDate}
          onSelect={vi.fn()}
          selected={false}
          invalid={false}
        />
        <Field
          path="currency"
          label="Währung"
          field={{ value: 'EUR', status: 'uncertain' }}
          onChange={vi.fn()}
          onConfirm={confirmCurrency}
          onSelect={vi.fn()}
          selected={false}
          invalid={false}
        />
      </>,
    )

    const dateButton = screen.getByRole('button', {
      name: 'Bestätigen: Rechnungsdatum',
    })
    const currencyButton = screen.getByRole('button', {
      name: 'Bestätigen: Währung',
    })
    expect(dateButton).toHaveTextContent(/^Bestätigen$/)
    expect(currencyButton).toHaveTextContent(/^Bestätigen$/)
    fireEvent.click(currencyButton)
    expect(confirmCurrency).toHaveBeenCalledOnce()
    expect(confirmDate).not.toHaveBeenCalled()
  })

  it('retains the competing-evidence action in the field-specific name', () => {
    const onConfirm = vi.fn()
    render(
      <Field
        path="number"
        label="Rechnungsnummer"
        field={{
          value: 'INV-1',
          status: 'user-edited',
          competingEvidence: { value: 'INV-2' },
        }}
        onChange={vi.fn()}
        onConfirm={onConfirm}
        onSelect={vi.fn()}
        selected={false}
        invalid={false}
      />,
    )

    const button = screen.getByRole('button', {
      name: 'Aktuellen Wert trotz PDF bestätigen: Rechnungsnummer',
    })
    expect(button).toHaveTextContent(/^Aktuellen Wert trotz PDF bestätigen$/)
    fireEvent.click(button)
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  it.each([
    [
      'seller.name',
      'buyer.name',
      'Name',
      'Rechnungssteller',
      'Rechnungsempfänger',
    ],
    [
      'lines.0.vatRateBasisPoints',
      'vatBreakdown.0.rateBasisPoints',
      'Umsatzsteuersatz 1',
      'Rechnungspositionen',
      'Umsatzsteueraufschlüsselung',
    ],
  ])(
    'distinguishes repeated labels for %s and %s',
    (firstPath, secondPath, label, firstContext, secondContext) => {
      render(
        <>
          {[firstPath, secondPath].map((path) => (
            <Field
              key={path}
              path={path}
              label={label}
              field={{ value: 'value', status: 'extracted' }}
              onChange={vi.fn()}
              onConfirm={vi.fn()}
              onSelect={vi.fn()}
              selected={false}
              invalid={false}
            />
          ))}
        </>,
      )

      expect(
        screen.getByRole('button', {
          name: `Bestätigen: ${label} (${firstContext})`,
        }),
      ).toHaveTextContent(/^Bestätigen$/)
      expect(
        screen.getByRole('button', {
          name: `Bestätigen: ${label} (${secondContext})`,
        }),
      ).toHaveTextContent(/^Bestätigen$/)
    },
  )

  it('does not show a confirmation for a reviewed field', () => {
    render(
      <Field
        path="lines.0.description"
        label="Bezeichnung 1"
        field={{ value: 'Service', status: 'user-confirmed' }}
        onChange={vi.fn()}
        onConfirm={vi.fn()}
        onSelect={vi.fn()}
        selected={false}
        invalid={false}
      />,
    )

    expect(
      screen.queryByRole('button', { name: /Bestätigen/ }),
    ).not.toBeInTheDocument()
  })
})
