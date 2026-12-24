import type { InvoiceDraft } from './index'

type Vat = InvoiceDraft['vatBreakdown'][number]

/** Review is specific to the retained copies, their evidence and current values. */
function retainedCopySnapshot(
  draft: InvoiceDraft,
  vat: Vat,
): string | undefined {
  const fields = [
    vat.rateBasisPoints,
    vat.taxableAmountMinor,
    vat.taxAmountMinor,
  ]
  const sources = fields.flatMap((field) => [
    field.source,
    field.pdfEvidence?.source,
    field.competingEvidence?.source,
    ...(field.competingEvidenceHistory?.map((evidence) => evidence.source) ??
      []),
    ...(field.alternatives?.map((alternative) => alternative.source) ?? []),
  ])
  const copies = (draft.duplicatePageProposals ?? []).filter(
    (proposal) =>
      proposal.decision === 'kept' &&
      sources.some((source) => {
        if (!source) return false
        const pages = [
          source.page,
          ...(source.fragments ?? []).map((part) => part.page),
        ]
        return (
          pages.includes(proposal.originalPage) &&
          pages.includes(proposal.copyPage)
        )
      }),
  )
  if (!copies.length) return undefined
  const reviewedFields = fields.map((field) => {
    const pdfEvidence = field.pdfEvidence
    if (
      !pdfEvidence ||
      pdfEvidence.value !== field.extractedValue ||
      JSON.stringify(pdfEvidence.source) !== JSON.stringify(field.source)
    )
      return field
    const { pdfEvidence: _duplicateEvidence, ...reviewed } = field
    return reviewed
  })
  return JSON.stringify([copies, reviewedFields])
}

/** A collapsed observation needs an explicit review for retained pages. */
export function retainedVatCopyConflict(
  draft: InvoiceDraft,
  vat: Vat,
): boolean {
  const snapshot = retainedCopySnapshot(draft, vat)
  return snapshot !== undefined && snapshot !== vat.retainedCopyReview
}

export function confirmRetainedVatCopy(draft: InvoiceDraft, vat: Vat): Vat {
  const snapshot = retainedCopySnapshot(draft, vat)
  return snapshot ? { ...vat, retainedCopyReview: snapshot } : vat
}

/** Changing a copy decision invalidates earlier VAT-copy reviews. */
export function setDuplicatePageDecision(
  draft: InvoiceDraft,
  originalPage: number,
  copyPage: number,
  decision: 'collapsed' | 'kept',
): InvoiceDraft {
  const proposals = draft.duplicatePageProposals ?? []
  const proposal = proposals.find(
    (item) => item.originalPage === originalPage && item.copyPage === copyPage,
  )
  if (!proposal || proposal.decision === decision) return draft
  const updated = {
    ...draft,
    duplicatePageProposals: proposals.map((item) =>
      item === proposal ? { ...item, decision } : item,
    ),
  }
  return {
    ...updated,
    vatBreakdown: draft.vatBreakdown.map((vat) => {
      if (
        !vat.retainedCopyReview ||
        retainedCopySnapshot(updated, vat) === vat.retainedCopyReview
      )
        return vat
      const { retainedCopyReview: _review, ...next } = vat
      return next
    }),
  }
}

/** A rate is a stable identity only when it is unique on both sides. */
export function reconcileVatOccurrences(
  next: Array<Vat>,
  previous: Array<Vat>,
  merge: (current: Vat, old: Vat) => Vat,
): Array<Vat> {
  const rate = (vat: Vat) =>
    vat.rateBasisPoints.extractedValue ?? vat.rateBasisPoints.value
  const used = new Set<number>()
  const result = next.map((vat) => {
    const key = rate(vat)
    const oldMatches = previous.flatMap((item, index) =>
      key !== undefined && rate(item) === key ? [index] : [],
    )
    const nextMatches = next.filter(
      (item) => key !== undefined && rate(item) === key,
    )
    if (oldMatches.length === 1 && nextMatches.length === 1) {
      const index = oldMatches[0]!
      used.add(index)
      const old = previous[index]!
      return {
        ...merge(vat, old),
        ...(vat.reconciliationRequired || old.reconciliationRequired
          ? { reconciliationRequired: true }
          : {}),
        ...(old.retainedCopyReview
          ? { retainedCopyReview: old.retainedCopyReview }
          : {}),
      }
    }
    return oldMatches.length ? { ...vat, reconciliationRequired: true } : vat
  })
  previous.forEach((vat, index) => {
    if (used.has(index)) return
    const edited = [
      vat.rateBasisPoints,
      vat.taxableAmountMinor,
      vat.taxAmountMinor,
    ].some(
      (field) =>
        field.status === 'user-edited' || field.status === 'user-confirmed',
    )
    if (
      !vat.rateBasisPoints.source &&
      !next.some((item) => rate(item) === rate(vat))
    )
      result.push(vat)
    else if (edited) result.push({ ...vat, reconciliationRequired: true })
  })
  return result
}
