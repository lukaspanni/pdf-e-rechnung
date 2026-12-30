import { webcrypto } from 'node:crypto'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEffect } from 'react'
import { createInvoiceDraft, sourcePdfIdentity } from '@app/invoice-core'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import { Home } from './index'
import type * as InvoiceExtraction from '@app/invoice-extraction'
import type { DocumentModel } from '@app/pdf-core'
import { saveExtractionSettings } from '@/lib/extraction-settings'
import { inspectLocalDraftSlot, saveLocalDraft } from '@/lib/local-draft'

vi.mock('@app/invoice-extraction', async (importOriginal) => {
  const actual = await importOriginal<typeof InvoiceExtraction>()
  return { ...actual, runInvoiceExtraction: vi.fn(actual.runInvoiceExtraction) }
})
vi.mock('@/components/onboarding', () => ({ Onboarding: () => null }))
vi.mock('@/components/pdf-viewer', () => ({
  PdfViewer: ({
    onDocumentLoaded,
  }: {
    onDocumentLoaded: (document: DocumentModel) => void
  }) => {
    useEffect(() => onDocumentLoaded({ pages: [] }), [onDocumentLoaded])
    return <div>PDF content</div>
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

describe('review recovery integration', () => {
  beforeEach(() => {
    const values = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    })
    vi.stubGlobal('crypto', webcrypto)
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (_name: string, callback: () => unknown) =>
          Promise.resolve(callback()),
      },
    })
    expect(
      saveExtractionSettings({
        invoiceNumberPatterns: [],
        localDraftEnabled: true,
      }),
    ).toBeNull()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('does not replace edits when a recovery read finishes after an extraction retry', async () => {
    const bytes = new TextEncoder().encode('%PDF-recovery')
    const identity = await sourcePdfIdentity(bytes)
    if (!identity) throw new Error('Web Crypto unavailable')
    const saved = createInvoiceDraft()
    saved.documentIdentity = identity
    saved.sourcePdfIdentity = identity
    saved.number = { status: 'user-edited', value: 'SAVED' }
    const slot = inspectLocalDraftSlot(localStorage)
    if (slot.kind !== 'ok') throw new Error('Storage unavailable')
    expect(
      (
        await saveLocalDraft({
          storage: localStorage,
          enabled: true,
          pdf: bytes,
          draft: saved,
          expectedSnapshot: slot.value,
        })
      ).kind,
    ).toBe('ok')

    const extracted = createInvoiceDraft()
    extracted.documentIdentity = identity
    extracted.sourcePdfIdentity = identity
    extracted.number = { status: 'uncertain', value: 'EXTRACTED' }
    const actual = await vi.importActual<typeof InvoiceExtraction>(
      '@app/invoice-extraction',
    )
    const result = await actual.runInvoiceExtraction({ pages: [] })
    vi.mocked(runInvoiceExtraction).mockResolvedValue({
      ...result,
      draft: extracted,
    })
    const reads: Array<(value: ArrayBuffer) => void> = []
    const file = new File([bytes], 'invoice.pdf', { type: 'application/pdf' })
    Object.defineProperty(file, 'arrayBuffer', {
      value: () => new Promise<ArrayBuffer>((resolve) => reads.push(resolve)),
    })
    render(<Home />)
    fireEvent.change(screen.getByLabelText('PDF-Datei'), {
      target: { files: [file] },
    })
    await screen.findByDisplayValue('EXTRACTED')
    await waitFor(() => expect(reads.length).toBeGreaterThan(0))
    const oldReads = [...reads]

    fireEvent.click(
      screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
    )
    await waitFor(() => expect(reads.length).toBeGreaterThan(oldReads.length))
    fireEvent.change(screen.getByLabelText('Rechnungsnummer'), {
      target: { value: 'CURRENT' },
    })
    await act(() => {
      for (const resolve of oldReads) resolve(bytes.buffer)
      return Promise.resolve()
    })
    expect(screen.getByLabelText('Rechnungsnummer')).toHaveValue('CURRENT')
    expect(
      screen.queryByRole('region', {
        name: 'Lokalen Entwurf wiederherstellen',
      }),
    ).toBeNull()
    await act(() => {
      for (const resolve of reads.slice(oldReads.length)) resolve(bytes.buffer)
      return Promise.resolve()
    })
    const restore = await screen.findByRole('button', {
      name: 'Wiederherstellen',
    })
    expect(screen.getByLabelText('Rechnungsnummer')).toHaveValue('CURRENT')
    vi.mocked(runInvoiceExtraction).mockImplementationOnce(
      () => new Promise(() => {}),
    )
    act(() => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
      )
      fireEvent.click(restore)
    })
    expect(screen.getByLabelText('Rechnungsnummer')).toHaveValue('CURRENT')
  })
})
