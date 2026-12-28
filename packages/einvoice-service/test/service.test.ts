import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { mockInvoice } from '@app/invoice-core/mock-invoice'
import {
  ZugferdRepresentationError,
  createZugferdXml,
  extractZugferdXml,
  generateZugferdPdf,
  validateZugferdXml,
} from '@app/zugferd-adapter'
import {
  reviewSyntheticPdf,
  reviewedSyntheticPayload,
} from '../../invoice-core/test/reviewed-payload-fixture'
import { generateEInvoice } from '../src/index'
import type { EInvoiceServiceError, Logger } from '../src/index'

vi.mock('@app/zugferd-adapter', () => ({
  generateZugferdPdf: vi.fn(),
  createZugferdXml: vi.fn(),
  extractZugferdXml: vi.fn(),
  validateZugferdXml: vi.fn(),
  ZugferdValidationError: class extends Error {
    errors: Array<string> = []
  },
  ZugferdRepresentationError: class extends Error {},
}))

describe('generateEInvoice', () => {
  const logger = { info: vi.fn(), error: vi.fn() }
  const typedLogger: Logger = logger
  const now = vi.fn(() => new Date('2026-01-01T00:00:00Z'))
  const pdf = new Uint8Array([37, 80, 68, 70, 45, 1, 2])
  let invoice: ReturnType<typeof reviewedSyntheticPayload>
  beforeAll(async () => {
    invoice = await reviewSyntheticPdf(
      reviewedSyntheticPayload(mockInvoice, 35700),
      pdf,
    )
  })
  const validatePdfa = vi.fn(() =>
    Promise.resolve({ kind: 'compliant' as const }),
  )

  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.unstubAllGlobals())

  it('rejects changed PDF bytes and unavailable hashing before generation', async () => {
    const changed = Uint8Array.from(pdf)
    changed[changed.length - 1] = 3
    await expect(
      generateEInvoice({ invoice, pdf: changed }, typedLogger),
    ).rejects.toMatchObject({ code: 'INVALID_INVOICE' })
    vi.stubGlobal('crypto', undefined)
    await expect(
      generateEInvoice({ invoice, pdf }, typedLogger),
    ).rejects.toMatchObject({ code: 'INVALID_INVOICE' })
    expect(generateZugferdPdf).not.toHaveBeenCalled()
  })

  it('generates and validates an invoice, then logs duration', async () => {
    const generated = new Uint8Array([3, 4])
    vi.mocked(generateZugferdPdf).mockResolvedValue(generated)
    vi.mocked(extractZugferdXml).mockResolvedValue(
      `<Invoice>${invoice.number}<GrandTotalAmount>357.00</GrandTotalAmount></Invoice>`,
    )
    vi.mocked(createZugferdXml).mockResolvedValue(
      `<Invoice>${invoice.number}<GrandTotalAmount>357.00</GrandTotalAmount></Invoice>`,
    )
    vi.mocked(validateZugferdXml).mockResolvedValue({
      valid: true,
      profile: 'en16931',
      errors: [],
    })

    await expect(
      generateEInvoice({ invoice, pdf }, typedLogger, now, validatePdfa),
    ).resolves.toEqual({
      pdf: generated,
      profile: 'EN16931',
      pdfaValidation: 'passed',
    })
    expect(generateZugferdPdf).toHaveBeenCalledWith(pdf, invoice)
    expect(validateZugferdXml).toHaveBeenCalledOnce()
    expect(validatePdfa).toHaveBeenCalledWith(generated)
    expect(logger.info).toHaveBeenCalledTimes(2)
  })

  it('does not deliver the PDF when the final PDF/A check fails or is unavailable', async () => {
    const generated = new Uint8Array([3, 4])
    vi.mocked(generateZugferdPdf).mockResolvedValue(generated)
    vi.mocked(extractZugferdXml).mockResolvedValue('invoice')
    vi.mocked(createZugferdXml).mockResolvedValue('invoice')
    vi.mocked(validateZugferdXml).mockResolvedValue({
      valid: true,
      profile: 'en16931',
      errors: [],
    })
    await expect(
      generateEInvoice({ invoice, pdf }, typedLogger, now, () =>
        Promise.resolve({
          kind: 'noncompliant',
          clauses: ['6.2.11.4.1'],
        }),
      ),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: ['PDF/A-3b: 6.2.11.4.1'],
    })
    await expect(
      generateEInvoice({ invoice, pdf }, typedLogger, now),
    ).rejects.toMatchObject({
      code: 'PDFA_VALIDATION_UNAVAILABLE',
    })
    await expect(
      generateEInvoice({ invoice, pdf }, typedLogger, now, () =>
        Promise.reject(new Error('validator failure')),
      ),
    ).rejects.toMatchObject({ code: 'PDFA_VALIDATION_UNAVAILABLE' })
    for (const invalid of [
      undefined,
      null,
      {},
      { kind: 'noncompliant', clauses: 'bad' },
    ]) {
      await expect(
        generateEInvoice({ invoice, pdf }, typedLogger, now, () =>
          Promise.resolve(invalid as never),
        ),
      ).rejects.toMatchObject({ code: 'PDFA_VALIDATION_UNAVAILABLE' })
    }
  })

  it('skips only PDF/A for the explicitly requested export', async () => {
    const generated = new Uint8Array([3, 4])
    vi.mocked(generateZugferdPdf).mockResolvedValue(generated)
    vi.mocked(extractZugferdXml).mockResolvedValue('invoice')
    vi.mocked(createZugferdXml).mockResolvedValue('invoice')
    vi.mocked(validateZugferdXml).mockResolvedValue({
      valid: true,
      profile: 'en16931',
      errors: [],
    })
    const unavailable = vi.fn(() =>
      Promise.resolve({ kind: 'unavailable' as const }),
    )
    await expect(
      generateEInvoice(
        { invoice, pdf, skipPdfaValidation: true },
        typedLogger,
        now,
        unavailable,
      ),
    ).resolves.toMatchObject({ pdf: generated, pdfaValidation: 'skipped' })
    expect(unavailable).not.toHaveBeenCalled()
    expect(validateZugferdXml).toHaveBeenCalledOnce()
    await expect(
      generateEInvoice({ invoice, pdf }, typedLogger, now, unavailable),
    ).rejects.toMatchObject({ code: 'PDFA_VALIDATION_UNAVAILABLE' })
    await expect(
      generateEInvoice(
        { invoice, pdf, skipPdfaValidation: false },
        typedLogger,
        now,
        unavailable,
      ),
    ).rejects.toMatchObject({ code: 'PDFA_VALIDATION_UNAVAILABLE' })
    await expect(
      generateEInvoice({ invoice, pdf }, typedLogger, now, null),
    ).resolves.toMatchObject({ pdfaValidation: 'disabled' })
    await expect(
      generateEInvoice(
        { invoice, pdf, skipPdfaValidation: true },
        typedLogger,
        now,
        null,
      ),
    ).resolves.toMatchObject({ pdfaValidation: 'disabled' })
    await expect(
      generateEInvoice(
        { invoice, pdf, skipPdfaValidation: 'true' } as never,
        typedLogger,
        now,
        unavailable,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
    vi.mocked(validateZugferdXml).mockResolvedValue({
      valid: false,
      profile: 'en16931',
      errors: ['bad XML'],
    })
    await expect(
      generateEInvoice(
        { invoice, pdf, skipPdfaValidation: true },
        typedLogger,
        now,
        unavailable,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    vi.mocked(validateZugferdXml).mockResolvedValue({
      valid: true,
      profile: 'en16931',
      errors: [],
    })
    vi.mocked(createZugferdXml).mockResolvedValue('different invoice')
    await expect(
      generateEInvoice(
        { invoice, pdf, skipPdfaValidation: true },
        typedLogger,
        now,
        unavailable,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    const changed = Uint8Array.from(pdf)
    changed[changed.length - 1] = 3
    await expect(
      generateEInvoice(
        { invoice, pdf: changed, skipPdfaValidation: true },
        typedLogger,
        now,
        unavailable,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INVOICE' })
  })

  it('maps invalid requests to structured application errors', async () => {
    await expect(
      generateEInvoice({ invoice, pdf: new Uint8Array() }, typedLogger, now),
    ).rejects.toMatchObject<EInvoiceServiceError>({
      code: 'INVALID_REQUEST',
    })
  })

  it('rejects failed extracted XML validation', async () => {
    vi.mocked(generateZugferdPdf).mockResolvedValue(new Uint8Array([3]))
    vi.mocked(extractZugferdXml).mockResolvedValue(invoice.number)
    vi.mocked(validateZugferdXml).mockResolvedValue({
      valid: false,
      profile: 'en16931',
      errors: ['bad XML'],
    })
    await expect(
      generateEInvoice({ invoice, pdf }, typedLogger, now),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: ['bad XML'],
    })
  })

  it('rejects altered embedded XML even if invoice number and gross appear elsewhere', async () => {
    vi.mocked(generateZugferdPdf).mockResolvedValue(new Uint8Array([3]))
    vi.mocked(extractZugferdXml).mockResolvedValue(
      '<Invoice>RE-2026-0001 357.00 wrong account</Invoice>',
    )
    vi.mocked(createZugferdXml).mockResolvedValue(
      '<Invoice>RE-2026-0001 357.00 correct account</Invoice>',
    )
    vi.mocked(validateZugferdXml).mockResolvedValue({
      valid: true,
      profile: 'en16931',
      errors: [],
    })
    await expect(
      generateEInvoice({ invoice, pdf }, typedLogger, now),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  })

  it('returns an actionable validation error for unsupported XML precision', async () => {
    vi.mocked(generateZugferdPdf).mockRejectedValue(
      new ZugferdRepresentationError('amount'),
    )
    await expect(
      generateEInvoice({ invoice, pdf }, typedLogger, now),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'amount',
    })
  })

  it('does not expose invoice values from a generation exception in logs or the service error', async () => {
    vi.mocked(generateZugferdPdf).mockRejectedValue(
      new Error('Synthetic private account DE89370400440532013000'),
    )
    await expect(
      generateEInvoice({ invoice, pdf }, typedLogger, now),
    ).rejects.toMatchObject({
      code: 'GENERATION_FAILED',
      message: 'Invoice generation failed.',
      details: undefined,
    })
    expect(logger.error).toHaveBeenCalledOnce()
    expect(logger.error).toHaveBeenCalledWith('E-invoice generation failed', {
      diagnostic: 'Unexpected generation error',
    })
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(
      'DE89370400440532013000',
    )
    expect(logger.info).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ invoiceNumber: invoice.number }),
    )
  })
})
