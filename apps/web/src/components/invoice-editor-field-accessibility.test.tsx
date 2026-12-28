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
    expect(screen.getByText('Neue PDF-Angabe: INV-2')).toBeInTheDocument()
    fireEvent.click(button)
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  it.each([
    ['profile-suggested', 'Einstellungen · prüfen'],
    ['user-edited', 'Einstellungen · bearbeitet'],
    ['user-confirmed', 'Einstellungen · bestätigt'],
  ] as const)(
    'keeps the settings status concise and exposes full provenance on keyboard focus (%s)',
    async (status, visibleStatus) => {
      render(
        <Field
          path="seller.name"
          label="Name"
          field={{
            value: 'Fiktiv GmbH',
            status,
            origin: 'settings-default',
          }}
          onChange={vi.fn()}
          onConfirm={vi.fn()}
          onSelect={vi.fn()}
          selected={false}
          invalid={false}
        />,
      )

      expect(screen.getByText(visibleStatus)).toBeInTheDocument()
      const details = screen.getByRole('button', {
        name: /Details zu Name: Ursprünglicher Vorschlag: Standardwert aus Einstellungen; nicht aus PDF übernommen/,
      })
      expect(details).not.toHaveAttribute('title')
      fireEvent.focus(details)
      expect(
        await screen.findByText(
          /Ursprünglicher Vorschlag: Standardwert aus Einstellungen; nicht aus PDF übernommen\./,
        ),
      ).toBeInTheDocument()
      if (status === 'profile-suggested') {
        expect(
          screen.getByRole('button', {
            name: 'Bestätigen: Name (Rechnungssteller)',
          }),
        ).toBeInTheDocument()
      } else {
        expect(
          screen.queryByRole('button', { name: /Bestätigen: Name/ }),
        ).not.toBeInTheDocument()
      }
    },
  )

  it('keeps local-date provenance short and available through the Radix tooltip', async () => {
    render(
      <Field
        path="issueDate"
        label="Rechnungsdatum"
        field={{
          value: '2026-08-14',
          status: 'profile-suggested',
          origin: 'settings-default',
        }}
        onChange={vi.fn()}
        onConfirm={vi.fn()}
        onSelect={vi.fn()}
        selected={false}
        invalid={false}
      />,
    )

    expect(screen.getByText('Lokales Datum · prüfen')).toBeInTheDocument()
    const details = screen.getByRole('button', {
      name: /Details zu Rechnungsdatum: Ursprünglicher Vorschlag: lokales Datum bei Erkennung; nicht aus PDF übernommen/,
    })
    fireEvent.focus(details)
    expect(
      await screen.findByText(
        /Ursprünglicher Vorschlag: lokales Datum bei Erkennung; nicht aus PDF übernommen\./,
      ),
    ).toBeInTheDocument()
  })

  it('explains profile provenance without expanding the visible status', async () => {
    render(
      <Field
        path="seller.name"
        label="Name"
        field={{
          value: 'Fiktiv GmbH',
          status: 'profile-suggested',
          origin: 'settings-profile',
        }}
        onChange={vi.fn()}
        onConfirm={vi.fn()}
        onSelect={vi.fn()}
        selected={false}
        invalid={false}
      />,
    )

    expect(screen.getByText('Einstellungen · prüfen')).toBeInTheDocument()
    const details = screen.getByRole('button', {
      name: /Details zu Name: Vorschlag aus Einstellungen zum Rechnungsstellerprofil; nicht aus PDF übernommen/,
    })
    fireEvent.focus(details)
    expect(
      await screen.findByText(
        /Vorschlag aus Einstellungen zum Rechnungsstellerprofil; nicht aus PDF übernommen\./,
      ),
    ).toBeInTheDocument()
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
