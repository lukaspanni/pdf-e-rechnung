import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import { Home } from './index'
import type { DocumentModel } from '@app/pdf-core'
import type * as Extraction from '@app/invoice-extraction'
import { openAppDatabase } from '@/lib/database'
import { importSelectedRecipients } from '@/lib/recipient-repository'
import { onboardingKey, onboardingVersion } from '@/lib/onboarding'

vi.mock('@app/invoice-extraction', async (original) => ({
  ...(await original<typeof Extraction>()),
  runInvoiceExtraction: vi.fn(),
}))
vi.mock('@/components/pdf-viewer', () => ({
  PdfViewer: ({
    onDocumentLoaded,
  }: {
    onDocumentLoaded: (doc: DocumentModel) => void
  }) => {
    useEffect(() => {
      onDocumentLoaded({ pages: [] })
    }, [onDocumentLoaded])
    return <p>PDF</p>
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

const recipient = {
  id: 'one',
  name: 'Fiktiv GmbH',
  street: 'Musterweg 1',
  postalCode: '12345',
  city: 'Musterstadt',
  countryCode: 'DE',
}
const extraction = async (street: string) => {
  const actual = await vi.importActual<typeof Extraction>(
    '@app/invoice-extraction',
  )
  const result = await actual.runInvoiceExtraction({ pages: [] })
  const draft = createInvoiceDraft()
  for (const key of [
    'name',
    'street',
    'postalCode',
    'city',
    'countryCode',
  ] as const)
    draft.buyer[key] = {
      value: key === 'street' ? street : recipient[key],
      status: 'extracted',
    }
  return { ...result, draft }
}

describe('recipient PDF detection lifecycle', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    const values = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    })
    localStorage.setItem(
      onboardingKey,
      JSON.stringify({ version: onboardingVersion, result: 'completed' }),
    )
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    )
    localStorage.setItem(
      'pdf-e-rechnung.recipient-companies.v1',
      JSON.stringify({ version: 1, recipients: [recipient] }),
    )
    const database = await openAppDatabase()
    await importSelectedRecipients(database, [recipient])
    database.close()
    vi.resetAllMocks()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('compares the extraction snapshot, not edits or selection; reruns update it and retain applied edits', async () => {
    const user = userEvent.setup()
    vi.mocked(runInvoiceExtraction)
      .mockResolvedValueOnce(await extraction('Musterweg 1'))
      .mockResolvedValueOnce(await extraction('Neuweg 2'))
    render(<Home />)
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'one.pdf', { type: 'application/pdf' }),
    )
    expect(await screen.findByText(/Text stimmt überein/)).toBeInTheDocument()
    const street = document.querySelector('#invoice-buyer-street')
    expect(street).toHaveValue('Musterweg 1')
    fireEvent.change(street!, { target: { value: 'Manuell 9' } })
    expect(screen.getByText(/Text stimmt überein/)).toBeInTheDocument()
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    await user.click(screen.getByRole('button', { name: 'Auswahl übernehmen' }))
    expect(street).toHaveValue('Musterweg 1')
    expect(
      screen.getByRole('button', { name: 'ZUGFeRD herunterladen' }),
    ).toBeDisabled()
    await user.click(
      screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
    )
    expect(await screen.findByText(/Abweichend: Straße/)).toBeInTheDocument()
    expect(street).toHaveValue('Musterweg 1')
    expect(
      screen.getByRole('button', { name: 'ZUGFeRD herunterladen' }),
    ).toBeDisabled()
  })

  it('clears prior evidence and selection for a new file and after extraction failure', async () => {
    const user = userEvent.setup()
    vi.mocked(runInvoiceExtraction)
      .mockResolvedValueOnce(await extraction('Musterweg 1'))
      .mockRejectedValueOnce(new Error('synthetic'))
      .mockResolvedValueOnce(await extraction('Neuweg 2'))
    render(<Home />)
    const input = screen.getByLabelText('PDF-Datei')
    await user.upload(
      input,
      new File(['pdf'], 'one.pdf', { type: 'application/pdf' }),
    )
    await screen.findByText(/Text stimmt überein/)
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    await user.click(
      screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
    )
    await screen.findByText(/Die erneute Auswertung ist fehlgeschlagen/)
    expect(
      screen.getByText('PDF-Vergleich derzeit nicht verfügbar.'),
    ).toBeInTheDocument()
    await user.upload(
      input,
      new File(['pdf'], 'two.pdf', { type: 'application/pdf' }),
    )
    await waitFor(() =>
      expect(screen.getByText(/Abweichend: Straße/)).toBeInTheDocument(),
    )
    expect(screen.getByLabelText('Gespeicherter Empfänger')).toHaveValue('')
  })

  it('prevents applying a recipient during a retry and retains country review after it finishes', async () => {
    const user = userEvent.setup()
    const result = await extraction('Musterweg 1')
    result.draft.buyer.countryCode = {
      status: 'missing',
      alternatives: [
        {
          value: 'DE',
          source: {
            page: 1,
            sourceText: 'Deutschland',
            sourceItemIds: ['country'],
          },
        },
        {
          value: 'AT',
          source: {
            page: 1,
            sourceText: 'Österreich',
            sourceItemIds: ['country2'],
          },
        },
      ],
    }
    let finish!: (value: typeof result) => void
    const pending = new Promise<typeof result>((resolve) => {
      finish = resolve
    })
    vi.mocked(runInvoiceExtraction)
      .mockResolvedValueOnce(result)
      .mockReturnValueOnce(pending)
    const { container } = render(<Home />)
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'one.pdf', { type: 'application/pdf' }),
    )
    await screen.findByText(/Vergleich unvollständig/)
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    await user.click(
      screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
    )
    expect(
      screen.getByRole('button', { name: 'Auswahl übernehmen' }),
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'ZUGFeRD herunterladen' }),
    ).toBeDisabled()
    finish(result)
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Auswahl übernehmen' }),
      ).toBeEnabled(),
    )
    await user.click(screen.getByRole('button', { name: 'Auswahl übernehmen' }))
    expect(container.querySelector('#invoice-buyer-countryCode')).toHaveValue(
      'DE',
    )
    expect(
      container.querySelector('#invoice-buyer-countryCode-confirm'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'ZUGFeRD herunterladen' }),
    ).toBeDisabled()
  })
})
