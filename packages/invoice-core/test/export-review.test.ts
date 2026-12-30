import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  confirmDraftField,
  confirmPaymentReview,
  confirmZeroVatReview,
  editDraftField,
  invalidateExportReviews,
  invoiceReviewBinding,
  parseInvoice,
  parseVerifiedInvoice,
  sourcePdfIdentity,
  unconditionalPaymentAmounts,
  validateInvoiceDraft,
  verifyInvoiceDraft,
} from '../src/index'
import { parseGenerateEInvoiceRequest } from '../../api-contract/src/index'
import {
  createZugferdXml,
  extractZugferdXml,
  generateZugferdPdf,
} from '../../zugferd-adapter/src/index'
import { reviewedProfileDraft } from './reviewed-profile-fixture'
import { zeroVatDraft } from './zero-vat-fixture'
import type { InvoiceDraft, VerifiedInvoice } from '../src/index'

function reviewPayment(draft: InvoiceDraft, payable: number): InvoiceDraft {
  draft.payment.printedPayable = editDraftField({ status: 'missing' }, payable)
  return confirmPaymentReview(draft)
}

describe('export review boundaries', () => {
  it('requires separately entered and confirmed payment, including zero', () => {
    let draft = reviewedProfileDraft()
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Zahlbetrag/)
    draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/vergleichen/)
    draft = confirmPaymentReview(draft)
    expect(verifyInvoiceDraft(draft).review?.payment.payableMinor).toBe(35700)
    draft.payment.printedPayable = editDraftField({ status: 'missing' }, 0)
    expect(() => verifyInvoiceDraft(confirmPaymentReview(draft))).toThrow(
      /weicht/,
    )
  })

  it('does not accept an extracted or merely confirmed amount as manual entry', () => {
    let draft = reviewedProfileDraft()
    draft.payment.printedPayable = confirmDraftField({
      value: 35700,
      status: 'extracted',
    })
    draft = confirmPaymentReview(draft)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/selbst.*eingeben/)
    draft.payment.printedPayable = editDraftField(
      draft.payment.printedPayable!,
      35700,
    )
    expect(() => verifyInvoiceDraft(confirmPaymentReview(draft))).not.toThrow()
  })

  it('permits a genuinely zero invoice only after separate review', () => {
    let draft = zeroVatDraft()
    draft.lines[0]!.unitPriceMinor.value = 0
    draft.lines[0]!.netAmountMinor.value = 0
    draft.vatBreakdown[0]!.taxableAmountMinor.value = 0
    draft.netTotalMinor.value = 0
    draft.grossTotalMinor.value = 0
    draft.zeroVatCategory = { value: 'Z', status: 'user-edited' }
    draft = confirmZeroVatReview(draft)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Zahlbetrag/)
    draft = reviewPayment(draft, 0)
    expect(verifyInvoiceDraft(draft).review?.payment.payableMinor).toBe(0)
  })

  it('blocks 119 gross / 69 due and a zero due on positive gross', () => {
    let draft = reviewedProfileDraft()
    const line = draft.lines[0]!
    draft.lines = [
      {
        ...line,
        quantity: { value: 1, status: 'user-edited' },
        unitPriceMinor: { value: 10000, status: 'user-edited' },
        netAmountMinor: { value: 10000, status: 'user-edited' },
      },
    ]
    draft.vatBreakdown[0]!.taxableAmountMinor = {
      value: 10000,
      status: 'user-edited',
    }
    draft.vatBreakdown[0]!.taxAmountMinor = {
      value: 1900,
      status: 'user-edited',
    }
    draft.netTotalMinor = { value: 10000, status: 'user-edited' }
    draft.taxTotalMinor = { value: 1900, status: 'user-edited' }
    draft.grossTotalMinor = { value: 11900, status: 'user-edited' }
    for (const due of [6900, 0]) {
      draft = reviewPayment(draft, due)
      expect(() => verifyInvoiceDraft(draft)).toThrow(/weicht/)
    }
    expect(
      verifyInvoiceDraft(reviewPayment(draft, 11900)).grossTotalMinor,
    ).toBe(11900)
  })

  it.each(['currency', 'gross', 'terms', 'identity', 'evidence'])(
    'invalidates payment confirmation after %s changes',
    (change) => {
      let draft = reviewPayment(reviewedProfileDraft(), 35700)
      if (change === 'currency') draft.currency.value = 'USD'
      if (change === 'gross') draft.grossTotalMinor.value = 35699
      if (change === 'terms')
        draft.payment.terms = { value: 'Zahlbar sofort', status: 'user-edited' }
      if (change === 'identity') draft.documentIdentity = 'another-document'
      if (change === 'evidence')
        draft.grossTotalMinor.pdfEvidence = {
          value: 35700,
          source: { page: 1, sourceText: 'new evidence', sourceItemIds: ['x'] },
        }
      draft = invalidateExportReviews(draft)
      expect(draft.payment.reviewBinding).toBeUndefined()
      expect(draft.payment.printedPayable?.value).toBe(35700)
      expect(() => verifyInvoiceDraft(draft)).toThrow()
    },
  )

  it('does not treat conditional Skonto as unconditional payable', () => {
    expect(
      unconditionalPaymentAmounts('Bei 2 % Skonto Zahlbetrag: 349,86 EUR'),
    ).toEqual([])
    expect(
      unconditionalPaymentAmounts(
        'Zahlbetrag: 349,86 EUR bei Zahlung mit 2 % Skonto',
      ),
    ).toEqual([])
    expect(
      unconditionalPaymentAmounts(
        'Zahlbetrag mit Skonto: 349,86 EUR; Zahlbetrag ohne Skonto: 357,00 EUR',
      ),
    ).toEqual([35700])
    expect(unconditionalPaymentAmounts('Restbetrag: 69,00 EUR')).toEqual([6900])
    expect(
      unconditionalPaymentAmounts('Abschlagsrechnung; Zahlbetrag: 357,00 EUR'),
    ).toEqual([35700])
  })

  it('parses currency prefixes and independently labelled unconditional amounts', () => {
    expect(unconditionalPaymentAmounts('Restbetrag: EUR 69,00')).toEqual([6900])
    expect(unconditionalPaymentAmounts('Zahlbetrag: € 1.234,56')).toEqual([
      123456,
    ])
    expect(
      unconditionalPaymentAmounts(
        'Bei 2 % Skonto Zahlbetrag: EUR 349,86; ansonsten Zahlbetrag: EUR 357,00',
      ),
    ).toEqual([35700])
  })

  it('blocks contradictory text even when optional parsed conditions are omitted', () => {
    let draft = reviewedProfileDraft()
    draft.payment.terms = {
      value: 'Restbetrag: 69,00 EUR',
      status: 'user-edited',
    }
    draft = reviewPayment(draft, 35700)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/widersprechenden/)
    expect(
      validateInvoiceDraft(draft).some((issue) =>
        /widersprechenden/.test(issue.message),
      ),
    ).toBe(true)
  })

  it('does not block a conditional Skonto amount written after the amount', () => {
    let draft = reviewedProfileDraft()
    draft.payment.terms = {
      value: 'Zahlbetrag: 349,86 EUR bei Zahlung mit 2 % Skonto',
      status: 'user-edited',
    }
    draft = reviewPayment(draft, 35700)
    expect(verifyInvoiceDraft(draft).grossTotalMinor).toBe(35700)
  })

  it('rejects a structured unconditional amount at the API boundary', () => {
    const original = verifyInvoiceDraft(
      reviewPayment(reviewedProfileDraft(), 35700),
    )
    const body = parseInvoice({
      ...original,
      review: undefined,
      payment: {
        ...original.payment,
        conditions: { netPayableAmountMinor: 6900 },
      },
    })
    const evidence = { texts: [], amounts: [] }
    const binding = invoiceReviewBinding(
      body,
      evidence,
      original.review!.sourcePdfIdentity,
    )
    const payload = {
      ...body,
      review: {
        sourcePdfIdentity: original.review!.sourcePdfIdentity,
        payment: {
          confirmed: true,
          payableMinor: 35700,
          binding,
          evidence,
        },
      },
    }
    expect(() => parseVerifiedInvoice(payload)).toThrow(/widersprechenden/)
    expect(() =>
      parseGenerateEInvoiceRequest({
        invoice: payload,
        pdf: new Uint8Array([37, 80, 68, 70, 45]),
      }),
    ).toThrow(/widersprechenden/)
  })

  it('retains contradictory original text after a payment edit', () => {
    let draft = reviewedProfileDraft()
    draft.payment.terms = {
      value: 'Zahlbar sofort',
      extractedValue: 'Zahlbetrag: 69,00 EUR',
      status: 'user-edited',
    }
    draft = reviewPayment(draft, 35700)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/widersprechenden/)
  })

  it('invalidates transport confirmation when preserved evidence is omitted', () => {
    let draft = reviewedProfileDraft()
    draft.payment.terms = { value: 'Zahlbar sofort', status: 'user-edited' }
    draft = reviewPayment(draft, 35700)
    const invoice = verifyInvoiceDraft(draft)
    const tampered = {
      ...invoice,
      review: {
        ...invoice.review!,
        payment: {
          ...invoice.review!.payment,
          evidence: { texts: [], amounts: [] },
        },
      },
    }
    expect(() => parseVerifiedInvoice(tampered)).toThrow(/ausdrücklich geprüft/)
  })

  it('rejects absent, false, stale and faked-brand metadata at transport and adapter boundaries', async () => {
    const pdf = new Uint8Array(
      await readFile(
        new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
      ),
    )
    const invoice = verifyInvoiceDraft(
      reviewPayment(reviewedProfileDraft(), 35700),
    )
    expect(await sourcePdfIdentity(pdf)).toBe(invoice.review?.sourcePdfIdentity)
    expect(parseGenerateEInvoiceRequest({ invoice, pdf }).invoice).toEqual(
      invoice,
    )
    expect(await createZugferdXml(invoice)).toContain(invoice.number)
    const generated = await generateZugferdPdf(pdf, invoice)
    expect(await extractZugferdXml(generated)).toContain(invoice.number)
    const { review: _review, ...missing } = invoice
    const falsified = {
      ...invoice,
      review: {
        ...invoice.review!,
        payment: { ...invoice.review!.payment, confirmed: false },
      },
    }
    const stale = { ...invoice, number: 'changed' }
    for (const { candidate, message } of [
      { candidate: missing, message: /ausdrücklich geprüft/ },
      { candidate: falsified, message: /Invalid input: expected true/ },
      { candidate: stale, message: /ausdrücklich geprüft/ },
    ]) {
      expect(() => parseVerifiedInvoice(candidate)).toThrow(message)
      expect(() =>
        parseGenerateEInvoiceRequest({
          invoice: candidate,
          pdf,
        }),
      ).toThrow(message)
      await expect(
        createZugferdXml(candidate as VerifiedInvoice),
      ).rejects.toThrow(message)
      await expect(
        generateZugferdPdf(pdf, candidate as VerifiedInvoice),
      ).rejects.toThrow(message)
    }
    expect(
      parseVerifiedInvoice(JSON.parse(JSON.stringify(invoice))).review,
    ).toEqual(invoice.review)
  }, 30_000)

  it.each(['Z', 'E', 'AE'] as const)(
    'requires explicit current %s review',
    (category) => {
      let draft = reviewPayment(zeroVatDraft(), 10000)
      expect(() => verifyInvoiceDraft(draft)).toThrow(/kategorie/i)
      draft.zeroVatCategory = { value: category, status: 'user-edited' }
      if (category !== 'Z') {
        draft.zeroVatExemptionReason = {
          value: 'Synthetic reason',
          status: 'user-edited',
        }
        draft.zeroVatReasonCategory = { value: category, status: 'user-edited' }
      }
      if (category === 'AE')
        draft.buyer.vatId = { value: 'DE123456789', status: 'user-edited' }
      draft = confirmPaymentReview(draft)
      expect(() => verifyInvoiceDraft(draft)).toThrow(/0-%-Positionen/)
      draft = confirmZeroVatReview(draft)
      const invoice = verifyInvoiceDraft(draft)
      expect(invoice.lines[0]?.vatCategory).toBe(category)
      expect(invoice.vatBreakdown[0]?.vatCategory).toBe(category)
      const { zeroVat: _zero, ...review } = invoice.review!
      expect(() => parseVerifiedInvoice({ ...invoice, review })).toThrow(/0-%/)
      expect(() =>
        parseVerifiedInvoice({
          ...invoice,
          review: {
            ...invoice.review,
            zeroVat: { ...invoice.review!.zeroVat, confirmed: false },
          },
        }),
      ).toThrow()
      draft.lines.push(structuredClone(draft.lines[0]!))
      expect(() => verifyInvoiceDraft(draft)).toThrow(/0-%-Positionen/)
    },
  )

  it('requires category-bound reason and buyer VAT ID for AE', () => {
    const draft = reviewPayment(zeroVatDraft(), 10000)
    draft.zeroVatCategory = { value: 'AE', status: 'user-edited' }
    draft.zeroVatExemptionReason = { value: 'Synthetic', status: 'user-edited' }
    draft.zeroVatReasonCategory = { value: 'E', status: 'user-edited' }
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Grund/)
    draft.zeroVatReasonCategory.value = 'AE'
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Umsatzsteuer-ID/)
  })

  it('keeps checklist and export zero-VAT rules aligned across review changes', () => {
    let draft = reviewPayment(zeroVatDraft(), 10000)
    const messages = () => validateInvoiceDraft(draft).map((issue) => issue.message)
    expect(messages()).toContain('0-%-Kategorie auswählen und zusammen mit den Positionen bestätigen')
    expect(() => verifyInvoiceDraft(draft)).toThrow(/kategorie/i)

    draft.zeroVatCategory = { value: 'AE', status: 'user-edited' }
    expect(messages()).toContain('Grund für die Steuerbefreiung bzw. Steuerschuldnerschaft angeben und prüfen')
    expect(messages()).toContain('Grund für die gewählte Umsatzsteuerkategorie erneut prüfen')
    expect(messages()).toContain('Umsatzsteuer-ID des Empfängers für Reverse Charge angeben und prüfen')
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Grund/)

    draft.zeroVatExemptionReason = { value: 'Synthetic', status: 'user-confirmed' }
    draft.zeroVatReasonCategory = { value: 'AE', status: 'user-confirmed' }
    draft.buyer.vatId = { value: 'DE123456789', status: 'user-confirmed' }
    draft = confirmPaymentReview(confirmZeroVatReview(draft))
    expect(messages().filter((message) => /0-%-Kategorie|Grund für die|Reverse Charge/.test(message))).toEqual([])
    expect(() => verifyInvoiceDraft(draft)).not.toThrow()

    draft.zeroVatExemptionReason.status = 'extracted'
    expect(messages()).toContain('Grund für die Steuerbefreiung bzw. Steuerschuldnerschaft angeben und prüfen')
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Grund/)
    draft.zeroVatExemptionReason.status = 'user-confirmed'
    draft.lines[0]!.description.value = 'Changed evidence'
    expect(messages()).toContain('0-%-Kategorie auswählen und zusammen mit den Positionen bestätigen')
    expect(() => verifyInvoiceDraft(draft)).toThrow(/0-%-Positionen/)
  })

  it('prompts on visible unresolved zero VAT without treating it as resolved for export', () => {
    const draft = reviewPayment(zeroVatDraft(), 10000)
    draft.lines[0]!.vatRateBasisPoints.status = 'extracted'
    draft.vatBreakdown[0]!.rateBasisPoints.status = 'extracted'
    draft.zeroVatCategory = { value: 'AE', status: 'extracted' }
    const messages = validateInvoiceDraft(draft).map((issue) => issue.message)
    expect(messages).toContain('0-%-Kategorie auswählen und zusammen mit den Positionen bestätigen')
    expect(messages).toContain('Umsatzsteuer-ID des Empfängers für Reverse Charge angeben und prüfen')
    try {
      verifyInvoiceDraft(draft)
      expect.fail('Unresolved VAT rates must prevent export')
    } catch (error) {
      expect(error).toBeInstanceOf(z.ZodError)
      if (!(error instanceof z.ZodError)) throw error
      expect(error.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'invalid_type', path: ['lines', 0, 'vatRateBasisPoints'] }),
        expect.objectContaining({ code: 'invalid_type', path: ['vatBreakdown', 0, 'rateBasisPoints'] }),
      ]))
    }
  })

  it('rejects mixed zero categories at the runtime schema boundary', () => {
    let draft = reviewPayment(zeroVatDraft(), 10000)
    draft.zeroVatCategory = { value: 'Z', status: 'user-edited' }
    draft = confirmZeroVatReview(draft)
    const invoice = verifyInvoiceDraft(draft)
    const mixed = {
      ...invoice,
      vatBreakdown: [
        {
          ...invoice.vatBreakdown[0],
          vatCategory: 'E',
          exemptionReason: 'Synthetic',
        },
      ],
    }
    expect(() => parseInvoice(mixed)).toThrow(/Unterschiedliche/)
  })
})
