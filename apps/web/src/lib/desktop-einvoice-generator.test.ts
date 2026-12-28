import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reviewedProfileInvoice } from '../../../../packages/invoice-core/test/reviewed-profile-fixture'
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
    invoke.mockResolvedValue([
      0,
      200,
      ...new TextEncoder().encode('EINV2\n'),
      1,
      37,
      80,
      68,
      70,
      45,
    ])
    const invoice = reviewedProfileInvoice()
    await expect(
      createDesktopEInvoiceGenerator().generate(
        new Uint8Array([1, 2]),
        invoice,
      ),
    ).resolves.toEqual({
      pdf: new Uint8Array([37, 80, 68, 70, 45]),
      pdfaValidation: 'passed',
    })
    expect(invoke).toHaveBeenCalledWith('generate_einvoice', {
      pdf: [1, 2],
      invoice: JSON.stringify({
        desktopExport: {
          invoice,
          skipPdfaValidation: false,
          responseWithPdfaStatus: true,
        },
      }),
    })
  })

  it('passes a one-export opt-in in the private payload', async () => {
    invoke.mockResolvedValue([
      0,
      200,
      ...new TextEncoder().encode('EINV2\n'),
      2,
      37,
      80,
      68,
      70,
      45,
    ])
    const invoice = reviewedProfileInvoice()
    await createDesktopEInvoiceGenerator().generate(
      new Uint8Array([1]),
      invoice,
      { skipPdfaValidation: true },
    )
    expect(invoke).toHaveBeenCalledWith('generate_einvoice', {
      pdf: [1],
      invoice: JSON.stringify({
        desktopExport: {
          invoice,
          skipPdfaValidation: true,
          responseWithPdfaStatus: true,
        },
      }),
    })
  })

  it.each([
    undefined,
    [0, 200],
    [0, 200, 37, 80, 68, 70, 45],
    [0, 200, 37, 80, 68, 70],
    [0, 200, 37, 80, 68, 70, 45, 256],
    [0, 200, 37, 80, 68, 70, 45, '0'],
  ])('rejects invalid IPC success responses', async (response) => {
    invoke.mockResolvedValue(response)
    await expect(
      createDesktopEInvoiceGenerator().generate(
        new Uint8Array([1]),
        reviewedProfileInvoice(),
      ),
    ).rejects.toMatchObject({ code: 'DESKTOP_UNAVAILABLE' })
  })

  it.each([
    [1, 'passed'],
    [3, 'disabled'],
  ] as const)('returns IPC validation status %s', async (code, status) => {
    invoke.mockResolvedValue([
      0,
      200,
      ...new TextEncoder().encode('EINV2\n'),
      code,
      37,
      80,
      68,
      70,
      45,
    ])
    await expect(
      createDesktopEInvoiceGenerator().generate(
        new Uint8Array([1]),
        reviewedProfileInvoice(),
      ),
    ).resolves.toMatchObject({ pdfaValidation: status })
  })

  it.each([0, 2, 4, 255])(
    'fails closed for invalid or unrequested IPC status %s',
    async (code) => {
      invoke.mockResolvedValue([
        0,
        200,
        ...new TextEncoder().encode('EINV2\n'),
        code,
        37,
        80,
        68,
        70,
        45,
      ])
      await expect(
        createDesktopEInvoiceGenerator().generate(
          new Uint8Array([1]),
          reviewedProfileInvoice(),
        ),
      ).rejects.toMatchObject({ code: 'PDFA_STATUS_UNAVAILABLE' })
    },
  )

  it('surfaces startup or termination failure without network fallback', async () => {
    invoke.mockRejectedValue(
      'Der lokale Rechnungsdienst ist nicht verfügbar. Bitte starten Sie die Desktop-App neu.',
    )
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const error: unknown = await createDesktopEInvoiceGenerator()
      .generate(new Uint8Array([1]), reviewedProfileInvoice())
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
        reviewedProfileInvoice(),
      ),
    ).rejects.toMatchObject({
      code: 'INVALID_INVOICE',
      message: 'Invalid invoice',
    })
  })

  it('preserves desktop HTTP 422 and adds actionable validation context', async () => {
    const body = new TextEncoder().encode(
      JSON.stringify({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Generated invoice failed EN 16931 validation.',
          details: ['PDF/A-3b: 6.2.11.4.1'],
        },
      }),
    )
    invoke.mockResolvedValue([1, 166, ...body])
    const error: unknown = await createDesktopEInvoiceGenerator()
      .generate(new Uint8Array([1]), reviewedProfileInvoice())
      .catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(EInvoiceGenerationError)
    expect(error).toMatchObject({ kind: 'http', status: 422 })
    expect(error).toHaveProperty(
      'message',
      expect.stringContaining(
        'Der Rechnungsdienst hat die Rechnung wegen eines Validierungsfehlers (HTTP 422) abgelehnt.',
      ),
    )
    expect(error).toHaveProperty(
      'message',
      expect.stringContaining(
        'Generated invoice failed EN 16931 validation. PDF/A-3b: 6.2.11.4.1',
      ),
    )
  })

  it.each([0, 100, 600, 65535])(
    'rejects malformed desktop error status %s without constructing an invalid Response',
    async (status) => {
      invoke.mockResolvedValue([status >> 8, status & 255])
      await expect(
        createDesktopEInvoiceGenerator().generate(
          new Uint8Array([1]),
          reviewedProfileInvoice(),
        ),
      ).rejects.toMatchObject({ code: 'DESKTOP_UNAVAILABLE' })
    },
  )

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
        reviewedProfileInvoice(),
      ),
    ).rejects.toMatchObject({
      message:
        'Der Rechnungsdienst hat die Rechnung wegen eines Validierungsfehlers (HTTP 422) abgelehnt. Es wurde keine Datei heruntergeladen. Prüfen Sie die Rechnungsdaten und die PDF/A-Vorlage. Details vom Dienst: PDF/A invalid. PDF/A-3b: 6.2.11.4.1',
    })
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
      .generate(new Uint8Array([1]), reviewedProfileInvoice())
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
