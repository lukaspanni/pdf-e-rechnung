import { readFile } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import { parseGenerateEInvoiceRequest } from '@app/api-contract'
import {
  confirmPaymentReview,
  editDraftField,
  invoiceReviewBinding,
  parseVerifiedInvoice,
  verifyInvoiceDraft,
} from '../../../packages/invoice-core/src/index'
import { createHttpEInvoiceGenerator } from '../../web/src/lib/http-einvoice-generator'
import { mockInvoice } from '../../../packages/invoice-core/src/mock-invoice'
import { reviewedSyntheticPayload } from '../../../packages/invoice-core/test/reviewed-payload-fixture'
import { reviewedProfileDraft } from '../../../packages/invoice-core/test/reviewed-profile-fixture'
import {
  extractZugferdXml,
  validateZugferdXml,
} from '../../../packages/zugferd-adapter/src/index'
import { handleGenerateEInvoiceForm } from '../src/http/generate-einvoice-endpoint'
import type { Logger } from '@app/einvoice-service'
import type {
  Invoice,
  VerifiedInvoice,
} from '../../../packages/invoice-core/src/index'

const logger: Logger = { info: () => {}, error: () => {} }
const pdfaPass = () => Promise.resolve({ kind: 'compliant' as const })

function formWithPdf(pdf: Blob) {
  const form = new FormData()
  form.set('pdf', pdf, 'invoice.pdf')
  form.set(
    'invoice',
    JSON.stringify(reviewedSyntheticPayload(mockInvoice, 35700)),
  )
  return form
}

function rebindPayment(invoice: VerifiedInvoice, payment: Invoice['payment']) {
  const review = invoice.review
  if (!review) throw new Error('Expected reviewed invoice')
  const changed = { ...invoice, payment }
  return {
    ...changed,
    review: {
      ...review,
      payment: {
        ...review.payment,
        binding: invoiceReviewBinding(
          changed,
          review.payment.evidence,
          review.sourcePdfIdentity,
        ),
      },
    },
  }
}

async function reviewedControlForm(invoice: VerifiedInvoice) {
  const pdf = new Uint8Array(
    await readFile(
      new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
    ),
  )
  expect(parseGenerateEInvoiceRequest({ invoice, pdf }).invoice).toEqual(
    invoice,
  )
  const form = formWithPdf(new Blob([Uint8Array.from(pdf).buffer]))
  form.set('invoice', JSON.stringify(invoice))
  const result = await handleGenerateEInvoiceForm(
    form,
    logger,
    undefined,
    pdfaPass,
  )
  expect(result.status).toBe(200)
  expect(result.headers['content-type']).toBe('application/pdf')
  return form
}

async function expectInvalidConditions(
  form: FormData,
  invoice: ReturnType<typeof rebindPayment>,
  path: Array<string>,
  message: string,
) {
  expect(invoice.review.payment.binding).toBe(invoiceReviewBinding(invoice))
  expect(() => parseVerifiedInvoice(invoice)).toThrow(
    expect.objectContaining({
      issues: expect.arrayContaining([
        expect.objectContaining({
          path,
          message: expect.stringContaining(message),
        }),
      ]),
    }),
  )
  form.set('invoice', JSON.stringify(invoice))
  const result = await handleGenerateEInvoiceForm(
    form,
    logger,
    undefined,
    pdfaPass,
  )
  expect(result.status).toBe(400)
  if (typeof result.body !== 'string')
    throw new Error('Expected error response')
  expect(JSON.parse(result.body)).toEqual({
    error: {
      code: 'INVALID_INVOICE',
      message: 'Invoice data is invalid.',
      details: expect.arrayContaining([expect.stringContaining(message)]),
    },
  })
}

describe('generate e-invoice endpoint', () => {
  it('requires an exact opt-in and reports skipped, passed and unavailable separately', async () => {
    const pdf = await readFile(
      new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
    )
    const form = formWithPdf(new Blob([Uint8Array.from(pdf).buffer]))
    const validator = vi.fn(() =>
      Promise.resolve({ kind: 'unavailable' as const }),
    )
    let result = await handleGenerateEInvoiceForm(
      form,
      logger,
      undefined,
      validator,
    )
    expect(result.status).toBe(503)
    result = await handleGenerateEInvoiceForm(form, logger, undefined, () =>
      Promise.resolve({ kind: 'noncompliant', clauses: ['6.2.11.4.1'] }),
    )
    expect(result.status).toBe(422)
    expect(
      typeof result.body === 'string' && JSON.parse(result.body),
    ).toMatchObject({
      error: { code: 'VALIDATION_FAILED', details: ['PDF/A-3b: 6.2.11.4.1'] },
    })
    form.set('skipPdfaValidation', 'true')
    result = await handleGenerateEInvoiceForm(
      form,
      logger,
      undefined,
      validator,
    )
    expect(result.status).toBe(200)
    expect(result.headers['x-pdfa-validation']).toBe('skipped')
    expect(result.headers['content-disposition']).toContain('unchecked')
    if (typeof result.body === 'string') throw new Error('Expected PDF')
    expect(
      (await validateZugferdXml(await extractZugferdXml(result.body))).valid,
    ).toBe(true)
    expect(validator).toHaveBeenCalledTimes(1)
    form.set('skipPdfaValidation', 'false')
    result = await handleGenerateEInvoiceForm(form, logger, undefined, pdfaPass)
    expect(result.headers['x-pdfa-validation']).toBe('passed')
    result = await handleGenerateEInvoiceForm(form, logger, undefined, null)
    expect(result.status).toBe(200)
    expect(result.headers['x-pdfa-validation']).toBe('disabled')
    expect(result.headers['content-disposition']).toContain('unchecked')
    for (const invalid of ['TRUE', '1', '', 'null']) {
      form.set('skipPdfaValidation', invalid)
      expect(
        (await handleGenerateEInvoiceForm(form, logger, undefined, validator))
          .status,
      ).toBe(400)
    }
    form.set('skipPdfaValidation', 'true')
    form.append('skipPdfaValidation', 'false')
    expect(
      (await handleGenerateEInvoiceForm(form, logger, undefined, validator))
        .status,
    ).toBe(400)
  }, 30_000)
  it('accepts a UI-reviewed invoice through the actual multipart client and endpoint', async () => {
    const pdf = new Uint8Array(
      await readFile(
        new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
      ),
    )
    let draft = reviewedProfileDraft()
    draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
    draft.payment.payableObservations = [
      {
        amountMinor: 35700,
        source: {
          page: 1,
          sourceText: 'Zahlbetrag: EUR 357,00',
          sourceItemIds: ['synthetic'],
        },
      },
    ]
    draft = confirmPaymentReview(draft)
    const invoice = verifyInvoiceDraft(draft)
    let status = 0
    const generator = createHttpEInvoiceGenerator('', async (_url, init) => {
      if (!(init?.body instanceof FormData))
        throw new Error('Expected multipart body')
      const result = await handleGenerateEInvoiceForm(
        init.body,
        logger,
        undefined,
        pdfaPass,
      )
      status = result.status
      return new Response(
        typeof result.body === 'string'
          ? result.body
          : Uint8Array.from(result.body).buffer,
        { status, headers: result.headers },
      )
    })
    const output = await generator.generate(pdf, invoice)
    expect(status).toBe(200)
    expect(output.pdfaValidation).toBe('passed')
    expect(await extractZugferdXml(output.pdf)).toContain('357.00')
  }, 30_000)

  it('accepts reviewed payment conditions and retains BT-20 and BT-9 in the returned PDF', async () => {
    const form = new FormData()
    const pdf = await readFile(
      new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
    )
    form.set(
      'pdf',
      new Blob([Uint8Array.from(pdf).buffer], { type: 'application/pdf' }),
      'invoice.pdf',
    )
    const terms =
      'innerhalb 10 Tagen 2 % Skonto Skontobetrag: 7,14 EUR Zahlbetrag mit Skonto: 349,86 EUR\n30 Tage netto Zahlbetrag ohne Skonto: 357,00 EUR'
    form.set(
      'invoice',
      JSON.stringify(
        reviewedSyntheticPayload(
          {
            ...mockInvoice,
            payment: {
              ...mockInvoice.payment,
              terms,
              conditions: {
                discount: {
                  kind: 'relative',
                  days: 10,
                  percentBasisPoints: 200,
                  anchor: { kind: 'unknown' },
                },
                net: {
                  kind: 'relative',
                  days: 30,
                  anchor: { kind: 'unknown' },
                },
                discountAmountMinor: 714,
                discountedPayableAmountMinor: 34986,
                netPayableAmountMinor: 35700,
              },
            },
          },
          35700,
        ),
      ),
    )
    const parsedRequest = parseGenerateEInvoiceRequest({
      invoice: JSON.parse(String(form.get('invoice'))),
      pdf: Uint8Array.from(pdf),
    })
    expect(parsedRequest.invoice.payment.conditions).toMatchObject({
      discountAmountMinor: 714,
      discountedPayableAmountMinor: 34986,
      netPayableAmountMinor: 35700,
    })
    const result = await handleGenerateEInvoiceForm(
      form,
      logger,
      undefined,
      pdfaPass,
    )
    expect(result.status).toBe(200)
    if (typeof result.body === 'string')
      throw new Error('Expected PDF response')
    const xml = await extractZugferdXml(result.body)
    expect(xml).toContain(terms)
    expect(xml).toContain('<ram:DueDateDateTime>')
    expect(xml).not.toContain('ApplicableTradePaymentDiscountTerms')
    expect(xml).toContain('357.00')
    expect((await validateZugferdXml(xml)).valid).toBe(true)
  }, 30_000)

  it('round-trips an explicit net date without exporting a discount extension', async () => {
    const form = new FormData()
    const pdf = await readFile(
      new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
    )
    form.set('pdf', new Blob([Uint8Array.from(pdf).buffer]), 'invoice.pdf')
    const terms = 'bis 10.01.2026 2 % Skonto\nzahlbar bis 31.01.2026 netto'
    form.set(
      'invoice',
      JSON.stringify(
        reviewedSyntheticPayload(
          {
            ...mockInvoice,
            payment: {
              ...mockInvoice.payment,
              terms,
              dueDate: '2026-01-31',
              conditions: {
                discount: {
                  kind: 'absolute',
                  date: '2026-01-10',
                  percentBasisPoints: 200,
                },
                net: { kind: 'absolute', date: '2026-01-31' },
              },
            },
          },
          35700,
        ),
      ),
    )
    const result = await handleGenerateEInvoiceForm(
      form,
      logger,
      undefined,
      pdfaPass,
    )
    expect(result.status).toBe(200)
    if (typeof result.body === 'string')
      throw new Error('Expected PDF response')
    const xml = await extractZugferdXml(result.body)
    expect(xml).toContain(terms)
    expect(xml).toContain('20260131')
    expect(xml).not.toContain('20260110')
    expect(xml).not.toContain('ApplicableTradePaymentDiscountTerms')
    expect((await validateZugferdXml(xml)).valid).toBe(true)
  }, 30_000)

  it('rejects malformed structured payment conditions', async () => {
    const invoice = reviewedSyntheticPayload(
      {
        ...mockInvoice,
        payment: {
          ...mockInvoice.payment,
          conditions: {
            net: { kind: 'relative', days: 30, anchor: { kind: 'unknown' } },
          },
        },
      },
      35700,
    )
    const form = await reviewedControlForm(invoice)
    await expectInvalidConditions(
      form,
      rebindPayment(invoice, {
        ...invoice.payment,
        conditions: {
          net: { kind: 'relative', days: 0, anchor: { kind: 'unknown' } },
        },
      }),
      ['payment', 'conditions', 'net', 'days'],
      'Too small',
    )
  }, 30_000)

  it('returns an actionable BR-CO-25 error for a positive payable without payment terms or date', async () => {
    const { dueDate: _dueDate, ...payment } = mockInvoice.payment
    const pdf = await readFile(
      new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
    )
    const form = formWithPdf(new Blob([Uint8Array.from(pdf).buffer]))
    form.set(
      'invoice',
      JSON.stringify(
        reviewedSyntheticPayload({ ...mockInvoice, payment }, 35700),
      ),
    )
    const result = await handleGenerateEInvoiceForm(form, logger)
    expect(result.status).toBe(422)
    expect(result.body).toContain('BR-CO-25')
  })

  it('rejects inconsistent structured amounts and impossible absolute deadlines', async () => {
    const invoice = reviewedSyntheticPayload(
      {
        ...mockInvoice,
        payment: {
          ...mockInvoice.payment,
          terms:
            'innerhalb 10 Tagen 2 % Skonto Skontobetrag: 7,14 EUR Zahlbetrag mit Skonto: 349,86 EUR\n30 Tage netto Zahlbetrag ohne Skonto: 357,00 EUR',
          conditions: {
            discountAmountMinor: 714,
            net: { kind: 'relative', days: 30, anchor: { kind: 'unknown' } },
          },
        },
      },
      35700,
    )
    const form = await reviewedControlForm(invoice)
    await expectInvalidConditions(
      form,
      rebindPayment(invoice, {
        ...invoice.payment,
        conditions: { ...invoice.payment.conditions, discountAmountMinor: 715 },
      }),
      ['payment', 'conditions', 'discountAmountMinor'],
      'Betrag widerspricht dem Zahlungstext',
    )
    await expectInvalidConditions(
      form,
      rebindPayment(invoice, {
        ...invoice.payment,
        conditions: {
          ...invoice.payment.conditions,
          net: { kind: 'absolute', date: '2026-02-30' },
        },
      }),
      ['payment', 'conditions', 'net', 'date'],
      'Invalid ISO date',
    )
  }, 30_000)
  it('rejects oversized PDF parts before reading their bytes', async () => {
    const pdf = new Blob([new Uint8Array(25 * 1024 * 1024 + 1)])
    const result = await handleGenerateEInvoiceForm(formWithPdf(pdf), logger)

    expect(result.status).toBe(413)
    expect(JSON.parse(result.body as string)).toEqual({
      error: {
        code: 'UPLOAD_TOO_LARGE',
        message: 'Upload exceeds the 25 MiB limit.',
      },
    })
  })
})
