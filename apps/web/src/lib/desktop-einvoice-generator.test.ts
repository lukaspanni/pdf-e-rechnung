import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockInvoice } from '@app/invoice-core/mock-invoice'
import { parseVerifiedInvoice } from '@app/invoice-core'
import { createDesktopEInvoiceGenerator } from './desktop-einvoice-generator'
import { EInvoiceGenerationError } from './http-einvoice-generator'

const { invoke, isTauri } = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri }))

describe('desktop e-invoice generator', () => {
  beforeEach(() => invoke.mockReset())

  it('uses the Tauri command and returns its PDF', async () => {
    invoke.mockResolvedValue([0, 200, 37, 80, 68, 70, 45])
    const invoice = parseVerifiedInvoice(mockInvoice)
    await expect(
      createDesktopEInvoiceGenerator().generate(
        new Uint8Array([1, 2]),
        invoice,
      ),
    ).resolves.toEqual(new Uint8Array([37, 80, 68, 70, 45]))
    expect(invoke).toHaveBeenCalledWith('generate_einvoice', {
      pdf: [1, 2],
      invoice: JSON.stringify(invoice),
    })
  })

  it.each([
    undefined,
    [0, 200],
    [0, 200, 37, 80, 68, 70],
    [0, 200, 37, 80, 68, 70, 45, 256],
    [0, 200, 37, 80, 68, 70, 45, '0'],
  ])('rejects invalid IPC success responses', async (response) => {
    invoke.mockResolvedValue(response)
    await expect(
      createDesktopEInvoiceGenerator().generate(
        new Uint8Array([1]),
        parseVerifiedInvoice(mockInvoice),
      ),
    ).rejects.toMatchObject({ code: 'DESKTOP_UNAVAILABLE' })
  })

  it('surfaces startup or termination failure without network fallback', async () => {
    invoke.mockRejectedValue(
      'Der lokale Rechnungsdienst ist nicht verfügbar. Bitte starten Sie die Desktop-App neu.',
    )
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const error: unknown = await createDesktopEInvoiceGenerator()
      .generate(new Uint8Array([1]), parseVerifiedInvoice(mockInvoice))
      .catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(EInvoiceGenerationError)
    if (!(error instanceof EInvoiceGenerationError))
      throw new Error('Missing error')
    expect(error.code).toBe('DESKTOP_UNAVAILABLE')
    expect(error.message).toContain('neu')
    expect(fetcher).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
    invoke.mockReset()
  })

  it('maps structured generation errors', async () => {
    const body = new TextEncoder().encode(
      JSON.stringify({
        error: { code: 'INVALID_INVOICE', message: 'Invalid invoice' },
      }),
    )
    invoke.mockResolvedValue([1, 144, ...body])
    await expect(
      createDesktopEInvoiceGenerator().generate(
        new Uint8Array([1]),
        parseVerifiedInvoice(mockInvoice),
      ),
    ).rejects.toMatchObject({
      code: 'INVALID_INVOICE',
      message: 'Invalid invoice',
    })
  })

  it('shows actionable PDF/A validation details', async () => {
    const body = new TextEncoder().encode(
      JSON.stringify({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'PDF/A invalid.',
          details: ['PDF/A-3b: 6.2.11.4.1'],
        },
      }),
    )
    invoke.mockResolvedValue([1, 166, ...body])
    await expect(
      createDesktopEInvoiceGenerator().generate(
        new Uint8Array([1]),
        parseVerifiedInvoice(mockInvoice),
      ),
    ).rejects.toMatchObject({ message: 'PDF/A invalid. PDF/A-3b: 6.2.11.4.1' })
  })

  it('keeps desktop builds on IPC even without a Tauri bridge', async () => {
    vi.resetModules()
    vi.stubEnv('MODE', 'desktop')
    isTauri.mockReturnValue(false)
    invoke.mockRejectedValue('Bridge unavailable')
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const { eInvoiceGenerator } =
      await import('./configured-einvoice-generator')
    const error: unknown = await eInvoiceGenerator
      .generate(new Uint8Array([1]), parseVerifiedInvoice(mockInvoice))
      .catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(Error)
    expect(invoke).toHaveBeenCalledOnce()
    expect(fetcher).not.toHaveBeenCalled()
    invoke.mockReset()
    isTauri.mockReturnValue(true)
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })
})
