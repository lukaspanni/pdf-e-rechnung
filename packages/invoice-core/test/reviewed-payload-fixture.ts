import {
  invoiceReviewBinding,
  parseInvoice,
  parseVerifiedInvoice,
} from '../src/index'

/** Synthetic transport fixture: the test explicitly supplies the compared amount. */
export function reviewedSyntheticPayload(
  value: unknown,
  payableMinor: number,
  reviewedZeroVat = false,
) {
  const invoice = parseInvoice(value)
  const evidence = {
    texts: invoice.payment.terms ? [invoice.payment.terms] : [],
    amounts: [],
  }
  const binding = invoiceReviewBinding(invoice, evidence)
  return parseVerifiedInvoice({
    ...invoice,
    review: {
      payment: {
        confirmed: true,
        payableMinor,
        binding,
        evidence,
      },
      ...(reviewedZeroVat
        ? {
            zeroVat: {
              confirmed: true,
              binding,
            },
          }
        : {}),
    },
  })
}
