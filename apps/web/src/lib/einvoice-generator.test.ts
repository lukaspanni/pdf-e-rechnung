import { describe, expect, it, vi } from 'vitest'
import { mockInvoice } from '@app/invoice-core/mock-invoice'
import { reviewedSyntheticPayload } from '../../../../packages/invoice-core/test/reviewed-payload-fixture'
import { createHttpEInvoiceGenerator } from './http-einvoice-generator'

describe('HTTP e-invoice generator', () => {
  it('sends PDF and invoice as multipart data and returns the PDF response', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        headers: { 'Content-Type': 'application/pdf' },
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
    expect(result).toEqual(new Uint8Array([1, 2, 3]))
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
      message: 'Invalid XML',
    })
  })

  it('includes reviewed terms and structured clauses in multipart JSON', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(new Uint8Array([1])))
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
})
