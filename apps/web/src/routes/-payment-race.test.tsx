import { useEffect } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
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

afterEach(() => vi.unstubAllGlobals())

describe('payment edits during extraction', () => {
  it('clears confirmations made during a retry even if that retry fails', async () => {
    const actual = await vi.importActual<typeof InvoiceExtraction>(
      '@app/invoice-extraction',
    )
    const result = await actual.runInvoiceExtraction({ pages: [] })
    result.draft!.grossTotalMinor = { value: 35700, status: 'user-confirmed' }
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
    await user.upload(
      screen.getByLabelText('PDF-Datei'),
      new File(['pdf'], 'synthetic.pdf', { type: 'application/pdf' }),
    )
    await screen.findByLabelText('Unbedingter Zahlbetrag laut PDF')
    await user.click(
      screen.getByRole('button', { name: 'Erkennung erneut ausführen' }),
    )
    await waitFor(() => expect(fail).toBeDefined())
    fireEvent.change(screen.getByLabelText('Unbedingter Zahlbetrag laut PDF'), {
      target: { value: '357,00' },
    })
    await user.click(
      screen.getByRole('button', {
        name: 'Brutto, Währung, Zahlbetrag und Zahlungsdaten mit aktueller PDF verglichen',
      }),
    )
    fail?.()
    await screen.findByText(/Die erneute Auswertung ist fehlgeschlagen/)
    expect(
      screen.getByLabelText('Unbedingter Zahlbetrag laut PDF'),
    ).toHaveValue('357,00')
    expect(
      screen.getByRole('button', {
        name: /Zahlung · Unbedingter Zahlbetrag laut PDF: Brutto, Währung/,
      }),
    ).toBeInTheDocument()
  })

  it('retains the selected anchor, edited period and manual due date after a pending retry', async () => {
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
      new File(['pdf'], 'synthetic.pdf', { type: 'application/pdf' }),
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
        name: /Zahlung · Unbedingter Zahlbetrag laut PDF: Brutto, Währung/,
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
