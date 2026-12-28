import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockInvoice } from '@app/invoice-core/mock-invoice'
import { reviewedSyntheticPayload } from '../../../../packages/invoice-core/test/reviewed-payload-fixture'
import { createHttpEInvoiceGenerator } from './http-einvoice-generator'

describe('HTTP e-invoice generator', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('sends PDF and invoice as multipart data and returns the PDF response', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        headers: {
          'Content-Type': 'application/pdf',
          'x-pdfa-validation': 'passed',
        },
      }),
    )
    const generator = createHttpEInvoiceGenerator(
      'https://api.example.test/',
      fetcher,
    )
    const result = await generator.generate(
      new Uint8Array([4, 5]),
      reviewedSyntheticPayload(mockInvoice, 35700),
    )

    expect(fetcher).toHaveBeenCalledWith(
      'https://api.example.test/api/einvoices/generate',
      expect.objectContaining({ method: 'POST', body: expect.any(FormData) }),
    )
    const form = fetcher.mock.calls[0]?.[1]?.body as FormData
    expect(form.get('invoice')).toBe(
      JSON.stringify(reviewedSyntheticPayload(mockInvoice, 35700)),
    )
    expect(form.get('pdf')).toBeInstanceOf(Blob)
    expect(form.has('skipPdfaValidation')).toBe(false)
    expect(result).toEqual({
      pdf: new Uint8Array([1, 2, 3]),
      pdfaValidation: 'passed',
    })
  })

  it('sends an explicit skip only for the selected export', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(() =>
      Promise.resolve(
        new Response(new Uint8Array([1]), {
          headers: { 'x-pdfa-validation': 'disabled' },
        }),
      ),
    )
    const generator = createHttpEInvoiceGenerator('', fetcher)
    const invoice = reviewedSyntheticPayload(mockInvoice, 35700)
    await generator.generate(new Uint8Array([1]), invoice, {
      skipPdfaValidation: true,
    })
    await generator.generate(new Uint8Array([1]), invoice)
    const first = fetcher.mock.calls[0]?.[1]?.body as FormData
    const second = fetcher.mock.calls[1]?.[1]?.body as FormData
    expect(first.get('skipPdfaValidation')).toBe('true')
    expect(second.has('skipPdfaValidation')).toBe(false)
  })

  it('maps structured server errors to a client error', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json(
          { error: { code: 'VALIDATION_FAILED', message: 'Invalid XML' } },
          { status: 422 },
        ),
      )
    const generator = createHttpEInvoiceGenerator('', fetcher)
    await expect(
      generator.generate(
        new Uint8Array([1]),
        reviewedSyntheticPayload(mockInvoice, 35700),
      ),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      kind: 'http',
      status: 422,
      message:
        'Der Rechnungsdienst hat die Rechnung wegen eines Validierungsfehlers (HTTP 422) abgelehnt. Es wurde keine Datei heruntergeladen. Prüfen Sie die Rechnungsdaten und die PDF/A-Vorlage. Details vom Dienst: Invalid XML',
    })
  })

  it('classifies a rejected fetch as a transport failure without exposing the cause', async () => {
    vi.stubEnv('DEV', false)
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError('Failed to fetch invoice SECRET-123'))
    const generator = createHttpEInvoiceGenerator('', fetcher)

    const error: unknown = await generator
      .generate(
        new Uint8Array([1]),
        reviewedSyntheticPayload(mockInvoice, 35700),
      )
      .catch((cause: unknown) => cause)

    expect(error).toMatchObject({
      kind: 'transport',
      message:
        'Keine Antwort vom Rechnungsdienst. Prüfen Sie Ihre Verbindung und ob der Dienst erreichbar ist.',
    })
    expect(String(error)).not.toContain('SECRET-123')
    expect(String(error)).not.toContain('Failed to fetch')
  })

  it('adds local API guidance only for the development relative-URL proxy', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response('upstream SECRET-123 failed', { status: 502 }),
      )

    const error: unknown = await createHttpEInvoiceGenerator('', fetcher, true)
      .generate(
        new Uint8Array([1]),
        reviewedSyntheticPayload(mockInvoice, 35700),
      )
      .catch((cause: unknown) => cause)

    expect(error).toMatchObject({ kind: 'http', status: 502 })
    expect(error).toHaveProperty(
      'message',
      expect.stringContaining('pnpm dev:api'),
    )
    expect(String(error)).not.toContain('SECRET-123')
  })

  it('does not show developer commands for an explicitly configured API URL', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response('proxy SECRET-123 failed', { status: 500 }),
      )

    const error: unknown = await createHttpEInvoiceGenerator(
      'https://api.example.test',
      fetcher,
      true,
    )
      .generate(
        new Uint8Array([1]),
        reviewedSyntheticPayload(mockInvoice, 35700),
      )
      .catch((cause: unknown) => cause)

    expect(error).toMatchObject({ kind: 'http', status: 500 })
    expect(String(error)).not.toContain('pnpm')
    expect(String(error)).not.toContain('SECRET-123')
  })

  it.each([
    ['malformed JSON', new Response('{"error":', { status: 422 })],
    ['empty body', new Response(null, { status: 422 })],
  ])(
    'uses safe HTTP 422 guidance for an %s response',
    async (_label, response) => {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response)
      const error: unknown = await createHttpEInvoiceGenerator('', fetcher)
        .generate(
          new Uint8Array([1]),
          reviewedSyntheticPayload(mockInvoice, 35700),
        )
        .catch((cause: unknown) => cause)

      expect(error).toMatchObject({ kind: 'http', status: 422 })
      expect(String(error)).toContain('HTTP 422')
      expect(String(error)).toContain('keine lesbaren Validierungsdetails')
      expect(String(error)).not.toContain('pnpm')
    },
  )

  it('bounds structured server messages and details', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        {
          error: {
            code: 'X'.repeat(100),
            message: 'M'.repeat(1000),
            details: Array.from({ length: 8 }, () => 'D'.repeat(500)),
          },
          invoice: 'INVOICE-SECRET',
        },
        { status: 422 },
      ),
    )
    const error: unknown = await createHttpEInvoiceGenerator('', fetcher)
      .generate(
        new Uint8Array([1]),
        reviewedSyntheticPayload(mockInvoice, 35700),
      )
      .catch((cause: unknown) => cause)

    expect(error).toMatchObject({
      kind: 'http',
      status: 422,
      code: 'X'.repeat(80),
    })
    expect(error).toHaveProperty(
      'message',
      `Der Rechnungsdienst hat die Rechnung wegen eines Validierungsfehlers (HTTP 422) abgelehnt. Es wurde keine Datei heruntergeladen. Prüfen Sie die Rechnungsdaten und die PDF/A-Vorlage. Details vom Dienst: ${'M'.repeat(500)} ${Array.from({ length: 5 }, () => 'D'.repeat(200)).join('; ')}`,
    )
    expect(String(error)).not.toContain('INVOICE-SECRET')
  })

  it('does not surface oversized non-JSON response bodies', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response('PRIVATE-RESPONSE-'.repeat(4000), { status: 502 }),
      )
    const error: unknown = await createHttpEInvoiceGenerator(
      'https://api.example.test',
      fetcher,
    )
      .generate(
        new Uint8Array([1]),
        reviewedSyntheticPayload(mockInvoice, 35700),
      )
      .catch((cause: unknown) => cause)

    expect(error).toMatchObject({ kind: 'http', status: 502 })
    expect(String(error)).not.toContain('PRIVATE-RESPONSE')
    expect(String(error).length).toBeLessThan(500)
  })

  it('includes reviewed terms and structured clauses in multipart JSON', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(new Uint8Array([1]), {
        headers: { 'x-pdfa-validation': 'passed' },
      }),
    )
    const invoice = reviewedSyntheticPayload(
      {
        ...mockInvoice,
        payment: {
          ...mockInvoice.payment,
          terms: 'innerhalb 10 Tagen 2 % Skonto, ansonsten 30 Tage netto',
          conditions: {
            net: { kind: 'relative', days: 30, anchor: { kind: 'unknown' } },
          },
        },
      },
      35700,
    )
    await createHttpEInvoiceGenerator('', fetcher).generate(
      new Uint8Array([1]),
      invoice,
    )
    const form = fetcher.mock.calls[0]?.[1]?.body as FormData
    expect(JSON.parse(String(form.get('invoice'))).payment).toMatchObject(
      invoice.payment,
    )
  })

  it.each(['passed', 'disabled', 'skipped'] as const)(
    'returns the actual %s status',
    async (status) => {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(new Uint8Array([1]), {
          headers: { 'x-pdfa-validation': status },
        }),
      )
      const result = await createHttpEInvoiceGenerator('', fetcher).generate(
        new Uint8Array([1]),
        reviewedSyntheticPayload(mockInvoice, 35700),
        { skipPdfaValidation: status === 'skipped' },
      )
      expect(result.pdfaValidation).toBe(status)
    },
  )

  it.each([undefined, '', 'true', 'passed, skipped', 'PASSED', 'skipped'])(
    'rejects missing, invalid or unrequested status %s',
    async (status) => {
      const headers =
        status === undefined ? {} : { 'x-pdfa-validation': status }
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(new Uint8Array([1]), { headers }))
      await expect(
        createHttpEInvoiceGenerator('', fetcher).generate(
          new Uint8Array([1]),
          reviewedSyntheticPayload(mockInvoice, 35700),
        ),
      ).rejects.toMatchObject({ code: 'PDFA_STATUS_UNAVAILABLE' })
    },
  )
})
