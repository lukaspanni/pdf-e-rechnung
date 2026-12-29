import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Home } from './index'
import type { DocumentModel } from '@app/pdf-core'
import type { PdfaCapability } from '@/lib/pdfa-capability'
import type { ReactNode } from 'react'

const viewerCallbacks = vi.hoisted(() => ({
  loads: [] as Array<(document: DocumentModel) => void>,
}))

vi.mock('@/components/pdf-viewer', () => ({
  PdfViewer: ({
    onDocumentLoaded,
  }: {
    onDocumentLoaded?: (document: DocumentModel) => void
  }) => {
    useEffect(() => {
      if (onDocumentLoaded) viewerCallbacks.loads.push(onDocumentLoaded)
      onDocumentLoaded?.({
        pages: [
          {
            number: 1,
            textItems: [{ id: 'invoice-number', text: 'EW-2026-071' }],
          },
        ],
      })
    }, [onDocumentLoaded])
    return <p>PDF content</p>
  },
}))

vi.mock('@/components/ui/resizable', () => ({
  ResizablePanelGroup: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  ResizablePanel: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  ResizableHandle: () => <div role="separator" />,
}))

const settingsKey = 'pdf-e-rechnung.settings.v3'
const initialSettings = {
  version: 3,
  invoiceNumberPatterns: ['INV-\\d+'],
  sellerProfile: {
    iban: 'DE89370400440532013000',
    bic: 'COBADEFFXXX',
  },
  skipPdfaValidation: false,
  lineDefaults: { unitCode: 'C62', vatRateBasisPoints: 1900 },
}

function makeStorage({ failWrites = false }: { failWrites?: boolean } = {}) {
  const values = new Map<string, string>([
    [settingsKey, JSON.stringify(initialSettings)],
  ])
  const writes: Array<[string, string]> = []
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (failWrites) throw new Error('storage failure')
      writes.push([key, value])
      values.set(key, value)
    },
    removeItem: (key: string) => values.delete(key),
  }
  return { values, writes, storage }
}

async function openDraft(user: ReturnType<typeof userEvent.setup>) {
  render(
    <Home
      loadCapability={() => Promise.resolve<PdfaCapability>({ kind: 'web' })}
    />,
  )
  await user.upload(
    screen.getByLabelText('PDF-Datei'),
    new File(['pdf'], 'synthetic.pdf', { type: 'application/pdf' }),
  )
  await screen.findByLabelText('Rechnungsnummer')
}

function fillSellerFields() {
  fireEvent.change(document.querySelector('#invoice-seller-name')!, {
    target: { value: 'Manuell erfasste GmbH' },
  })
  fireEvent.change(document.querySelector('#invoice-seller-street')!, {
    target: { value: 'Beispielweg 5' },
  })
  fireEvent.change(document.querySelector('#invoice-seller-postalCode')!, {
    target: { value: '54321' },
  })
  fireEvent.change(document.querySelector('#invoice-seller-city')!, {
    target: { value: 'Beispielstadt' },
  })
  fireEvent.change(document.querySelector('#invoice-seller-countryCode')!, {
    target: { value: 'AT' },
  })
}

describe('Home seller profile persistence', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (_name: string, callback: () => unknown) =>
          Promise.resolve().then(callback),
      },
    })
    viewerCallbacks.loads.length = 0
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(navigator, 'locks')
  })

  it('reconfirms a persisted-profile change, then writes only the seller profile while preserving latest settings and bank details', async () => {
    const user = userEvent.setup()
    const { values, writes, storage } = makeStorage()
    vi.stubGlobal('localStorage', storage)
    await openDraft(user)
    fillSellerFields()

    await user.click(
      screen.getByRole('button', {
        name: 'Als Standard-Rechnungssteller speichern',
      }),
    )
    expect(
      screen.getByRole('region', {
        name: 'Vorschau zum gespeicherten Rechnungsstellerprofil',
      }),
    ).toBeInTheDocument()

    values.set(
      settingsKey,
      JSON.stringify({
        ...initialSettings,
        invoiceNumberPatterns: ['CURRENT-\\d+'],
        sellerProfile: {
          name: 'Parallel gespeicherte GmbH',
          vatId: 'DE987654321',
          iban: initialSettings.sellerProfile.iban,
          bic: initialSettings.sellerProfile.bic,
        },
      }),
    )
    await user.click(
      screen.getByRole('button', { name: 'Zusammenführen und speichern' }),
    )

    const refreshedPreview = screen.getByRole('region', {
      name: 'Vorschau zum gespeicherten Rechnungsstellerprofil',
    })
    expect(refreshedPreview).toHaveTextContent('Parallel gespeicherte GmbH')
    expect(writes).toHaveLength(0)
    expect(
      screen.queryByText('Standard-Rechnungssteller gespeichert.'),
    ).not.toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Zusammenführen und speichern' }),
    )
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Standard-Rechnungssteller gespeichert.',
      ),
    )

    expect(writes).toHaveLength(1)
    const saved = JSON.parse(values.get(settingsKey) ?? '{}')
    expect(saved).toMatchObject({
      version: 3,
      invoiceNumberPatterns: ['CURRENT-\\d+'],
      skipPdfaValidation: false,
      lineDefaults: { unitCode: 'C62', vatRateBasisPoints: 1900 },
      sellerProfile: {
        name: 'Manuell erfasste GmbH',
        street: 'Beispielweg 5',
        postalCode: '54321',
        city: 'Beispielstadt',
        countryCode: 'AT',
        vatId: 'DE987654321',
        iban: initialSettings.sellerProfile.iban,
        bic: initialSettings.sellerProfile.bic,
      },
    })
  })

  it('does not claim success or update in-memory profile when storage fails', async () => {
    const user = userEvent.setup()
    const { values, storage } = makeStorage({ failWrites: true })
    vi.stubGlobal('localStorage', storage)
    await openDraft(user)
    fillSellerFields()

    await user.click(
      screen.getByRole('button', {
        name: 'Als Standard-Rechnungssteller speichern',
      }),
    )
    await user.click(
      screen.getByRole('button', { name: 'Zusammenführen und speichern' }),
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Einstellungen sind nicht dauerhaft verfügbar.',
    )
    expect(
      screen.queryByText('Standard-Rechnungssteller gespeichert.'),
    ).not.toBeInTheDocument()
    expect(JSON.parse(values.get(settingsKey) ?? '{}')).toMatchObject({
      sellerProfile: initialSettings.sellerProfile,
    })

    await user.click(
      screen.getByRole('button', { name: 'Einstellungen öffnen' }),
    )
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByLabelText('Name')).toHaveValue('')
  })
})
vi.mock('@/components/onboarding', () => ({ Onboarding: () => null }))
