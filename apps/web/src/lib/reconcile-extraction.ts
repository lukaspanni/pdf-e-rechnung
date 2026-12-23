import {
  invalidateExportReviews,
  isSourcePdfIdentity,
  matchOccurrence,
  mergePayableObservations,
  occurrenceSourceKey,
  reconcileVatOccurrences,
  refreshPaymentConditions,
  tombstoneDisposition,
} from '@app/invoice-core'
import type { DraftField, DraftParty, InvoiceDraft } from '@app/invoice-core'

export function extractionLineSourceKey(
  line: InvoiceDraft['lines'][number],
): string | undefined {
  return occurrenceSourceKey(line)
}

export function extractionLineKey(
  line: InvoiceDraft['lines'][number],
): string | undefined {
  const source = extractionLineSourceKey(line)
  if (source)
    return JSON.stringify([
      source,
      line.description.extractedValue ?? line.description.value,
    ])
  return undefined
}

/** Reconcile completed extraction with the current reviewer state, not the run snapshot. */
export function reconcileExtraction(
  extracted: InvoiceDraft,
  current: InvoiceDraft | null,
): InvoiceDraft {
  if (!current) return extracted
  // The UI clears the draft on file selection. Two identity-less retry results
  // may reconcile visible evidence, but can never retain export reviews.
  if (current.documentIdentity !== extracted.documentIdentity)
    return extracted
  const sameDocument = Boolean(
    current.documentIdentity &&
    extracted.documentIdentity &&
    current.documentIdentity === extracted.documentIdentity,
  )
  const samePdf = Boolean(
    sameDocument &&
    isSourcePdfIdentity(current.sourcePdfIdentity) &&
    current.sourcePdfIdentity === current.documentIdentity &&
    extracted.sourcePdfIdentity === current.sourcePdfIdentity,
  )
  const field = <T>(
    next: DraftField<T>,
    previous: DraftField<T>,
    refreshSource = false,
  ): DraftField<T> => {
    if (
      previous.status === 'profile-suggested' &&
      next.status === 'missing' &&
      next.value === undefined
    )
      return previous
    if (
      previous.status !== 'user-edited' &&
      previous.status !== 'user-confirmed'
    )
      return next
    if (
      next.value === undefined ||
      (next.status !== 'extracted' && next.status !== 'uncertain')
    ) {
      return previous.pdfEvidence || previous.extractedValue !== undefined
        ? { ...previous, latestEvidenceMissing: true }
        : previous
    }
    const evidence = {
      value: next.value,
      ...(next.source ? { source: next.source } : {}),
    }
    const priorValue = previous.pdfEvidence?.value ?? previous.extractedValue
    const priorSource = previous.pdfEvidence?.source ?? previous.source
    if (
      !previous.latestEvidenceMissing &&
      !previous.competingEvidence &&
      (next.value === priorValue ||
        (priorValue === undefined && next.value === previous.value)) &&
      JSON.stringify(next.source ?? null) ===
        JSON.stringify(priorSource ?? null)
    )
      return previous
    const conflict = next.value !== previous.value && next.value !== priorValue
    const history = [...(previous.competingEvidenceHistory ?? [])]
    if (
      conflict &&
      previous.competingEvidence &&
      JSON.stringify(previous.competingEvidence) !== JSON.stringify(evidence) &&
      !history.some(
        (item) =>
          JSON.stringify(item) === JSON.stringify(previous.competingEvidence),
      )
    )
      history.push(previous.competingEvidence)
    const { latestEvidenceMissing: _missing, ...rest } = previous
    return {
      ...rest,
      ...(refreshSource && next.source ? { source: next.source } : {}),
      pdfEvidence: evidence,
      ...(history.length ? { competingEvidenceHistory: history } : {}),
      ...(previous.competingEvidence || conflict
        ? {
            competingEvidence: conflict ? evidence : previous.competingEvidence,
          }
        : {}),
    }
  }
  const party = (next: DraftParty, previous: DraftParty): DraftParty => ({
    name: field(next.name, previous.name),
    street: field(next.street, previous.street),
    postalCode: field(next.postalCode, previous.postalCode),
    city: field(next.city, previous.city),
    countryCode: field(next.countryCode, previous.countryCode),
    ...(next.vatId || previous.vatId
      ? {
          vatId: field(
            next.vatId ?? { status: 'missing' },
            previous.vatId ?? { status: 'missing' },
          ),
        }
      : {}),
  })

  // Source identity and tombstones retain user deletions while allowing genuinely
  // new PDF lines to appear on retries.
  const lineKey = extractionLineKey
  const matched = new Set<number>()
  const removed = sameDocument ? [...(current.removedLineKeys ?? [])] : []
  const lines = extracted.lines.flatMap((match) => {
    const key = lineKey(match)
    const source = extractionLineSourceKey(match)
    const disposition = tombstoneDisposition(
      match,
      extracted.lines,
      sameDocument ? (current.removedLineSources ?? []) : [],
      sameDocument ? (current.removedLineContexts ?? []) : [],
    )
    if (disposition === 'removed') return []
    if (disposition === 'ambiguous')
      return [{ ...match, reconciliationRequired: true }]
    const removedIndex =
      key &&
      extracted.lines.filter((item) => lineKey(item) === key).length === 1
        ? removed.indexOf(key)
        : -1
    if (removedIndex >= 0) {
      removed.splice(removedIndex, 1)
      return []
    }
    if (
      source &&
      sameDocument &&
      current.removedLineSources?.includes(source) &&
      extracted.lines.filter((item) => extractionLineSourceKey(item) === source)
        .length === 1
    )
      return []
    const index = sameDocument
      ? matchOccurrence({
          line: match,
          candidates: current.lines,
          peers: extracted.lines,
        })
      : undefined
    const line = index === undefined ? undefined : current.lines[index]
    if (!line || index === undefined) return [match]
    matched.add(index)
    return [
      {
        ...(line.manualId ? { manualId: line.manualId } : {}),
        ...(match.occurrence ? { occurrence: match.occurrence } : {}),
        ...(line.reconciliationRequired || match.reconciliationRequired
          ? { reconciliationRequired: true }
          : {}),
        description: field(match.description, line.description, true),
        quantity: field(match.quantity, line.quantity, true),
        unitCode: field(match.unitCode, line.unitCode, true),
        unitPriceMinor: field(match.unitPriceMinor, line.unitPriceMinor, true),
        ...(match.priceBasisQuantity || line.priceBasisQuantity
          ? {
              priceBasisQuantity: field(
                match.priceBasisQuantity ?? { status: 'missing' },
                line.priceBasisQuantity ?? { status: 'missing' },
                true,
              ),
            }
          : {}),
        netAmountMinor: field(match.netAmountMinor, line.netAmountMinor, true),
        vatRateBasisPoints: field(
          match.vatRateBasisPoints,
          line.vatRateBasisPoints,
          true,
        ),
      },
    ]
  })
  current.lines.forEach((line, index) => {
    if (matched.has(index)) return
    const fields = [
      line.description,
      line.quantity,
      line.unitCode,
      line.unitPriceMinor,
      line.netAmountMinor,
      line.vatRateBasisPoints,
      line.priceBasisQuantity,
    ]
    const edited = fields.some(
      (item) =>
        item?.status === 'user-edited' || item?.status === 'user-confirmed',
    )
    if (!extractionLineSourceKey(line)) lines.push(line)
    else if (edited) lines.push({ ...line, reconciliationRequired: true })
  })
  const vatBreakdown = reconcileVatOccurrences(
    extracted.vatBreakdown.filter(
      (vat) =>
        vat.rateBasisPoints.value === undefined ||
        !current.removedVatRates?.includes(vat.rateBasisPoints.value),
    ),
    current.vatBreakdown,
    (match, vat) => ({
      ...(match.reconciliationRequired || vat.reconciliationRequired
        ? { reconciliationRequired: true }
        : {}),
      rateBasisPoints: field(match.rateBasisPoints, vat.rateBasisPoints, true),
      taxableAmountMinor: field(
        match.taxableAmountMinor,
        vat.taxableAmountMinor,
        true,
      ),
      taxAmountMinor: field(match.taxAmountMinor, vat.taxAmountMinor, true),
    }),
  )
  const {
    sourcePdfIdentity: _sourceIdentity,
    zeroVatReviewBinding: _zeroReview,
    ...prior
  } = current
  const result: InvoiceDraft = {
    ...prior,
    ...(extracted.sourcePdfIdentity
      ? { sourcePdfIdentity: extracted.sourcePdfIdentity }
      : {}),
    ...(samePdf && current.zeroVatReviewBinding
      ? { zeroVatReviewBinding: current.zeroVatReviewBinding }
      : {}),
    ...(extracted.documentIdentity
      ? { documentIdentity: extracted.documentIdentity }
      : {}),
    number: field(extracted.number, current.number),
    issueDate: field(extracted.issueDate, current.issueDate),
    deliveryDate: field(extracted.deliveryDate, current.deliveryDate),
    dueDate: field(extracted.dueDate, current.dueDate),
    currency: field(extracted.currency, current.currency),
    seller: party(extracted.seller, current.seller),
    buyer: party(extracted.buyer, current.buyer),
    lines,
    ...(!sameDocument
      ? { removedLineKeys: [], removedLineSources: [], removedLineContexts: [] }
      : {}),
    duplicatePageProposals: (extracted.duplicatePageProposals ?? []).map(
      (proposal) => {
        const previous =
          sameDocument &&
          current.duplicatePageProposals?.find(
            (item) =>
              item.originalPage === proposal.originalPage &&
              item.copyPage === proposal.copyPage &&
              item.fingerprint === proposal.fingerprint,
          )
        return previous
          ? { ...proposal, decision: previous.decision }
          : proposal
      },
    ),
    vatBreakdown,
    netTotalMinor: field(extracted.netTotalMinor, current.netTotalMinor),
    taxTotalMinor: field(extracted.taxTotalMinor, current.taxTotalMinor),
    grossTotalMinor: field(extracted.grossTotalMinor, current.grossTotalMinor),
    payment: {
      iban: field(extracted.payment.iban, current.payment.iban),
      bic: field(
        extracted.payment.bic ?? { status: 'missing' },
        current.payment.bic ?? { status: 'missing' },
      ),
      reference: field(extracted.payment.reference, current.payment.reference),
      terms: field(extracted.payment.terms, current.payment.terms),
      ...(samePdf && current.payment.printedPayable
        ? { printedPayable: current.payment.printedPayable }
        : {}),
      ...(samePdf && current.payment.reviewBinding
        ? { reviewBinding: current.payment.reviewBinding }
        : {}),
      ...(extracted.payment.latestPayableObservations
        ? {
            latestPayableObservations:
              extracted.payment.latestPayableObservations,
          }
        : {}),
      ...(extracted.payment.payableObservations ||
      (samePdf && current.payment.payableObservations)
        ? {
            payableObservations: mergePayableObservations(
              samePdf ? (current.payment.payableObservations ?? []) : [],
              extracted.payment.payableObservations ?? [],
            ),
          }
        : {}),
      ...(current.payment.derivedDueDate
        ? { derivedDueDate: current.payment.derivedDueDate }
        : {}),
    },
  }
  return invalidateExportReviews(refreshPaymentConditions(result, current))
}
