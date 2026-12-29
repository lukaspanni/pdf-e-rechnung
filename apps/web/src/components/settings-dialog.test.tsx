import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SettingsDialog } from './settings-dialog'
import { LOCAL_DRAFT_KEY } from '@/lib/local-draft'

function stubStorage() {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('SettingsDialog', () => {
  it('retains edits across categories, blocks invalid saves, and discards on cancel', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()
    render(
      <SettingsDialog
        settings={{ invoiceNumberPatterns: [] }}
        onSave={onSave}
      />,
    )
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Rechnungsnummern' }))
    await user.click(screen.getByRole('button', { name: 'Muster hinzufügen' }))
    fireEvent.change(screen.getByLabelText('Regex-Muster 1'), {
      target: { value: '[' },
    })
    await user.click(
      screen.getByRole('button', { name: 'Positionsvorschläge' }),
    )
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: /Rechnungsnummern/ }))
    expect(screen.getByLabelText('Regex-Muster 1')).toHaveValue('[')
    await user.click(screen.getByRole('button', { name: 'Abbrechen' }))
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Rechnungsnummern' }))
    expect(screen.queryByLabelText('Regex-Muster 1')).not.toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('closes settings and requests the introduction without saving', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()
    const onRestartOnboarding = vi.fn()
    render(
      <SettingsDialog
        settings={{ invoiceNumberPatterns: [] }}
        onSave={onSave}
        onRestartOnboarding={onRestartOnboarding}
      />,
    )
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Hilfe' }))
    await user.click(
      screen.getByRole('button', { name: 'Einführung erneut starten' }),
    )
    await vi.waitFor(() => expect(onRestartOnboarding).toHaveBeenCalledOnce())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })
  it('offers opt-in only on save and does not erase a draft when disabled', async () => {
    const onSave = vi.fn()
    const user = userEvent.setup()
    stubStorage()
    localStorage.setItem(LOCAL_DRAFT_KEY, 'draft')
    render(
      <SettingsDialog
        settings={{ invoiceNumberPatterns: [] }}
        onSave={onSave}
      />,
    )
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Lokale Entwürfe' }))
    const consent = screen.getByRole('checkbox', {
      name: 'Lokale Entwürfe verwenden',
    })
    expect(consent).not.toBeChecked()
    expect(
      screen.getByText(/Deaktivieren löscht vorhandene Entwürfe nicht/),
    ).toBeInTheDocument()
    await user.click(consent)
    await user.click(screen.getByRole('button', { name: 'Rechnungsnummern' }))
    await user.click(screen.getByRole('button', { name: 'Lokale Entwürfe' }))
    expect(consent).toBeChecked()
    expect(onSave).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ localDraftEnabled: true }),
    )
    expect(localStorage.getItem(LOCAL_DRAFT_KEY)).toBe('draft')
    localStorage.removeItem(LOCAL_DRAFT_KEY)
  })

  it('deletes only after confirmation and preserves a concurrently replaced draft', async () => {
    const user = userEvent.setup()
    stubStorage()
    localStorage.setItem(LOCAL_DRAFT_KEY, 'old')
    vi.spyOn(window, 'confirm').mockImplementation(() => {
      localStorage.setItem(LOCAL_DRAFT_KEY, 'new')
      return true
    })
    vi.stubGlobal('navigator', {
      ...navigator,
      locks: {
        request: (_name: string, callback: () => unknown) =>
          Promise.resolve(callback()),
      },
    })
    render(
      <SettingsDialog
        settings={{ invoiceNumberPatterns: [] }}
        onSave={vi.fn()}
      />,
    )
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Lokale Entwürfe' }))
    await user.click(
      screen.getByRole('button', { name: 'Lokalen Entwurf löschen' }),
    )
    expect(await screen.findByRole('status')).toHaveTextContent(
      /hat sich geändert/,
    )
    expect(localStorage.getItem(LOCAL_DRAFT_KEY)).toBe('new')
    localStorage.removeItem(LOCAL_DRAFT_KEY)
  })

  it('retains the draft on cancellation or missing locks, and deletes on confirmation with locks', async () => {
    const user = userEvent.setup()
    stubStorage()
    localStorage.setItem(LOCAL_DRAFT_KEY, 'draft')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    vi.stubGlobal('navigator', { ...navigator, locks: undefined })
    render(
      <SettingsDialog
        settings={{ invoiceNumberPatterns: [] }}
        onSave={vi.fn()}
      />,
    )
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Lokale Entwürfe' }))
    const discard = screen.getByRole('button', {
      name: 'Lokalen Entwurf löschen',
    })
    await user.click(discard)
    expect(localStorage.getItem(LOCAL_DRAFT_KEY)).toBe('draft')

    confirm.mockReturnValue(true)
    await user.click(discard)
    expect(await screen.findByRole('status')).toHaveTextContent(
      /konnte nicht gelöscht werden/,
    )
    expect(localStorage.getItem(LOCAL_DRAFT_KEY)).toBe('draft')

    vi.stubGlobal('navigator', {
      ...navigator,
      locks: {
        request: (_name: string, callback: () => unknown) =>
          Promise.resolve(callback()),
      },
    })
    await user.click(discard)
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Lokaler Entwurf gelöscht.',
    )
    expect(localStorage.getItem(LOCAL_DRAFT_KEY)).toBeNull()
  })
  it('defaults to skipping PDF/A and saves the explicit validation choice', async () => {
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
    const skip = screen.getByRole('checkbox', {
      name: 'PDF/A-3b-Prüfung beim Export überspringen',
    })
    expect(skip).toBeChecked()
    expect(
      screen.getByText(
        /PDF\/A- und ZUGFeRD-Konformität sind damit nicht nachgewiesen/,
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Ist sie nicht verfügbar oder nicht bestanden/),
    ).toBeInTheDocument()

    await user.click(skip)
    await user.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ skipPdfaValidation: false }),
    )
  })

  it('hides PDF/A controls when the desktop bundle definitively omits veraPDF', async () => {
    const onSave = vi.fn()
    const user = userEvent.setup()
    render(
      <SettingsDialog
        settings={{ invoiceNumberPatterns: [], skipPdfaValidation: false }}
        onSave={onSave}
        showPdfaValidationSetting={false}
      />,
    )

    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    expect(
      screen.queryByRole('checkbox', {
        name: 'PDF/A-3b-Prüfung beim Export überspringen',
      }),
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ skipPdfaValidation: false }),
    )
  })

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
    fireEvent.click(screen.getByRole('button', { name: 'Positionsvorschläge' }))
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
    fireEvent.click(screen.getByRole('button', { name: 'Positionsvorschläge' }))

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

  it('keeps custom mode while clearing and replacing an existing code', async () => {
    const onSave = vi.fn()
    const user = userEvent.setup()
    render(
      <SettingsDialog
        settings={{
          invoiceNumberPatterns: [],
          lineDefaults: { unitCode: 'ZZZ', vatRateBasisPoints: 700 },
        }}
        onSave={onSave}
      />,
    )
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Positionsvorschläge' }))
    const custom = screen.getByLabelText('Einheit (Code) – eigener Code')
    await user.clear(custom)
    expect(custom).toBeInTheDocument()
    expect(custom).toHaveFocus()
    expect(custom).toHaveValue('')
    await user.type(custom, 'KWH')
    await user.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        lineDefaults: { unitCode: 'KWH', vatRateBasisPoints: 700 },
      }),
    )
  })

  it('keeps custom mode through a preset prefix and saves the full code', async () => {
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
    fireEvent.click(screen.getByRole('button', { name: 'Positionsvorschläge' }))
    const unit = screen.getByLabelText('Einheit (Code)')
    await user.selectOptions(unit, '__custom_unit_code__')
    const custom = screen.getByLabelText('Einheit (Code) – eigener Code')
    await user.type(custom, 'EA')
    expect(custom).toBeInTheDocument()
    expect(custom).toHaveFocus()
    expect(unit).toHaveValue('__custom_unit_code__')
    await user.type(custom, 'M')
    expect(custom).toHaveValue('EAM')
    await user.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        lineDefaults: { unitCode: 'EAM', vatRateBasisPoints: 1900 },
      }),
    )
  })

  it('leaves custom mode when Kein Standard is selected', async () => {
    const onSave = vi.fn()
    const user = userEvent.setup()
    render(
      <SettingsDialog
        settings={{
          invoiceNumberPatterns: [],
          lineDefaults: { unitCode: 'ZZZ', vatRateBasisPoints: 700 },
        }}
        onSave={onSave}
      />,
    )
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Positionsvorschläge' }))
    await user.selectOptions(
      screen.getByLabelText('Einheit (Code)'),
      '__no_standard_unit__',
    )
    expect(
      screen.queryByLabelText('Einheit (Code) – eigener Code'),
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        lineDefaults: { unitCode: null, vatRateBasisPoints: 700 },
      }),
    )
  })

  it('displays and saves VAT defaults with a decimal comma', async () => {
    const onSave = vi.fn()
    const user = userEvent.setup()
    render(
      <SettingsDialog
        settings={{
          invoiceNumberPatterns: [],
          lineDefaults: { unitCode: 'C62', vatRateBasisPoints: 705 },
        }}
        onSave={onSave}
      />,
    )

    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Positionsvorschläge' }))
    const vat = screen.getByLabelText('Umsatzsteuersatz (%)')
    expect(vat).toHaveValue('7,05')
    await user.clear(vat)
    await user.type(vat, '7,5')
    await user.click(screen.getByRole('button', { name: 'Speichern' }))

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        lineDefaults: { unitCode: 'C62', vatRateBasisPoints: 750 },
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
    fireEvent.click(screen.getByRole('button', { name: 'Positionsvorschläge' }))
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
