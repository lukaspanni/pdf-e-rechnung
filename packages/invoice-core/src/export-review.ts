import { unconditionalPaymentAmounts } from './payable-observations'
import type {
  FieldSource,
  Invoice,
  InvoiceDraft,
  PayableSourceObservation,
} from './index'

export { unconditionalPaymentAmounts } from './payable-observations'

/** Preserve historical observations and duplicate occurrences without multiplying retries. */
export function mergePayableObservations(
  previous: Array<PayableSourceObservation>,
  latest: Array<PayableSourceObservation>,
): Array<PayableSourceObservation> {
  const result = [...previous]
  const seen = new Map<string, number>()
  for (const item of latest) {
    const key = JSON.stringify(item)
    const occurrence = (seen.get(key) ?? 0) + 1
    seen.set(key, occurrence)
    if (
      result.filter((other) => JSON.stringify(other) === key).length <
      occurrence
    )
      result.push(item)
  }
  return result
}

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
    draft.duplicatePageProposals ?? [],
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
  observations: NonNullable<InvoiceDraft['payment']['payableObservations']>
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
  return {
    texts: [...new Set(texts)],
    amounts: [...new Set(amounts)],
    observations: draft.payment.payableObservations ?? [],
  }
}

/** One predicate shared by draft verification and its actionable checklist. */
export function draftPaymentReviewIssue(
  draft: InvoiceDraft,
): string | undefined {
  const field = draft.payment.printedPayable
  const payable = field?.value
  if (
    !field ||
    payable === undefined ||
    !Number.isSafeInteger(payable) ||
    payable < 0 ||
    field.extractionMethod !== 'user' ||
    !['user-edited', 'user-confirmed'].includes(field.status)
  )
    return 'Unbedingten Zahlbetrag selbst aus der PDF eingeben.'
  if (draft.grossTotalMinor.value !== payable)
    return 'Zahlbetrag weicht von der Bruttosumme ab; Anzahlungen und Rundungen werden nicht unterstützt.'
  const evidence = paymentEvidence(draft)
  if (evidence.observations.some((item) => item.ambiguous))
    return 'Mehrdeutige Zuordnung eines Zahlbetrags in der PDF; Export nicht unterstützt.'
  if (
    [
      ...evidence.amounts,
      ...evidence.observations.map((item) => item.amountMinor),
      ...evidence.texts.flatMap(unconditionalPaymentAmounts),
    ].some((amount) => amount !== payable)
  )
    return 'Zahlungsdaten enthalten einen widersprechenden unbedingten Zahlbetrag. Rechnung und Zahlungsdaten prüfen; Export nicht unterstützt.'
  if (
    !draft.payment.reviewBinding ||
    draft.payment.reviewBinding !== paymentReviewBinding(draft)
  )
    return 'Bruttosumme, Währung, unbedingten Zahlbetrag und Zahlungsdaten mit der aktuellen PDF vergleichen und bestätigen.'
  return undefined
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
  sourceIdentity = invoice.review?.sourcePdfIdentity,
): string {
  const { review: _review, ...body } = invoice
  return JSON.stringify([body, evidence, sourceIdentity])
}
