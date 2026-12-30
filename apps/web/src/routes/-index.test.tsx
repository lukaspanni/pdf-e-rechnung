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
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import { createInvoiceDraft } from '@app/invoice-core'
import { mockInvoice } from '@app/invoice-core/mock-invoice'
import { reviewedProfileDraft } from '../../../../packages/invoice-core/test/reviewed-profile-fixture'
import { Home } from './index'
import type { DocumentModel } from '@app/pdf-core'
import type * as InvoiceExtraction from '@app/invoice-extraction'
import { Toaster } from '@/components/ui/sonner'
import {
  loadExtractionSettingsState,
  saveCoordinatedSettings,
  saveExtractionSettings,
  withSettingsLock,
} from '@/lib/extraction-settings'

vi.mock('@/components/onboarding', () => ({ Onboarding: () => null }))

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
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (_name: string, callback: () => unknown) =>
          Promise.resolve().then(callback),
      },
    })
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    )
    vi.stubGlobal('indexedDB', new IDBFactory())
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
  it('does not enable drafts in this tab when another tab opts in', async () => {
    const user = userEvent.setup()
    render(<Home />)
    saveExtractionSettings({
      invoiceNumberPatterns: [],
      localDraftEnabled: true,
    })
    act(() =>
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'pdf-e-rechnung.settings.v3' }),
      ),
    )
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Lokale Entwürfe' }))
    expect(screen.getByLabelText('Lokale Entwürfe verwenden')).not.toBeChecked()
  })
  it('cancels a queued opt-in if the workspace unmounts', async () => {
    const queued: Array<() => void> = []
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (_name: string, callback: () => unknown) =>
          new Promise((resolve) => queued.push(() => resolve(callback()))),
      },
    })
    const user = userEvent.setup()
    const view = render(<Home />)
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Lokale Entwürfe' }))
    await user.click(screen.getByLabelText('Lokale Entwürfe verwenden'))
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Speichern',
      }),
    )
    expect(queued).toHaveLength(1)
    view.unmount()
    await act(() => {
      queued[0]?.()
      return Promise.resolve()
    })
    expect(loadExtractionSettingsState().settings.localDraftEnabled).toBe(false)
  })
  it('rejects stale dialog settings after a queued seller profile save', async () => {
    const queued: Array<() => void> = []
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (_name: string, callback: () => unknown) =>
          new Promise((resolve) => queued.push(() => resolve(callback()))),
      },
    })
    const user = userEvent.setup()
    render(<Home />)
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    const sellerSave = withSettingsLock((locked) =>
      saveCoordinatedSettings(
        {
          ...loadExtractionSettingsState().settings,
          sellerProfile: { name: 'Parallel GmbH' },
        },
        locked,
        false,
      ),
    )
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Speichern',
      }),
    )
    expect(queued).toHaveLength(2)
    await act(async () => {
      queued[0]?.()
      await sellerSave
      queued[1]?.()
    })
    expect(loadExtractionSettingsState().settings.sellerProfile).toEqual({
      name: 'Parallel GmbH',
    })
    expect(
      screen.getByText(/Einstellungen wurden zwischenzeitlich geändert/),
    ).toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    expect(
      within(screen.getByRole('dialog')).getByLabelText('Name'),
    ).toHaveValue('Parallel GmbH')
  })

  it('still withdraws consent when the dialog conflicts with a profile update', async () => {
    saveExtractionSettings({
      invoiceNumberPatterns: [],
      localDraftEnabled: true,
    })
    const user = userEvent.setup()
    render(<Home />)
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Lokale Entwürfe' }))
    await user.click(screen.getByLabelText('Lokale Entwürfe verwenden'))
    saveExtractionSettings({
      invoiceNumberPatterns: [],
      localDraftEnabled: true,
      sellerProfile: { name: 'Parallel GmbH' },
    })
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Speichern',
      }),
    )
    await waitFor(() =>
      expect(loadExtractionSettingsState().settings).toMatchObject({
        localDraftEnabled: false,
        sellerProfile: { name: 'Parallel GmbH' },
      }),
    )
    expect(
      screen.getByText(/Einstellungen wurden zwischenzeitlich geändert/),
    ).toBeInTheDocument()
  })

  it('warns specifically when consent withdrawal cannot be read or verified', async () => {
    saveExtractionSettings({
      invoiceNumberPatterns: [],
      localDraftEnabled: true,
    })
    const user = userEvent.setup()
    render(<Home />)
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Lokale Entwürfe' }))
    await user.click(screen.getByLabelText('Lokale Entwürfe verwenden'))
    const original = localStorage.getItem
    const spy = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('inaccessible')
    })
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Speichern',
      }),
    )
    expect(
      await screen.findByText(/Widerruf konnte nicht dauerhaft gespeichert/),
    ).toHaveTextContent('Website-Daten')
    spy.mockRestore()
    expect(original('pdf-e-rechnung.settings.v3')).toContain(
      '"localDraftEnabled":true',
    )
  })

  it('recovers withdrawal after a transient settings read failure', async () => {
    saveExtractionSettings({
      invoiceNumberPatterns: [],
      localDraftEnabled: true,
    })
    const user = userEvent.setup()
    render(<Home />)
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Lokale Entwürfe' }))
    await user.click(screen.getByLabelText('Lokale Entwürfe verwenden'))
    vi.spyOn(localStorage, 'getItem').mockImplementationOnce(() => {
      throw new Error('temporary failure')
    })
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Speichern',
      }),
    )
    expect(
      await screen.findByText(/Widerruf wurde gespeichert/),
    ).toBeInTheDocument()
    expect(loadExtractionSettingsState().settings.localDraftEnabled).toBe(false)
  })
  it('updates consent on storage events and closes a stale settings dialog', async () => {
    const user = userEvent.setup()
    saveExtractionSettings({
      invoiceNumberPatterns: [],
      localDraftEnabled: true,
    })
    render(<Home />)
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Lokale Entwürfe' }))
    expect(screen.getByLabelText('Lokale Entwürfe verwenden')).toBeChecked()
    saveExtractionSettings({
      invoiceNumberPatterns: [],
      localDraftEnabled: false,
    })
    act(() =>
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'pdf-e-rechnung.settings.v3' }),
      ),
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Lokale Entwürfe' }))
    expect(screen.getByLabelText('Lokale Entwürfe verwenden')).not.toBeChecked()
  })

  it('does not restore withdrawn consent when a stale dialog saves before the storage event', async () => {
    const user = userEvent.setup()
    saveExtractionSettings({
      invoiceNumberPatterns: [],
      localDraftEnabled: true,
    })
    render(<Home />)
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    saveExtractionSettings({
      invoiceNumberPatterns: [],
      localDraftEnabled: false,
    })
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Speichern',
      }),
    )
    expect(loadExtractionSettingsState().settings.localDraftEnabled).toBe(false)
  })
  it('keeps the current review when replacing the PDF is cancelled', async () => {
    const user = userEvent.setup()
    render(<Home />)
    const input = screen.getByLabelText('PDF-Datei')
    await user.upload(
      input,
      new File(['pdf'], 'first.pdf', { type: 'application/pdf' }),
    )
    await screen.findByLabelText('Rechnungsnummer')
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    await user.upload(
      input,
      new File(['pdf'], 'second.pdf', { type: 'application/pdf' }),
    )
    expect(screen.getByText('first.pdf')).toBeInTheDocument()
    expect(window.confirm).toHaveBeenCalledOnce()
  })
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
    await user.click(screen.getByRole('button', { name: 'Rechnungssteller' }))
    const dialog = screen.getByRole('dialog')
    expect(
      within(dialog).getByText(/Das Profil wird nicht separat übertragen/i),
    ).toBeInTheDocument()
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
    expect(screen.getAllByText('Einstellungen · prüfen')).toHaveLength(5)
    expect(
      screen.getByRole('button', { name: 'ZUGFeRD herunterladen' }),
    ).toBeDisabled()
    expect(vi.mocked(runInvoiceExtraction).mock.calls.at(-1)?.[1]).toEqual({
      invoiceNumberPatterns: [],
    })
    expect(localStorage.getItem('pdf-e-rechnung.settings.v3')).toContain(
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
    await user.click(screen.getByRole('button', { name: 'Rechnungssteller' }))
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
    await user.click(screen.getByRole('button', { name: 'Rechnungssteller' }))
    let dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Name'), {
      target: { value: 'Cancel GmbH' },
    })
    await user.click(within(dialog).getByRole('button', { name: 'Abbrechen' }))
    expect(localStorage.getItem('pdf-e-rechnung.settings.v3')).toBeNull()
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await user.click(screen.getByRole('button', { name: 'Rechnungssteller' }))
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
    await user.click(screen.getByRole('button', { name: 'Rechnungssteller' }))
    dialog = screen.getByRole('dialog')
    await user.click(
      within(dialog).getByRole('button', { name: 'Profil leeren' }),
    )
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    expect(
      JSON.parse(localStorage.getItem('pdf-e-rechnung.settings.v3')!),
    ).toEqual({
      version: 3,
      localDraftEnabled: false,
      invoiceNumberPatterns: ['INV-\\d+'],
      sellerProfile: {},
      skipPdfaValidation: true,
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
    await user.click(screen.getByRole('button', { name: 'Rechnungssteller' }))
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
        sellerProfile: {
          name: 'Fiktiv GmbH',
          iban: 'DE89370400440532013000',
          bic: 'COBADEFFXXX',
        },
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
    await user.click(container.querySelector('#invoice-payment-bic-confirm')!)
    await user.click(
      screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
    )
    expect(
      await screen.findByText(/Neue PDF-Angabe: DE00123456789012345678/),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('IBAN')).toHaveValue('DE89370400440532013000')
    expect(screen.getByLabelText('BIC')).toHaveValue('COBADEFFXXX')
    expect(
      screen.getByRole('button', { name: 'ZUGFeRD herunterladen' }),
    ).toBeDisabled()
    expect(
      screen.queryByRole('button', {
        name: 'Diesen Rechnungssteller dem Profil zuordnen',
      }),
    ).not.toBeInTheDocument()
    await user.click(
      screen.getByRole('button', {
        name: 'Aktuellen Wert trotz PDF bestätigen: IBAN',
      }),
    )
    expect(screen.queryByText(/Neue PDF-Angabe:/)).not.toBeInTheDocument()
    expect(screen.getByLabelText('IBAN')).toHaveValue('DE89370400440532013000')
    expect(screen.getByLabelText('BIC')).toHaveValue('COBADEFFXXX')
    expect(
      screen.queryByRole('button', {
        name: 'Kontodaten als zusammengehörig manuell bestätigen',
      }),
    ).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('IBAN'), {
      target: { value: 'DE00123456789012345678' },
    })
    expect(screen.getByLabelText('BIC')).toHaveValue('COBADEFFXXX')
    expect(
      screen.getByText(
        /Die BIC aus den Einstellungen gehört zu einer anderen IBAN/,
      ),
    ).toBeInTheDocument()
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
    fireEvent.change(screen.getByLabelText('BIC'), {
      target: { value: 'ABCDEFGH' },
    })
    expect(screen.getByLabelText('IBAN')).toHaveValue('DE00123456789012345678')
    expect(screen.getByLabelText('BIC')).toHaveValue('ABCDEFGH')
    expect(
      screen.queryByText(
        /Die BIC aus den Einstellungen gehört zu einer anderen IBAN/,
      ),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(
        /Die BIC aus den Einstellungen gehört nicht zur aktuellen IBAN/,
      ),
    ).not.toBeInTheDocument()
    await user.click(
      screen.getByRole('button', {
        name: 'Kontodaten als zusammengehörig manuell bestätigen',
      }),
    )
    expect(
      screen.queryByRole('button', {
        name: 'Kontodaten als zusammengehörig manuell bestätigen',
      }),
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText('IBAN')).toHaveValue('DE00123456789012345678')
    expect(screen.getByLabelText('BIC')).toHaveValue('ABCDEFGH')
  }, 15_000)

  it('keeps conflicting PDF account details while suggesting missing seller fields', async () => {
    const user = userEvent.setup()
    localStorage.setItem(
      'pdf-e-rechnung.settings.v2',
      JSON.stringify({
        version: 2,
        invoiceNumberPatterns: [],
        sellerProfile: {
          name: 'Fiktiv GmbH',
          street: 'Musterweg 1',
          iban: 'DE89370400440532013000',
          bic: 'COBADEFFXXX',
        },
      }),
    )
    const actual = await vi.importActual<typeof InvoiceExtraction>(
      '@app/invoice-extraction',
    )
    const result = await actual.runInvoiceExtraction({ pages: [] })
    const draft = createInvoiceDraft()
    draft.seller.name = { value: 'Fiktiv GmbH', status: 'extracted' }
    draft.payment.iban = {
      value: 'DE00123456789012345678',
      status: 'extracted',
      source: {
        page: 1,
        sourceText: 'Synthetic IBAN',
        sourceItemIds: ['iban'],
      },
    }
    draft.payment.bic = {
      value: 'ABCDEFGH',
      status: 'uncertain',
      source: { page: 1, sourceText: 'Synthetic BIC', sourceItemIds: ['bic'] },
    }
    vi.mocked(runInvoiceExtraction).mockResolvedValueOnce({ ...result, draft })
    const { container } = render(<Home />)
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'synthetic.pdf', { type: 'application/pdf' }),
    )
    await screen.findByDisplayValue('Fiktiv GmbH')
    expect(container.querySelector('#invoice-seller-street')).toHaveValue(
      'Musterweg 1',
    )
    expect(screen.getByLabelText('IBAN')).toHaveValue('DE00123456789012345678')
    expect(screen.getByLabelText('BIC')).toHaveValue('ABCDEFGH')
    expect(
      screen.getByText(
        'IBAN: DE00123456789012345678 (Einstellungen: DE89370400440532013000)',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText('BIC: ABCDEFGH (Einstellungen: COBADEFFXXX)'),
    ).toBeInTheDocument()
    for (const path of [
      'seller-name',
      'seller-street',
      'payment-iban',
      'payment-bic',
    ]) {
      await user.click(container.querySelector(`#invoice-${path}-confirm`)!)
    }
    await user.click(
      screen.getByRole('button', {
        name: 'Rechnungssteller manuell übernehmen',
      }),
    )
    expect(screen.getByLabelText('IBAN')).toHaveValue('DE00123456789012345678')
    expect(screen.getByLabelText('BIC')).toHaveValue('ABCDEFGH')
    expect(
      screen.queryByRole('button', {
        name: 'Rechnungssteller manuell übernehmen',
      }),
    ).not.toBeInTheDocument()
  })

  it('reviews a partial PDF match and profile suggestions individually before generation', async () => {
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
    draft.seller.name = {
      value: mockInvoice.seller.name,
      status: 'extracted',
      source: {
        page: 1,
        sourceText: mockInvoice.seller.name,
        sourceItemIds: ['seller-name'],
      },
    }
    delete draft.profileAssociation
    delete draft.profileSuggestionRevision
    vi.mocked(runInvoiceExtraction).mockResolvedValueOnce({ ...result, draft })
    const generator = {
      generate: vi.fn().mockRejectedValue(new Error('Export fehlgeschlagen')),
    }
    generator.generate
      .mockResolvedValueOnce({
        pdf: new Uint8Array([37, 80, 68, 70, 45]),
        pdfaValidation: 'skipped',
      })
      .mockResolvedValueOnce({
        pdf: new Uint8Array([37, 80, 68, 70, 45]),
        pdfaValidation: 'disabled',
      })
      .mockResolvedValueOnce({
        pdf: new Uint8Array([37, 80, 68, 70, 45]),
        pdfaValidation: 'passed',
      })
      .mockResolvedValueOnce({
        pdf: new Uint8Array([37, 80, 68, 70, 45]),
        pdfaValidation: 'disabled',
      })
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})
    vi.stubGlobal(
      'URL',
      Object.assign(class extends URL {}, {
        createObjectURL: vi.fn(() => 'blob:test'),
        revokeObjectURL: vi.fn(),
      }),
    )
    const { container, rerender } = render(
      <>
        <Toaster />
        <Home generator={generator} />
      </>,
    )
    const file = new File(['pdf'], 'synthetic.pdf', { type: 'application/pdf' })
    Object.defineProperty(file, 'arrayBuffer', {
      value: () => Promise.resolve(new Uint8Array([37, 80, 68, 70, 45]).buffer),
    })
    await user.upload(screen.getByLabelText('PDF-Datei'), file)
    await screen.findByDisplayValue(mockInvoice.seller.name)
    expect(container.querySelector('#invoice-seller-street')).toHaveValue(
      mockInvoice.seller.street,
    )
    expect(screen.getByLabelText('IBAN')).toHaveValue(mockInvoice.payment.iban)
    expect(
      screen.getByRole('button', { name: /Details zu Name:.*Seite 1/ }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', {
        name: 'Diesen Rechnungssteller dem Profil zuordnen',
      }),
    ).not.toBeInTheDocument()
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
    fireEvent.change(screen.getByLabelText('Unbedingter Zahlbetrag laut PDF'), {
      target: { value: '357,00' },
    })
    await user.click(
      screen.getByRole('button', {
        name: 'Brutto, Währung, Zahlbetrag und Zahlungsdaten mit aktueller PDF verglichen',
      }),
    )
    expect(download).toBeEnabled()
    expect(screen.queryByText(/PDF\/A-Prüfung:/)).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Ohne PDF\/A-Prüfung/ }),
    ).not.toBeInTheDocument()
    await user.click(download)
    await waitFor(() => expect(generator.generate).toHaveBeenCalledTimes(1))
    expect(generator.generate.mock.calls[0]?.[2]).toEqual({
      skipPdfaValidation: true,
    })
    await waitFor(() => expect(download).toBeEnabled())
    expect(
      await screen.findByText(
        /PDF\/A-Prüfung wurde für diesen Export übersprungen/,
      ),
    ).toBeInTheDocument()
    expect(click.mock.contexts[0]).toHaveProperty(
      'download',
      'synthetic-pdfa-ungeprueft.pdf',
    )

    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    const skipSetting = screen.getByRole('checkbox', {
      name: 'PDF/A-3b-Prüfung beim Export überspringen',
    })
    expect(skipSetting).toBeChecked()
    await user.click(skipSetting)
    await user.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(screen.queryByText(/PDF\/A-Prüfung:/)).not.toBeInTheDocument()
    expect(
      JSON.parse(localStorage.getItem('pdf-e-rechnung.settings.v3') ?? '{}'),
    ).toMatchObject({ version: 3, skipPdfaValidation: false })

    await user.click(download)
    await waitFor(() => expect(generator.generate).toHaveBeenCalledTimes(2))
    expect(generator.generate.mock.calls[1]).toHaveLength(2)
    await waitFor(() => expect(download).toBeEnabled())
    const exportError = await screen.findByText(
      /PDF\/A-Prüfung ist in diesem Dienst deaktiviert/,
    )
    expect(exportError).toHaveTextContent(
      'Die Rechnung wurde nicht heruntergeladen',
    )
    expect(click).toHaveBeenCalledTimes(1)
    const closeExportError = screen.getByRole('button', {
      name: 'Fehlermeldung schließen',
    })
    fireEvent.click(closeExportError)
    await waitFor(() =>
      expect(
        screen.queryByText(/PDF\/A-Prüfung ist in diesem Dienst deaktiviert/),
      ).not.toBeInTheDocument(),
    )

    await user.click(download)
    await waitFor(() => expect(generator.generate).toHaveBeenCalledTimes(3))
    await waitFor(() => expect(download).toBeEnabled())
    expect(generator.generate.mock.calls[2]).toHaveLength(2)
    expect(click.mock.contexts[1]).toHaveProperty(
      'download',
      'synthetic-zugferd.pdf',
    )
    expect(
      screen.queryByRole('button', { name: 'Fehlermeldung schließen' }),
    ).not.toBeInTheDocument()

    const disabledCapability = () =>
      Promise.resolve({ kind: 'disabled' } as const)
    rerender(
      <>
        <Toaster />
        <Home generator={generator} loadCapability={disabledCapability} />
      </>,
    )
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await waitFor(() =>
      expect(
        screen.queryByRole('checkbox', {
          name: 'PDF/A-3b-Prüfung beim Export überspringen',
        }),
      ).not.toBeInTheDocument(),
    )
    await user.keyboard('{Escape}')

    await user.click(download)
    await waitFor(() => expect(generator.generate).toHaveBeenCalledTimes(4))
    expect(generator.generate.mock.calls[3]?.[2]).toEqual({
      skipPdfaValidation: true,
    })
    expect(
      JSON.parse(localStorage.getItem('pdf-e-rechnung.settings.v3') ?? '{}'),
    ).toMatchObject({ version: 3, skipPdfaValidation: false })
    await waitFor(() => expect(download).toBeEnabled())
    expect(await screen.findByRole('status')).toHaveTextContent(
      'PDF/A-Prüfung ist in diesem Dienst deaktiviert',
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'nicht auf PDF/A-Konformität geprüft',
    )
    expect(click.mock.contexts[2]).toHaveProperty(
      'download',
      'synthetic-pdfa-ungeprueft.pdf',
    )

    click.mockRestore()
    generator.generate.mockClear()
    fireEvent.change(container.querySelector('#invoice-seller-name')!, {
      target: { value: 'Andere GmbH' },
    })
    expect(download).toBeDisabled()
    await user.click(download)
    expect(generator.generate).not.toHaveBeenCalled()
  }, 20_000)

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
    await user.click(screen.getByRole('button', { name: 'Rechnungsnummern' }))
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
    const storageKey = 'pdf-e-rechnung.settings.v3'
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
    await user.click(screen.getByRole('button', { name: 'Rechnungsnummern' }))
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
    await user.click(screen.getByRole('button', { name: 'Rechnungsnummern' }))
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

  it('hides PDF/A settings only when desktop capability is definitively disabled', async () => {
    const user = userEvent.setup()
    const disabled = () => Promise.resolve({ kind: 'disabled' } as const)
    render(<Home loadCapability={disabled} />)

    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    await waitFor(() =>
      expect(
        screen.queryByRole('checkbox', {
          name: 'PDF/A-3b-Prüfung beim Export überspringen',
        }),
      ).not.toBeInTheDocument(),
    )
  })

  it('keeps PDF/A settings visible when desktop capability is unknown', async () => {
    const user = userEvent.setup()
    const unavailable = () => Promise.reject(new Error('bridge unavailable'))
    render(<Home loadCapability={unavailable} />)

    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    expect(
      await screen.findByRole('checkbox', {
        name: 'PDF/A-3b-Prüfung beim Export überspringen',
      }),
    ).toBeInTheDocument()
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
