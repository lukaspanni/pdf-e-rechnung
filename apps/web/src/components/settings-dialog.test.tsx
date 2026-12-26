import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SettingsDialog } from './settings-dialog'

describe('SettingsDialog', () => {
  it('offers readable unit presets and saves custom codes with existing semantics', async () => {
    const onSave = vi.fn()
    const user = userEvent.setup()
    render(
      <SettingsDialog
        settings={{ invoiceNumberPatterns: [] }}
        onSave={onSave}
      />,
    )

    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    const unit = screen.getByLabelText('Einheit (Code)')
    expect(unit).toHaveValue('C62')
    expect(
      screen.getByRole('option', {
        name: 'Eins (häufig für Stückzahlen und Pauschalen) — C62',
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: 'Stück — H87' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: 'Einheitencodes nachschlagen' }),
    ).not.toBeInTheDocument()

    await user.selectOptions(unit, 'H87')
    expect(unit).toHaveValue('H87')
    expect(
      screen.queryByRole('link', { name: 'Einheitencodes nachschlagen' }),
    ).not.toBeInTheDocument()

    await user.selectOptions(unit, '__custom_unit_code__')
    const customCode = screen.getByLabelText('Einheit (Code) – eigener Code')
    expect(customCode).toHaveValue('')
    expect(customCode).toHaveClass('h-8')
    expect(
      screen.getByRole('link', { name: 'Einheitencodes nachschlagen' }),
    ).toBeInTheDocument()
    await user.type(customCode, 'kwh')
    await user.click(screen.getByRole('button', { name: 'Speichern' }))

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        lineDefaults: { unitCode: 'KWH', vatRateBasisPoints: 1900 },
      }),
    )
  })

  it('keeps an existing non-preset unit code when saving settings', async () => {
    const onSave = vi.fn()
    render(
      <SettingsDialog
        settings={{
          invoiceNumberPatterns: [],
          lineDefaults: { unitCode: 'ZZZ', vatRateBasisPoints: 700 },
        }}
        onSave={onSave}
      />,
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )

    expect(screen.getByLabelText('Einheit (Code) – eigener Code')).toHaveValue(
      'ZZZ',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        lineDefaults: { unitCode: 'ZZZ', vatRateBasisPoints: 700 },
      }),
    )
  })

  it('clears an existing preset when Kein Standard is selected and saves null', async () => {
    const onSave = vi.fn()
    const user = userEvent.setup()
    render(
      <SettingsDialog
        settings={{
          invoiceNumberPatterns: [],
          lineDefaults: { unitCode: 'H87', vatRateBasisPoints: 700 },
        }}
        onSave={onSave}
      />,
    )
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    const unit = screen.getByLabelText('Einheit (Code)')
    expect(unit).toHaveValue('H87')
    expect(unit).toHaveClass('h-8')

    await user.selectOptions(unit, '__no_standard_unit__')
    expect(unit).toHaveValue('__no_standard_unit__')
    expect(
      screen.queryByRole('link', { name: 'Einheitencodes nachschlagen' }),
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Speichern' }))

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        lineDefaults: { unitCode: null, vatRateBasisPoints: 700 },
      }),
    )
  })
})
