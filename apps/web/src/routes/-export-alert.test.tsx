import { readFile } from 'node:fs/promises'
import { resolve as resolvePath } from 'node:path'
import { useEffect } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import { confirmPaymentReview, editDraftField } from '@app/invoice-core'
import { reviewedProfileDraft } from '../../../../packages/invoice-core/test/reviewed-profile-fixture'
import { Home } from './index'
import type { InvoiceDraft } from '@app/invoice-core'
import type * as InvoiceExtraction from '@app/invoice-extraction'
import type { DocumentModel } from '@app/pdf-core'
import type { EInvoiceGenerator } from '@/lib/einvoice-generator'
import { EInvoiceGenerationError } from '@/lib/http-einvoice-generator'
import { Toaster } from '@/components/ui/sonner'

vi.mock('@app/invoice-extraction', async (importOriginal) => {
  const actual = await importOriginal<typeof InvoiceExtraction>()
  return { ...actual, runInvoiceExtraction: vi.fn(actual.runInvoiceExtraction) }
})

vi.mock('@/components/pdf-viewer', () => ({
  PdfViewer: ({
    onDocumentLoaded,
  }: {
    onDocumentLoaded?: (document: DocumentModel) => void
  }) => {
    useEffect(() => onDocumentLoaded?.({ pages: [] }), [onDocumentLoaded])
    return <p>PDF fixture</p>
  },
}))

vi.mock('@/components/invoice-editor', () => ({
  InvoiceEditor: (props: Record<string, unknown>) => {
    const alert = props['exportAlert']
    const message =
      alert &&
      typeof alert === 'object' &&
      'message' in alert &&
      typeof alert.message === 'string'
        ? alert.message
        : null
    const kind =
      alert && typeof alert === 'object' && 'kind' in alert
        ? alert.kind
        : undefined
    const onGenerate = props['onGenerate']
    const onChange = props['onChange']
    const draft = props['draft']
    return (
      <aside aria-label="Export test panel">
        <button
          type="button"
          disabled={
            props['canGenerate'] !== true || props['generating'] === true
          }
          onClick={() => {
            if (typeof onGenerate === 'function') onGenerate()
          }}
        >
          {props['generating'] === true
            ? 'Rechnung wird erstellt …'
            : 'ZUGFeRD herunterladen'}
        </button>
        <button
          type="button"
          onClick={() => {
            if (typeof onChange === 'function') onChange(draft)
          }}
        >
          Rechnung ändern
        </button>
        {message && (
          <p role="alert" data-kind={kind}>
            {message}
          </p>
        )}
      </aside>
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

const loadUnknownCapability = () =>
  Promise.resolve({ kind: 'unknown' } as const)

function exportableDraft(): InvoiceDraft {
  const draft = reviewedProfileDraft()
  for (const field of Object.values(draft.seller)) {
    delete field.origin
    delete field.profileValue
  }
  draft.payment.iban = {
    value: draft.payment.iban.value!,
    status: 'user-confirmed',
  }
  draft.payment.bic = {
    value: draft.payment.bic!.value!,
    status: 'user-confirmed',
  }
  draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
  return confirmPaymentReview(draft)
}

async function samplePdf() {
  return Uint8Array.from(
    await readFile(
      resolvePath(process.cwd(), '../../test-data/sample-invoice.pdf'),
    ),
  )
}

async function readyToExport(generator: EInvoiceGenerator) {
  const actual = await vi.importActual<typeof InvoiceExtraction>(
    '@app/invoice-extraction',
  )
  const result = await actual.runInvoiceExtraction({ pages: [] })
  result.draft = exportableDraft()
  vi.mocked(runInvoiceExtraction).mockResolvedValue({ ...result })
  const pdf = await samplePdf()
  const user = userEvent.setup()
  render(<Toaster />)
  const { unmount } = render(
    <Home generator={generator} loadCapability={loadUnknownCapability} />,
  )
  await user.upload(
    screen.getByLabelText('PDF-Datei'),
    new File([pdf.buffer], 'sample-invoice.pdf', { type: 'application/pdf' }),
  )
  const download = await screen.findByRole('button', {
    name: 'ZUGFeRD herunterladen',
  })
  await waitFor(() => expect(download).toBeEnabled())
  return { download, user, pdf, unmount }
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
  vi.clearAllMocks()
})

describe('export alerts in the route', () => {
  it.each([
    [
      'network failure',
      new EInvoiceGenerationError(
        'Keine Antwort vom Rechnungsdienst. Prüfen Sie Ihre Verbindung und ob der Dienst erreichbar ist.',
        undefined,
        { kind: 'transport' },
      ),
      'Keine Antwort vom Rechnungsdienst.',
    ],
    [
      'structured HTTP 422',
      new EInvoiceGenerationError(
        'Generated invoice failed EN 16931 validation. PDF/A-3b: 6.2.11.4.1',
        'VALIDATION_FAILED',
        { kind: 'http', status: 422 },
      ),
      'Generated invoice failed EN 16931 validation. PDF/A-3b: 6.2.11.4.1',
    ],
    [
      'unreadable HTTP 422',
      new EInvoiceGenerationError(
        'Der Dienst hat keine lesbaren Validierungsdetails zurückgegeben.',
        undefined,
        { kind: 'http', status: 422 },
      ),
      'keine lesbaren Validierungsdetails',
    ],
    [
      'unreadable HTTP 502',
      new EInvoiceGenerationError(
        'Der Rechnungsdienst antwortete mit HTTP 502, aber ohne lesbare Fehlerdetails. Prüfen Sie den Dienststatus und versuchen Sie es erneut.',
        undefined,
        { kind: 'http', status: 502 },
      ),
      'HTTP 502',
    ],
  ])(
    'shows and lets the user dismiss the actionable %s toast',
    async (_label, error, text) => {
      const generator = {
        generate: vi
          .fn<EInvoiceGenerator['generate']>()
          .mockRejectedValue(error),
      }
      const { download, user } = await readyToExport(generator)
      await user.click(download)

      const toastMessage = await screen.findByText(text, { exact: false })
      expect(toastMessage).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Fehlermeldung schließen' }),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'ZUGFeRD herunterladen' }),
      ).toBeEnabled()
      fireEvent.click(
        screen.getByRole('button', { name: 'Fehlermeldung schließen' }),
      )
      await waitFor(() =>
        expect(
          screen.queryByText(text, { exact: false }),
        ).not.toBeInTheDocument(),
      )
    },
  )

  it('dismisses an existing export toast when the invoice changes', async () => {
    const message = 'Keine Antwort vom Rechnungsdienst.'
    const generator = {
      generate: vi.fn<EInvoiceGenerator['generate']>().mockRejectedValue(
        new EInvoiceGenerationError(message, undefined, {
          kind: 'transport',
        }),
      ),
    }
    const { download, user } = await readyToExport(generator)
    await user.click(download)
    await screen.findByText(message, { exact: false })

    await user.click(screen.getByRole('button', { name: 'Rechnung ändern' }))

    await waitFor(() =>
      expect(
        screen.queryByText(message, { exact: false }),
      ).not.toBeInTheDocument(),
    )
  })

  it.each(['rejection', 'success'] as const)(
    'ignores a pending export %s after the route unmounts',
    async (outcome) => {
      let resolve:
        | ((value: { pdf: Uint8Array; pdfaValidation: 'passed' }) => void)
        | undefined
      let reject: ((reason: unknown) => void) | undefined
      const generator = {
        generate: vi.fn<EInvoiceGenerator['generate']>(
          () =>
            new Promise<{ pdf: Uint8Array; pdfaValidation: 'passed' }>(
              (resolvePromise, rejectPromise) => {
                resolve = resolvePromise
                reject = rejectPromise
              },
            ),
        ),
      }
      const createObjectURL = vi.fn(() => 'blob:unmounted-export')
      vi.stubGlobal(
        'URL',
        Object.assign(class extends URL {}, {
          createObjectURL,
          revokeObjectURL: vi.fn(),
        }),
      )
      const downloadClick = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => {})
      const { download, user, pdf, unmount } = await readyToExport(generator)

      await user.click(download)
      await waitFor(() => expect(generator.generate).toHaveBeenCalledOnce())
      unmount()

      await act(async () => {
        if (outcome === 'success') resolve?.({ pdf, pdfaValidation: 'passed' })
        else reject?.(new Error('stale failure after unmount'))
        await Promise.resolve()
      })

      expect(
        screen.queryByText('stale failure after unmount'),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Fehlermeldung schließen' }),
      ).not.toBeInTheDocument()
      expect(createObjectURL).not.toHaveBeenCalled()
      expect(downloadClick).not.toHaveBeenCalled()
    },
  )

  it('ignores a stale rejection after an invoice update', async () => {
    let reject: ((reason: unknown) => void) | undefined
    const generator = {
      generate: vi.fn<EInvoiceGenerator['generate']>(
        () =>
          new Promise<{ pdf: Uint8Array; pdfaValidation: 'passed' }>(
            (_resolve, rejectPromise) => {
              reject = rejectPromise
            },
          ),
      ),
    }
    const { download, user } = await readyToExport(generator)
    await user.click(download)
    await waitFor(() => expect(generator.generate).toHaveBeenCalledOnce())
    expect(download).toHaveTextContent('Rechnung wird erstellt')

    await user.click(screen.getByRole('button', { name: 'Rechnung ändern' }))
    await waitFor(() => expect(download).toBeEnabled())
    await act(async () => {
      reject?.(new Error('stale private failure'))
      await Promise.resolve()
    })

    expect(screen.queryByText('stale private failure')).not.toBeInTheDocument()
    expect(download).toBeEnabled()
  })

  it.each(['settings save', 'file replacement'] as const)(
    'ignores a stale rejection after %s',
    async (change) => {
      let reject: ((reason: unknown) => void) | undefined
      const generator = {
        generate: vi.fn<EInvoiceGenerator['generate']>(
          () =>
            new Promise<{ pdf: Uint8Array; pdfaValidation: 'passed' }>(
              (_resolve, rejectPromise) => {
                reject = rejectPromise
              },
            ),
        ),
      }
      const { download, user, pdf } = await readyToExport(generator)
      await user.click(download)
      await waitFor(() => expect(generator.generate).toHaveBeenCalledOnce())
      let latestDownload = download

      if (change === 'settings save') {
        await user.click(
          screen.getByRole('button', { name: 'Einstellungen öffnen' }),
        )
        await user.click(
          screen.getByRole('checkbox', {
            name: 'PDF/A-3b-Prüfung beim Export überspringen',
          }),
        )
        await user.click(screen.getByRole('button', { name: 'Speichern' }))
      } else {
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
        await user.upload(
          screen.getByLabelText('PDF-Datei'),
          new File([pdf.buffer], 'replacement.pdf', {
            type: 'application/pdf',
          }),
        )
        expect(confirm).toHaveBeenCalledOnce()
        latestDownload = await screen.findByRole('button', {
          name: 'ZUGFeRD herunterladen',
        })
      }
      await waitFor(() => expect(latestDownload).toBeEnabled())
      await act(async () => {
        reject?.(new Error('stale private failure'))
        await Promise.resolve()
      })

      expect(
        screen.queryByText('stale private failure'),
      ).not.toBeInTheDocument()
      expect(latestDownload).toBeEnabled()
    },
  )

  it('does not let an old finally clear a newer export in progress', async () => {
    const pending: Array<{
      resolve: (value: { pdf: Uint8Array; pdfaValidation: 'passed' }) => void
      reject: (reason: unknown) => void
    }> = []
    const generator = {
      generate: vi.fn<EInvoiceGenerator['generate']>(
        () =>
          new Promise<{ pdf: Uint8Array; pdfaValidation: 'passed' }>(
            (resolve, reject) => pending.push({ resolve, reject }),
          ),
      ),
    }
    const createObjectURL = vi.fn(() => 'blob:export-test')
    vi.stubGlobal(
      'URL',
      Object.assign(class extends URL {}, {
        createObjectURL,
        revokeObjectURL: vi.fn(),
      }),
    )
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const { download, user, pdf } = await readyToExport(generator)

    await user.click(download)
    await waitFor(() => expect(pending).toHaveLength(1))
    await user.click(screen.getByRole('button', { name: 'Rechnung ändern' }))
    await waitFor(() => expect(download).toBeEnabled())
    await user.click(download)
    await waitFor(() => expect(pending).toHaveLength(2))
    expect(download).toHaveTextContent('Rechnung wird erstellt')

    await act(async () => {
      pending[0]?.reject(new Error('stale private failure'))
      await Promise.resolve()
    })
    expect(download).toBeDisabled()
    expect(download).toHaveTextContent('Rechnung wird erstellt')
    expect(screen.queryByText('stale private failure')).not.toBeInTheDocument()

    await act(async () => {
      pending[1]?.resolve({ pdf, pdfaValidation: 'passed' })
      await Promise.resolve()
    })
    await waitFor(() => expect(download).toBeEnabled())
    expect(createObjectURL).toHaveBeenCalledOnce()
    expect(screen.queryByText('stale private failure')).not.toBeInTheDocument()
  })
})
vi.mock('@/components/onboarding', () => ({ Onboarding: () => null }))
