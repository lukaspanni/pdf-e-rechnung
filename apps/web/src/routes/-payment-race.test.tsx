import { createHash, webcrypto } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve as resolvePath } from 'node:path'
import { useEffect } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import { confirmPaymentReview, editDraftField } from '@app/invoice-core'
import { reviewedProfileDraft } from '../../../../packages/invoice-core/test/reviewed-profile-fixture'
import { SAMPLE_PDF_IDENTITY } from '../../../../packages/invoice-core/test/reviewed-payload-fixture'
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
    onDocumentLoaded?: (document: DocumentModel) => void
  }) => {
    useEffect(() => {
      onDocumentLoaded?.({ pages: [] })
    }, [onDocumentLoaded])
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
  ResizableHandle: () => <div role="separator" />,
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function exportableDraft() {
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

describe('payment edits during extraction', () => {
  it.each(['none', 'edit', 'retry'] as const)(
    'handles an in-flight export after change: %s',
    async (change) => {
      const actual = await vi.importActual<typeof InvoiceExtraction>(
        '@app/invoice-extraction',
      )
      const result = await actual.runInvoiceExtraction({ pages: [] })
      result.draft = exportableDraft()
      const pdf = await samplePdf()
      expect(`sha256:${createHash('sha256').update(pdf).digest('hex')}`).toBe(
        result.draft.sourcePdfIdentity,
      )
      vi.mocked(runInvoiceExtraction).mockResolvedValue(result)
      let finish:
        | ((result: { pdf: Uint8Array; pdfaValidation: 'passed' }) => void)
        | undefined
      const generator = {
        generate: vi.fn(
          () =>
            new Promise<{ pdf: Uint8Array; pdfaValidation: 'passed' }>(
              (resolve) => {
                finish = resolve
              },
            ),
        ),
      }
      const createObjectURL = vi.fn(() => 'blob:synthetic')
      const click = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => {})
      vi.stubGlobal(
        'URL',
        Object.assign(class extends URL {}, {
          createObjectURL,
          revokeObjectURL: vi.fn(),
        }),
      )
      const user = userEvent.setup()
      render(<Home generator={generator} />)
      const file = new File([pdf.buffer], 'synthetic.pdf', {
        type: 'application/pdf',
      })
      Object.defineProperty(file, 'arrayBuffer', {
        value: () => Promise.resolve(Uint8Array.from(pdf).buffer),
      })
      await user.upload(screen.getByLabelText('PDF-Datei'), file)
      const download = await screen.findByRole('button', {
        name: 'ZUGFeRD herunterladen',
      })
      await waitFor(() => expect(download).toBeEnabled())
      await user.click(download)
      await waitFor(() => expect(generator.generate).toHaveBeenCalledOnce())
      expect(generator.generate).toHaveBeenCalledWith(
        pdf,
        expect.objectContaining({
          review: expect.objectContaining({
            sourcePdfIdentity: SAMPLE_PDF_IDENTITY,
          }),
        }),
        { skipPdfaValidation: true },
      )
      if (change === 'edit') {
        fireEvent.change(
          screen.getByLabelText('Unbedingter Zahlbetrag laut PDF'),
          {
            target: { value: '356,00' },
          },
        )
      } else if (change === 'retry') {
        await user.click(
          screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
        )
        await waitFor(() =>
          expect(runInvoiceExtraction).toHaveBeenCalledTimes(2),
        )
      }
      await act(() => {
        finish?.({ pdf, pdfaValidation: 'passed' })
      })
      if (change === 'none') {
        expect(createObjectURL).toHaveBeenCalledOnce()
        expect(click).toHaveBeenCalledOnce()
      } else {
        expect(createObjectURL).not.toHaveBeenCalled()
        expect(click).not.toHaveBeenCalled()
      }
    },
  )

  it('blocks export if a retry fails, including confirmations made during it', async () => {
    const actual = await vi.importActual<typeof InvoiceExtraction>(
      '@app/invoice-extraction',
    )
    const result = await actual.runInvoiceExtraction({ pages: [] })
    result.draft = exportableDraft()
    let fail: (() => void) | undefined
    vi.mocked(runInvoiceExtraction)
      .mockResolvedValueOnce(result)
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = () => reject(new Error('Synthetic extraction failure'))
          }),
      )
    const user = userEvent.setup()
    render(<Home />)
    const pdf = await samplePdf()
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File([pdf.buffer], 'synthetic.pdf', { type: 'application/pdf' }),
    )
    const download = await screen.findByRole('button', {
      name: 'ZUGFeRD herunterladen',
    })
    await waitFor(() => expect(download).toBeEnabled())
    expect(
      screen.getByLabelText('Unbedingter Zahlbetrag laut PDF'),
    ).toHaveValue('357,00')
    await user.click(
      screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
    )
    await waitFor(() => expect(fail).toBeDefined())
    expect(download).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Unbedingter Zahlbetrag laut PDF'), {
      target: { value: '356,00' },
    })
    fireEvent.change(screen.getByLabelText('Unbedingter Zahlbetrag laut PDF'), {
      target: { value: '357,00' },
    })
    const paymentBlocker = {
      name: /Zahlung · Unbedingter Zahlbetrag laut PDF: Bruttosumme, Währung/,
    }
    expect(screen.getByRole('button', paymentBlocker)).toBeInTheDocument()
    await user.click(
      screen.getByRole('button', {
        name: 'Brutto, Währung, Zahlbetrag und Zahlungsdaten mit aktueller PDF verglichen',
      }),
    )
    expect(screen.queryByRole('button', paymentBlocker)).not.toBeInTheDocument()
    fail?.()
    await screen.findByText(/Die erneute Auswertung ist fehlgeschlagen/)
    expect(
      screen.getByLabelText('Unbedingter Zahlbetrag laut PDF'),
    ).toHaveValue('357,00')
    expect(download).toBeDisabled()
  })

  it('retains the selected anchor, edited period and manual due date after a pending retry', async () => {
    vi.stubGlobal('crypto', webcrypto)
    const pdf = await samplePdf()
    const values = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    })
    const actual = await vi.importActual<typeof InvoiceExtraction>(
      '@app/invoice-extraction',
    )
    const result = await actual.runInvoiceExtraction({
      sourcePdf: pdf,
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: 'date',
              text: 'Rechnungsdatum 01.01.2026',
              boundingBox: { x: 10, y: 120, width: 150, height: 10 },
            },
            {
              id: 'terms',
              text: 'zahlbar innerhalb 30 Tagen ohne Abzug',
              boundingBox: { x: 10, y: 80, width: 150, height: 10 },
            },
          ],
        },
      ],
    })
    expect(result.draft?.sourcePdfIdentity).toBe(SAMPLE_PDF_IDENTITY)
    result.draft!.grossTotalMinor = { value: 35700, status: 'user-confirmed' }
    let finish: ((value: typeof result) => void) | undefined
    vi.mocked(runInvoiceExtraction)
      .mockResolvedValueOnce(result)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
    const user = userEvent.setup()
    const { container } = render(<Home />)
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File([pdf.buffer], 'synthetic.pdf', { type: 'application/pdf' }),
    )
    await screen.findByLabelText('Beginn der Nettofälligkeit')
    const confirmDate = container.querySelector<HTMLButtonElement>(
      '#invoice-issueDate-confirm',
    )
    if (!confirmDate) throw new Error('Expected invoice date confirmation')
    await user.click(confirmDate)
    await user.click(
      screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
    )
    await waitFor(() => expect(finish).toBeDefined())
    await user.selectOptions(
      screen.getByLabelText('Beginn der Nettofälligkeit'),
      'invoice-date',
    )
    fireEvent.change(screen.getByLabelText('Nettofälligkeit Kalendertage'), {
      target: { value: '31' },
    })
    fireEvent.change(screen.getByLabelText('Fällig am'), {
      target: { value: '2026-04-15' },
    })
    fireEvent.change(screen.getByLabelText('Unbedingter Zahlbetrag laut PDF'), {
      target: { value: '357,00' },
    })
    await user.click(
      screen.getByRole('button', {
        name: 'Brutto, Währung, Zahlbetrag und Zahlungsdaten mit aktueller PDF verglichen',
      }),
    )
    finish?.(result)
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
      ).toBeEnabled(),
    )
    expect(screen.getByLabelText('Beginn der Nettofälligkeit')).toHaveValue(
      'invoice-date',
    )
    expect(screen.getByLabelText('Nettofälligkeit Beginn am')).toHaveValue(
      '2026-01-01',
    )
    expect(screen.getByLabelText('Nettofälligkeit Kalendertage')).toHaveValue(
      31,
    )
    expect(screen.getByLabelText('Fällig am')).toHaveValue('2026-04-15')
    expect(
      screen.getByLabelText('Unbedingter Zahlbetrag laut PDF'),
    ).toHaveValue('357,00')
    expect(
      screen.getByRole('button', {
        name: /Zahlung · Unbedingter Zahlbetrag laut PDF: Bruttosumme, Währung/,
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Nettofälligkeit und Beginn bestätigen',
      }),
    ).toBeEnabled()
    expect(
      screen.getAllByText('Frist oder Beginn widerspricht dem Zahlungstext')
        .length,
    ).toBeGreaterThan(0)
    expect(
      screen.queryByText(/Vorschlag Nettofälligkeit/),
    ).not.toBeInTheDocument()
  })
})
vi.mock('@/components/onboarding', () => ({ Onboarding: () => null }))
