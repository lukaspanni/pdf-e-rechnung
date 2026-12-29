import { useEffect } from 'react'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import { Home } from './index'
import type * as InvoiceExtraction from '@app/invoice-extraction'
import type { DocumentModel } from '@app/pdf-core'

vi.mock('@app/invoice-extraction', async (importOriginal) => {
  const actual = await importOriginal<typeof InvoiceExtraction>()
  return { ...actual, runInvoiceExtraction: vi.fn(actual.runInvoiceExtraction) }
})
vi.mock('@/components/pdf-viewer', () => ({
  PdfViewer: ({
    onDocumentLoaded,
  }: {
    onDocumentLoaded: (document: DocumentModel) => void
  }) => {
    useEffect(() => onDocumentLoaded({ pages: [] }), [onDocumentLoaded])
    return <p>Synthetic PDF</p>
  },
}))
vi.mock('@/components/ui/resizable', () => ({
  ResizablePanelGroup: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  ResizablePanel: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  ResizableHandle: () => <div />,
}))

async function extractionResult() {
  const actual = await vi.importActual<typeof InvoiceExtraction>(
    '@app/invoice-extraction',
  )
  const result = await actual.runInvoiceExtraction({ pages: [] })
  const draft = createInvoiceDraft()
  draft.documentIdentity = 'doc'
  draft.lines = [
    {
      occurrence: { page: 1, sourceItemIds: ['line'] },
      description: {
        value: 'Example',
        status: 'extracted',
        source: { page: 1, sourceText: 'Example', sourceItemIds: ['line'] },
      },
      quantity: { value: 1, status: 'extracted' },
      unitCode: { status: 'missing' },
      unitPriceMinor: { value: 100, status: 'extracted' },
      netAmountMinor: { value: 100, status: 'extracted' },
      vatRateBasisPoints: { status: 'missing' },
    },
  ]
  return { ...result, draft }
}

beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.mocked(runInvoiceExtraction).mockReset()
})

describe('invoice defaults in the workspace', () => {
  it('keeps the original suggested local date on retry and takes a fresh date for a new file', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 0, 1, 23, 59))
    vi.mocked(runInvoiceExtraction).mockResolvedValue(await extractionResult())
    const user = userEvent.setup()
    render(<Home />)
    const input = screen.getByLabelText('PDF-Datei')
    await user.upload(
      input,
      new File(['one'], 'one.pdf', { type: 'application/pdf' }),
    )
    expect(await screen.findByLabelText('Rechnungsdatum')).toHaveValue(
      '2026-01-01',
    )
    vi.setSystemTime(new Date(2026, 0, 2, 0, 1))
    await user.click(
      screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
    )
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
      ).toBeEnabled(),
    )
    expect(screen.getByLabelText('Rechnungsdatum')).toHaveValue('2026-01-01')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await user.upload(
      input,
      new File(['two'], 'two.pdf', { type: 'application/pdf' }),
    )
    expect(confirm).toHaveBeenCalledOnce()
    await waitFor(() =>
      expect(screen.getByLabelText('Rechnungsdatum')).toHaveValue('2026-01-02'),
    )
  })

  it('shows reviewable defaults, adds them to manual lines, and changes only untouched suggestions', async () => {
    vi.mocked(runInvoiceExtraction).mockResolvedValue(await extractionResult())
    const user = userEvent.setup()
    const { container } = render(<Home />)
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'one.pdf', { type: 'application/pdf' }),
    )
    expect(await screen.findByLabelText('Einheit 1')).toHaveValue('C62')
    expect(screen.getByLabelText('Umsatzsteuersatz 1')).toHaveValue('19')
    expect(screen.getByText('Lokales Datum · prüfen')).toBeInTheDocument()
    expect(screen.getAllByText('Einstellungen · prüfen')).toHaveLength(4)
    expect(container.querySelector('#invoice-seller-countryCode')).toHaveValue(
      'DE',
    )
    expect(container.querySelector('#invoice-buyer-countryCode')).toHaveValue(
      'DE',
    )
    expect(
      screen.getByRole('button', { name: 'ZUGFeRD herunterladen' }),
    ).toBeDisabled()
    await user.click(
      screen.getByRole('button', { name: /Position hinzufügen/ }),
    )
    expect(screen.getByLabelText('Einheit 2')).toHaveValue('C62')
    expect(screen.getByLabelText('Umsatzsteuersatz 2')).toHaveValue('19')
    const confirm = container.querySelector<HTMLButtonElement>(
      '#invoice-lines-0-unitCode-confirm',
    )
    if (!confirm) throw new Error('Missing unit confirmation')
    await user.click(confirm)
    fireEvent.change(screen.getByLabelText('Umsatzsteuersatz 1'), {
      target: { value: '' },
    })
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Einheit (Code)'), {
      target: { value: 'KGM' },
    })
    fireEvent.change(within(dialog).getByLabelText('Umsatzsteuersatz (%)'), {
      target: { value: '' },
    })
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    expect(screen.getByLabelText('Einheit 1')).toHaveValue('C62')
    expect(screen.getByLabelText('Umsatzsteuersatz 1')).toHaveValue('')
    expect(screen.getByLabelText('Einheit 2')).toHaveValue('KGM')
    expect(screen.getByLabelText('Umsatzsteuersatz 2')).toHaveValue('')
  })

  it('uses the newest settings when an extraction finishes and keeps reviewer edits made during a retry', async () => {
    const result = await extractionResult()
    let finish: ((value: typeof result) => void) | undefined
    vi.mocked(runInvoiceExtraction).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const user = userEvent.setup()
    render(<Home />)
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'one.pdf', { type: 'application/pdf' }),
    )
    await waitFor(() => expect(finish).toBeDefined())
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    let dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Einheit (Code)'), {
      target: { value: 'KGM' },
    })
    fireEvent.change(within(dialog).getByLabelText('Umsatzsteuersatz (%)'), {
      target: { value: '7' },
    })
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    await act(() => finish?.(result))
    expect(await screen.findByLabelText('Einheit 1')).toHaveValue('KGM')
    expect(screen.getByLabelText('Umsatzsteuersatz 1')).toHaveValue('7')
    finish = undefined
    vi.mocked(runInvoiceExtraction).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    await user.click(
      screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
    )
    await waitFor(() => expect(finish).toBeDefined())
    fireEvent.change(screen.getByLabelText('Einheit 1'), {
      target: { value: '' },
    })
    fireEvent.change(screen.getByLabelText('Rechnungsdatum'), {
      target: { value: '' },
    })
    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Umsatzsteuersatz (%)'), {
      target: { value: '19' },
    })
    await user.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    await act(() => finish?.(result))
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
      ).toBeEnabled(),
    )
    expect(screen.getByLabelText('Einheit 1')).toHaveValue('')
    expect(screen.getByLabelText('Rechnungsdatum')).toHaveValue('')
    expect(screen.getByLabelText('Umsatzsteuersatz 1')).toHaveValue('19')
  })
})
vi.mock('@/components/onboarding', () => ({ Onboarding: () => null }))
