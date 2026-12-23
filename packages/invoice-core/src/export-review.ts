import type { FieldSource, Invoice, InvoiceDraft } from './index'

/** Review bindings are change detectors, not proof of PDF agreement or authenticity. */
export function paymentReviewBinding(draft: InvoiceDraft): string {
  const {
    printedPayable: _payable,
    reviewBinding: _review,
    ...payment
  } = draft.payment
  return JSON.stringify([
    draft.documentIdentity,
    draft.number,
    draft.issueDate,
    draft.seller,
    draft.buyer,
    draft.currency,
    draft.grossTotalMinor,
    draft.dueDate,
    payment,
    draft.payment.printedPayable,
  ])
}

export function zeroVatReviewBinding(draft: InvoiceDraft): string {
  return JSON.stringify([
    draft.documentIdentity,
    draft.number,
    draft.seller,
    draft.buyer,
    draft.zeroVatCategory,
    draft.zeroVatExemptionReason,
    draft.zeroVatReasonCategory,
    draft.lines,
    draft.vatBreakdown,
    draft.duplicatePageProposals,
  ])
}

export function confirmPaymentReview(draft: InvoiceDraft): InvoiceDraft {
  return {
    ...draft,
    payment: { ...draft.payment, reviewBinding: paymentReviewBinding(draft) },
  }
}

export function confirmZeroVatReview(draft: InvoiceDraft): InvoiceDraft {
  return { ...draft, zeroVatReviewBinding: zeroVatReviewBinding(draft) }
}

/** Drop stale acknowledgements permanently; preserve all entered values. */
export function invalidateExportReviews(draft: InvoiceDraft): InvoiceDraft {
  const { reviewBinding, ...payment } = draft.payment
  const { zeroVatReviewBinding: zeroReview, ...rest } = draft
  if (
    (!reviewBinding || reviewBinding === paymentReviewBinding(draft)) &&
    (!zeroReview || zeroReview === zeroVatReviewBinding(draft))
  )
    return draft
  return {
    ...rest,
    ...(zeroReview && zeroReview === zeroVatReviewBinding(draft)
      ? { zeroVatReviewBinding: zeroReview }
      : {}),
    payment: {
      ...payment,
      ...(reviewBinding && reviewBinding === paymentReviewBinding(draft)
        ? { reviewBinding }
        : {}),
    },
  }
}

/** Preserve text and structured observations even when the displayed value was edited. */
export function paymentEvidence(draft: InvoiceDraft): {
  texts: Array<string>
  amounts: Array<number>
} {
  const terms = draft.payment.terms
  const field = draft.payment.conditions?.netPayableAmountMinor
  const sourceTexts = (source: FieldSource | undefined): Array<string> =>
    source
      ? [
          source.sourceText,
          ...(source.fragments?.map((fragment) => fragment.sourceText) ?? []),
        ]
      : []
  const texts = [
    terms.value,
    terms.extractedValue,
    terms.originalExtractedValue,
    ...sourceTexts(terms.source),
    terms.pdfEvidence?.value,
    ...sourceTexts(terms.pdfEvidence?.source),
    terms.competingEvidence?.value,
    ...sourceTexts(terms.competingEvidence?.source),
    ...(terms.competingEvidenceHistory?.map((item) => item.value) ?? []),
    ...(terms.competingEvidenceHistory?.flatMap((item) =>
      sourceTexts(item.source),
    ) ?? []),
    ...(terms.alternatives?.map((item) => item.value) ?? []),
    ...(terms.alternatives?.flatMap((item) => sourceTexts(item.source)) ?? []),
    ...sourceTexts(field?.source),
    ...sourceTexts(field?.pdfEvidence?.source),
    ...sourceTexts(field?.competingEvidence?.source),
    ...(field?.competingEvidenceHistory?.flatMap((item) =>
      sourceTexts(item.source),
    ) ?? []),
    ...(field?.alternatives?.flatMap((item) => sourceTexts(item.source)) ?? []),
  ].filter((value): value is string => typeof value === 'string')
  const amounts = [
    field?.value,
    field?.extractedValue,
    field?.originalExtractedValue,
    field?.pdfEvidence?.value,
    field?.competingEvidence?.value,
    ...(field?.competingEvidenceHistory?.map((item) => item.value) ?? []),
    ...(field?.alternatives?.map((item) => item.value) ?? []),
  ].filter(
    (value): value is number =>
      typeof value === 'number' && Number.isSafeInteger(value) && value >= 0,
  )
  return { texts: [...new Set(texts)], amounts: [...new Set(amounts)] }
}

export function clearExportReviews(draft: InvoiceDraft): InvoiceDraft {
  const { reviewBinding: _paymentReview, ...payment } = draft.payment
  const { zeroVatReviewBinding: _zeroReview, ...rest } = draft
  return { ...rest, payment }
}

/** Serialized binding catches stale transport data; it is deliberately not a signature. */
export function invoiceReviewBinding(
  invoice: Invoice,
  evidence = invoice.review?.payment.evidence,
): string {
  const { review: _review, ...body } = invoice
  return JSON.stringify([body, evidence])
}

/** Only explicit unconditional labels count; conditional Skonto remains conditional. */
export function unconditionalPaymentAmounts(text: string): Array<number> {
  const amounts: Array<number> = []
  const label =
    /(?:zahlbetrag\s+ohne\s+skonto|(?:voller|unverminderter)\s+zahlbetrag|zahlbetrag|restbetrag|offener\s+betrag|noch\s+zu\s+zahlen)\s*[:=]?\s*(\d{1,3}(?:[. ]\d{3})*|\d+)[,.](\d{2})(?!\d)/gi
  for (const match of text.matchAll(label)) {
    const before =
      text
        .slice(0, match.index)
        .split(/\n|;|\b(?:ansonsten|andernfalls|otherwise)\b/i)
        .at(-1) ?? ''
    const after =
      text
        .slice(match.index + match[0].length)
        .split(/\n|;|\b(?:ansonsten|andernfalls|otherwise)\b/i)[0] ?? ''
    const heading = match[0]
    if (
      !/ohne\s+skonto|(?:voller|unverminderter)\s+zahlbetrag/i.test(heading) &&
      (/skonto|(?:reduzierter|ermäßigter)\s*$/i.test(before) ||
        /\b(?:bei|mit|nach|abzüglich)\b[^;\n]*\bskonto\b/i.test(after))
    )
      continue
    const minor = Number(`${(match[1] ?? '').replace(/[. ]/g, '')}${match[2]}`)
    if (Number.isSafeInteger(minor)) amounts.push(minor)
  }
  return amounts
}
