import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import { createInvoiceDraft } from '@app/invoice-core'
import { mockInvoice } from '@app/invoice-core/mock-invoice'
import { reviewedProfileDraft } from '../../../../packages/invoice-core/test/reviewed-profile-fixture'
import { Home } from './index'
import type { DocumentModel } from '@app/pdf-core'
import type * as InvoiceExtraction from '@app/invoice-extraction'

const viewerCallbacks = vi.hoisted(() => ({
  loads: [] as Array<(document: DocumentModel) => void>,
  errors: [] as Array<() => void>,
}))

vi.mock('@app/invoice-extraction', async (importOriginal) => {
  const actual = await importOriginal<typeof InvoiceExtraction>()
  return {
    ...actual,
    runInvoiceExtraction: vi.fn(actual.runInvoiceExtraction),
  }
})

vi.mock('@/components/pdf-viewer', () => ({
  PdfViewer: ({
    onError,
    onDocumentLoaded,
  }: {
    onError?: () => void
    onDocumentLoaded?: (document: DocumentModel) => void
  }) => {
    useEffect(() => {
      if (onDocumentLoaded) viewerCallbacks.loads.push(onDocumentLoaded)
      if (onError) viewerCallbacks.errors.push(onError)
      onDocumentLoaded?.({
        pages: [
          {
            number: 1,
            textItems: [{ id: 'invoice-number', text: 'EW-2026-071' }],
          },
        ],
      })
    }, [onDocumentLoaded, onError])
    return (
      <>
        <p>PDF content</p>
        <button type="button" onClick={() => onError?.()}>
          Simulate corrupt PDF
        </button>
      </>
    )
  },
}))

vi.mock('@/components/ui/resizable', () => ({
  ResizablePanelGroup: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  ResizablePanel: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  ResizableHandle: () => <div role="separator" />,
}))

describe('Home', () => {
  beforeEach(() => {
    viewerCallbacks.loads.length = 0
    viewerCallbacks.errors.length = 0
    const values = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    })
  })
  afterEach(() => vi.unstubAllGlobals())
  it('ignores callbacks from an earlier selection of the same File object', async () => {
    const user = userEvent.setup()
    render(<Home />)
    const file = new File(['pdf'], 'synthetic.pdf', { type: 'application/pdf' })
    const input = screen.getByLabelText('PDF-Datei')
    await user.upload(input, file)
    await screen.findByLabelText('Rechnungsnummer')
    const oldLoad = viewerCallbacks.loads[0]!
    const oldError = viewerCallbacks.errors[0]!
    await user.upload(input, file)
    await screen.findByLabelText('Rechnungsnummer')
    expect(viewerCallbacks.loads.length).toBeGreaterThan(1)
    const calls = vi.mocked(runInvoiceExtraction).mock.calls.length
    act(() => {
      oldError()
      oldLoad({
        pages: [{ number: 1, textItems: [{ id: 'old', text: 'STALE-1' }] }],
      })
    })
    expect(
      screen.queryByText('Diese PDF-Datei konnte nicht geöffnet werden.'),
    ).not.toBeInTheDocument()
    expect(vi.mocked(runInvoiceExtraction).mock.calls.length).toBe(calls)
  })

  it('reports an extraction result without a draft instead of leaving the editor loading', async () => {
    const user = userEvent.setup()
    const actual = await vi.importActual<typeof InvoiceExtraction>(
      '@app/invoice-extraction',
    )
    const result = await actual.runInvoiceExtraction({ pages: [] })
    const { draft: _draft, ...withoutDraft } = result
    vi.mocked(runInvoiceExtraction).mockResolvedValueOnce(withoutDraft)
    render(<Home />)
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'synthetic.pdf', { type: 'application/pdf' }),
    )
    expect(
      await screen.findByText('Die Rechnung konnte nicht ausgewertet werden.'),
    ).toBeInTheDocument()
  })
  it('saves an optional profile and offers seller and account together without PDF provenance', async () => {
    const user = userEvent.setup()
    render(<Home />)
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/unverschlüsselt/)).toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText('Name'), {
      target: { value: 'Fiktiv GmbH' },
    })
    fireEvent.change(within(dialog).getByLabelText('IBAN'), {
      target: { value: 'de89 3704 0044 0532 0130 00' },
    })
    fireEvent.change(within(dialog).getByLabelText('BIC'), {
      target: { value: 'cobadeffxxx' },
    })
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'synthetic.pdf', { type: 'application/pdf' }),
    )
    expect(await screen.findByDisplayValue('Fiktiv GmbH')).toBeInTheDocument()
    expect(screen.getByLabelText('IBAN')).toHaveValue('DE89370400440532013000')
    expect(screen.getByLabelText('BIC')).toHaveValue('COBADEFFXXX')
    expect(screen.getAllByText('Aus Einstellungen – prüfen')).toHaveLength(3)
    expect(
      screen.getByRole('button', { name: 'ZUGFeRD herunterladen' }),
    ).toBeDisabled()
    expect(vi.mocked(runInvoiceExtraction).mock.calls.at(-1)?.[1]).toEqual({
      invoiceNumberPatterns: [],
    })
    expect(localStorage.getItem('pdf-e-rechnung.settings.v2')).toContain(
      'Fiktiv GmbH',
    )
  })

  it('uses the latest profile when settings are saved during a pending extraction without starting another run', async () => {
    const user = userEvent.setup()
    const actual = await vi.importActual<typeof InvoiceExtraction>(
      '@app/invoice-extraction',
    )
    const result = await actual.runInvoiceExtraction({ pages: [] })
    let finish: ((value: typeof result) => void) | undefined
    const before = vi.mocked(runInvoiceExtraction).mock.calls.length
    vi.mocked(runInvoiceExtraction).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    render(<Home />)
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'synthetic.pdf', { type: 'application/pdf' }),
    )
    await waitFor(() => expect(finish).toBeDefined())
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Name'), {
      target: { value: 'Neues Profil GmbH' },
    })
    fireEvent.change(within(dialog).getByLabelText('IBAN'), {
      target: { value: 'DE89370400440532013000' },
    })
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    await act(() => {
      finish?.(result)
    })
    expect(
      await screen.findByDisplayValue('Neues Profil GmbH'),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('IBAN')).toHaveValue('DE89370400440532013000')
    expect(vi.mocked(runInvoiceExtraction).mock.calls.length - before).toBe(1)
  })

  it('keeps unsaved profile changes on cancel out of storage, and deletes only the saved profile', async () => {
    const user = userEvent.setup()
    localStorage.setItem(
      'pdf-e-rechnung.settings.v1',
      JSON.stringify({ invoiceNumberPatterns: ['INV-\\d+'] }),
    )
    render(<Home />)
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    let dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Name'), {
      target: { value: 'Cancel GmbH' },
    })
    await user.click(within(dialog).getByRole('button', { name: 'Abbrechen' }))
    expect(localStorage.getItem('pdf-e-rechnung.settings.v2')).toBeNull()
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    dialog = screen.getByRole('dialog')
    expect(within(dialog).getByLabelText('Name')).toHaveValue('')
    fireEvent.change(within(dialog).getByLabelText('Name'), {
      target: { value: 'Fiktiv GmbH' },
    })
    fireEvent.change(within(dialog).getByLabelText('BIC'), {
      target: { value: 'bad' },
    })
    expect(
      within(dialog).getByRole('button', { name: 'Speichern' }),
    ).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('BIC'), {
      target: { value: '' },
    })
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    dialog = screen.getByRole('dialog')
    await user.click(
      within(dialog).getByRole('button', { name: 'Profil leeren' }),
    )
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    expect(
      JSON.parse(localStorage.getItem('pdf-e-rechnung.settings.v2')!),
    ).toEqual({
      version: 2,
      invoiceNumberPatterns: ['INV-\\d+'],
      sellerProfile: {},
    })
  })

  it('surfaces a failed profile save while retaining the in-memory suggestions', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('Synthetic secret must not be shown')
      },
    })
    render(<Home />)
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Name'), {
      target: { value: 'Fiktiv GmbH' },
    })
    fireEvent.change(within(dialog).getByLabelText('IBAN'), {
      target: { value: 'DE89370400440532013000' },
    })
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    expect(screen.getByRole('alert')).toHaveTextContent('nicht dauerhaft')
    expect(screen.getByRole('alert')).not.toHaveTextContent('Synthetic secret')
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'synthetic.pdf', { type: 'application/pdf' }),
    )
    expect(await screen.findByDisplayValue('Fiktiv GmbH')).toBeInTheDocument()
    expect(screen.getByLabelText('IBAN')).toHaveValue('DE89370400440532013000')
  })

  it('shows new competing PDF account evidence on retry and requires explicit resolution', async () => {
    const user = userEvent.setup()
    localStorage.setItem(
      'pdf-e-rechnung.settings.v2',
      JSON.stringify({
        version: 2,
        invoiceNumberPatterns: [],
        sellerProfile: { name: 'Fiktiv GmbH', iban: 'DE89370400440532013000' },
      }),
    )
    const actual = await vi.importActual<typeof InvoiceExtraction>(
      '@app/invoice-extraction',
    )
    const result = await actual.runInvoiceExtraction({ pages: [] })
    const first = createInvoiceDraft()
    const second = createInvoiceDraft()
    second.payment.iban = {
      value: 'DE00123456789012345678',
      status: 'uncertain',
      source: {
        page: 1,
        sourceText: 'IBAN synthetic',
        sourceItemIds: ['account'],
      },
    }
    vi.mocked(runInvoiceExtraction)
      .mockResolvedValueOnce({ ...result, draft: first })
      .mockResolvedValueOnce({ ...result, draft: second })
    const { container } = render(<Home />)
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'synthetic.pdf', { type: 'application/pdf' }),
    )
    await screen.findByDisplayValue('Fiktiv GmbH')
    await user.click(container.querySelector('#invoice-seller-name-confirm')!)
    await user.click(container.querySelector('#invoice-payment-iban-confirm')!)
    await user.click(
      screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
    )
    expect(
      await screen.findByText(/Neue PDF-Angabe: DE00123456789012345678/),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('IBAN')).toHaveValue('DE89370400440532013000')
    expect(
      screen.getByRole('button', { name: 'ZUGFeRD herunterladen' }),
    ).toBeDisabled()
    expect(
      screen.getByRole('button', {
        name: 'Diesen Rechnungssteller dem Profil zuordnen',
      }),
    ).toBeDisabled()
    await user.click(
      screen.getByRole('button', {
        name: 'Aktuellen Wert trotz PDF bestätigen',
      }),
    )
    expect(screen.queryByText(/Neue PDF-Angabe:/)).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Diesen Rechnungssteller dem Profil zuordnen',
      }),
    ).toBeEnabled()
  })

  it('only enables generation after profile review and disables it again when the association becomes stale', async () => {
    const user = userEvent.setup()
    localStorage.setItem(
      'pdf-e-rechnung.settings.v2',
      JSON.stringify({
        version: 2,
        invoiceNumberPatterns: [],
        sellerProfile: {
          ...mockInvoice.seller,
          iban: mockInvoice.payment.iban,
          bic: mockInvoice.payment.bic,
        },
      }),
    )
    const actual = await vi.importActual<typeof InvoiceExtraction>(
      '@app/invoice-extraction',
    )
    const result = await actual.runInvoiceExtraction({ pages: [] })
    const draft = reviewedProfileDraft()
    const blank = createInvoiceDraft()
    draft.seller = blank.seller
    draft.payment = blank.payment
    delete draft.profileAssociation
    delete draft.profileSuggestionRevision
    vi.mocked(runInvoiceExtraction).mockResolvedValueOnce({ ...result, draft })
    const generator = { generate: vi.fn() }
    const { container } = render(<Home generator={generator} />)
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'synthetic.pdf', { type: 'application/pdf' }),
    )
    await screen.findByDisplayValue(mockInvoice.seller.name)
    const download = screen.getByRole('button', {
      name: 'ZUGFeRD herunterladen',
    })
    expect(download).toBeDisabled()
    for (const path of [
      'seller-name',
      'seller-street',
      'seller-postalCode',
      'seller-city',
      'seller-countryCode',
      'seller-vatId',
      'payment-iban',
      'payment-bic',
    ]) {
      await user.click(container.querySelector(`#invoice-${path}-confirm`)!)
    }
    expect(download).toBeEnabled()
    fireEvent.change(container.querySelector('#invoice-seller-name')!, {
      target: { value: 'Andere GmbH' },
    })
    expect(download).toBeDisabled()
    await user.click(download)
    expect(generator.generate).not.toHaveBeenCalled()
  })

  it('ignores an older successful run after regex settings start a newer run', async () => {
    const user = userEvent.setup()
    const actual = await vi.importActual<typeof InvoiceExtraction>(
      '@app/invoice-extraction',
    )
    const result = await actual.runInvoiceExtraction({ pages: [] })
    const initial = createInvoiceDraft()
    initial.number = { value: 'INV-INITIAL', status: 'extracted' }
    const newest = createInvoiceDraft()
    newest.number = { value: 'INV-NEWEST', status: 'extracted' }
    const stale = createInvoiceDraft()
    stale.number = { value: 'INV-STALE', status: 'extracted' }
    let finish: ((value: typeof result) => void) | undefined
    vi.mocked(runInvoiceExtraction)
      .mockResolvedValueOnce({ ...result, draft: initial })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
      .mockResolvedValueOnce({ ...result, draft: newest })
    render(<Home />)
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'synthetic.pdf', { type: 'application/pdf' }),
    )
    await screen.findByDisplayValue('INV-INITIAL')
    await user.click(
      screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
    )
    await waitFor(() => expect(finish).toBeDefined())
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    const dialog = screen.getByRole('dialog')
    await user.click(
      within(dialog).getByRole('button', { name: 'Muster hinzufügen' }),
    )
    fireEvent.change(within(dialog).getByLabelText('Regex-Muster 1'), {
      target: { value: 'INV-\\d+' },
    })
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    await screen.findByDisplayValue('INV-NEWEST')
    await act(() => {
      finish?.({ ...result, draft: stale })
    })
    expect(screen.getByLabelText('Rechnungsnummer')).toHaveValue('INV-NEWEST')
  })
  it('ignores a stale extraction error after replacing the file', async () => {
    const user = userEvent.setup()
    const actual = await vi.importActual<typeof InvoiceExtraction>(
      '@app/invoice-extraction',
    )
    const result = await actual.runInvoiceExtraction({ pages: [] })
    const newDraft = createInvoiceDraft()
    newDraft.number = { value: 'INV-NEW', status: 'extracted' }
    let rejectOld: ((error: Error) => void) | undefined
    vi.mocked(runInvoiceExtraction)
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectOld = reject
          }),
      )
      .mockResolvedValueOnce({ ...result, draft: newDraft })
    render(<Home />)
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['old'], 'old.pdf', { type: 'application/pdf' }),
    )
    await waitFor(() => expect(rejectOld).toBeDefined())
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['new'], 'new.pdf', { type: 'application/pdf' }),
    )
    await screen.findByDisplayValue('INV-NEW')
    await act(() => {
      rejectOld?.(new Error('stale failure'))
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Rechnungsnummer')).toHaveValue('INV-NEW')
  })

  it('preserves edits and line changes made while retry extraction is pending', async () => {
    const user = userEvent.setup()
    const actual = await vi.importActual<typeof InvoiceExtraction>(
      '@app/invoice-extraction',
    )
    const initial = await actual.runInvoiceExtraction({ pages: [] })
    const draft = createInvoiceDraft()
    draft.number = { value: 'INV-1', status: 'extracted' }
    draft.documentIdentity = 'synthetic-document'
    const line = {
      description: {
        value: 'Synthetic line',
        status: 'extracted' as const,
        source: {
          page: 1,
          sourceText: 'Synthetic line',
          sourceItemIds: ['1:1'],
        },
      },
      quantity: { value: 1, status: 'extracted' as const },
      unitCode: { value: 'C62', status: 'missing' as const },
      unitPriceMinor: { value: 100, status: 'extracted' as const },
      netAmountMinor: { value: 100, status: 'extracted' as const },
      vatRateBasisPoints: { value: 1900, status: 'extracted' as const },
    }
    draft.lines = [line]
    let finish: ((result: typeof initial) => void) | undefined
    vi.mocked(runInvoiceExtraction)
      .mockResolvedValueOnce({ ...initial, draft })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
    render(<Home />)
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'synthetic.pdf', { type: 'application/pdf' }),
    )
    await screen.findByDisplayValue('INV-1')
    await user.click(
      screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
    )
    await waitFor(() => expect(finish).toBeDefined())
    fireEvent.change(screen.getByLabelText('Rechnungsnummer'), {
      target: { value: '' },
    })
    await user.click(screen.getByRole('button', { name: 'Entfernen' }))
    await user.click(
      screen.getByRole('button', { name: 'Position hinzufügen' }),
    )
    fireEvent.change(screen.getByLabelText('Bezeichnung 1'), {
      target: { value: 'Manual line' },
    })
    finish?.({ ...initial, draft })
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
      ).toBeEnabled(),
    )
    expect(screen.getByLabelText('Rechnungsnummer')).toHaveValue('')
    expect(screen.getByLabelText('Bezeichnung 1')).toHaveValue('Manual line')
    expect(vi.mocked(runInvoiceExtraction).mock.calls.at(-1)?.[1]).toEqual({
      invoiceNumberPatterns: [],
    })
  })

  it('saves custom invoice number matching patterns and uses them for extraction', async () => {
    const user = userEvent.setup()
    const storageKey = 'pdf-e-rechnung.settings.v2'
    const values = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    })
    render(<Home />)

    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Muster hinzufügen' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Regex-Muster 1' }), {
      target: { value: String.raw`\b(EW-\d{4}-\d{3})\b` },
    })
    await user.click(screen.getByRole('button', { name: 'Speichern' }))
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'template.pdf', { type: 'application/pdf' }),
    )

    expect(values.get(storageKey)).toContain('EW-\\\\d')
    await waitFor(() =>
      expect(runInvoiceExtraction).toHaveBeenCalledWith(expect.anything(), {
        invoiceNumberPatterns: [String.raw`\b(EW-\d{4}-\d{3})\b`],
      }),
    )
    await waitFor(() =>
      expect(screen.getByLabelText('Rechnungsnummer')).toHaveValue(
        'EW-2026-071',
      ),
    )
    vi.unstubAllGlobals()
  })

  it('keeps settings unchanged when a regex is invalid', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Muster hinzufügen' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Regex-Muster 1' }), {
      target: { value: '[' },
    })

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Ungültiger regulärer Ausdruck.',
    )
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled()
  })

  it('shows the empty state', () => {
    const { container } = render(<Home />)
    expect(
      screen.getByRole('button', { name: 'PDF öffnen' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Digitale PDF-Datei hier ablegen'),
    ).toBeInTheDocument()
    expect(container.querySelector('#pdf-file')).toHaveAttribute(
      'name',
      'pdf-file',
    )

    const controls = Array.from(
      container.querySelectorAll('input, select, textarea, button'),
    )
    expect(
      controls.every((control) => control.id && control.getAttribute('name')),
    ).toBe(true)
    expect(new Set(controls.map((control) => control.id)).size).toBe(
      controls.length,
    )
  })

  it('shows the selected PDF', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'invoice.pdf', { type: 'application/pdf' }),
    )

    expect(screen.getByText('invoice.pdf')).toBeInTheDocument()
    expect(screen.getByText('PDF content')).toBeInTheDocument()
  })

  it('shows a recoverable error when extraction rejects and retries', async () => {
    const user = userEvent.setup()
    const callsBeforeRun = vi.mocked(runInvoiceExtraction).mock.calls.length
    vi.mocked(runInvoiceExtraction).mockRejectedValueOnce(
      new Error('temporary extraction failure'),
    )
    render(<Home />)

    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'invoice.pdf', { type: 'application/pdf' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Die Rechnung konnte nicht ausgewertet werden.',
    )
    expect(
      screen.queryByText('Rechnung wird ausgewertet …'),
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    await waitFor(() =>
      expect(runInvoiceExtraction).toHaveBeenCalledTimes(callsBeforeRun + 2),
    )
    await waitFor(() =>
      expect(screen.queryByRole('alert')).not.toBeInTheDocument(),
    )
  })

  it('replaces the reading pane with a recoverable error for a corrupt PDF', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'broken.pdf', { type: 'application/pdf' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'Simulate corrupt PDF' }),
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Diese PDF-Datei konnte nicht geöffnet werden.',
    )
    expect(
      screen.queryByText('PDF-Text wird gelesen …'),
    ).not.toBeInTheDocument()
    expect(
      within(screen.getByRole('alert')).getByRole('button', {
        name: 'Andere PDF öffnen',
      }),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Erneut versuchen' }))

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('broken.pdf')).toBeInTheDocument()
  })

  it('allows replacing a corrupt PDF with another file', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'broken.pdf', { type: 'application/pdf' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'Simulate corrupt PDF' }),
    )
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'replacement.pdf', { type: 'application/pdf' }),
    )

    expect(screen.getByText('replacement.pdf')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('PDF content')).toBeInTheDocument()
  })

  it('shows an error for a non-PDF file', async () => {
    const user = userEvent.setup({ applyAccept: false })
    render(<Home />)

    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['text'], 'notes.txt'),
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Bitte wählen Sie eine PDF-Datei aus.',
    )
  })

  it('accepts a PDF dropped on the upload area', () => {
    const { container } = render(<Home />)
    const dropArea = container.querySelector('[class*="border-dashed"]')!

    fireEvent.drop(dropArea, {
      dataTransfer: { files: [new File(['pdf'], 'dropped.pdf')] },
    })

    expect(screen.getByText('dropped.pdf')).toBeInTheDocument()
  })
})
