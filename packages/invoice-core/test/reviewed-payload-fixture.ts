import {
  invoiceReviewBinding,
  parseInvoice,
  parseVerifiedInvoice,
  sourcePdfIdentity,
} from '../src/index'
import type { VerifiedInvoice } from '../src/index'

/** Hash of the tracked, synthetic test-data/sample-invoice.pdf. */
export const SAMPLE_PDF_IDENTITY =
  'sha256:7ac6573ae0f509b4648e3ab9e28a2c13b9469c6fdee13ef493d36a888e5f173c'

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
  const binding = invoiceReviewBinding(invoice, evidence, SAMPLE_PDF_IDENTITY)
  return parseVerifiedInvoice({
    ...invoice,
    review: {
      sourcePdfIdentity: SAMPLE_PDF_IDENTITY,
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

/** Simulates a new review against the exact synthetic PDF used by a test. */
export async function reviewSyntheticPdf(
  invoice: VerifiedInvoice,
  pdf: Uint8Array,
): Promise<VerifiedInvoice> {
  const identity = await sourcePdfIdentity(pdf)
  if (!identity || !invoice.review)
    throw new Error('Synthetic PDF identity unavailable')
  const binding = invoiceReviewBinding(
    invoice,
    invoice.review.payment.evidence,
    identity,
  )
  return parseVerifiedInvoice({
    ...invoice,
    review: {
      ...invoice.review,
      sourcePdfIdentity: identity,
      payment: { ...invoice.review.payment, binding },
      ...(invoice.review.zeroVat
        ? { zeroVat: { ...invoice.review.zeroVat, binding } }
        : {}),
    },
  })
}
