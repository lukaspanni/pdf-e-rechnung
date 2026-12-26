import {
  confirmDraftField,
  effectiveInvoiceLines,
  paymentAnchorIssue,
  retainedVatCopyConflict,
  reviewedInvoiceDate,
  validateInvoiceDraft,
} from '@app/invoice-core'
import { draftFieldLocation, remapInvoiceLinePath } from './invoice-editor-path'
import type {
  DraftField,
  DraftValidationIssue,
  InvoiceDraft,
} from '@app/invoice-core'
import { fieldNeedsReview } from '@/lib/review'

export type BulkConfirmationCandidate = {
  path: string
  field: DraftField<unknown>
}

export type BulkConfirmSection =
  | 'general'
  | 'seller'
  | 'buyer'
  | 'lines'
  | 'vatBreakdown'
  | 'totals'
  | 'payment'

export type BulkConfirmationPlan = {
  sourceDraft: InvoiceDraft
  sourceLines: InvoiceDraft['lines']
  sourceLineFingerprints: Array<string>
  section: BulkConfirmSection
  snapshots: Array<{ path: string; fingerprint: string }>
  sectionFingerprint?: string
}

export function bulkConfirmationCandidates(
  draft: InvoiceDraft,
  section: BulkConfirmSection,
): Array<BulkConfirmationCandidate> {
  const candidates: Array<BulkConfirmationCandidate> = []
  const add = <T>(path: string, field: DraftField<T> | undefined) => {
    if (field) candidates.push({ path, field })
  }

  switch (section) {
    case 'general':
      add('number', draft.number)
      add('issueDate', draft.issueDate)
      add('deliveryDate', draft.deliveryDate)
      add('dueDate', draft.dueDate)
      add('currency', draft.currency)
      break
    case 'seller':
      add('seller.name', draft.seller.name)
      add('seller.street', draft.seller.street)
      add('seller.postalCode', draft.seller.postalCode)
      add('seller.city', draft.seller.city)
      add('seller.countryCode', draft.seller.countryCode)
      add('seller.vatId', draft.seller.vatId)
      break
    case 'buyer':
      add('buyer.name', draft.buyer.name)
      add('buyer.street', draft.buyer.street)
      add('buyer.postalCode', draft.buyer.postalCode)
      add('buyer.city', draft.buyer.city)
      add('buyer.countryCode', draft.buyer.countryCode)
      break
    case 'lines': {
      const visibleLines = new Set(effectiveInvoiceLines(draft))
      draft.lines.forEach((line, index) => {
        if (!visibleLines.has(line)) return
        add(`lines.${index}.description`, line.description)
        add(`lines.${index}.quantity`, line.quantity)
        add(`lines.${index}.unitCode`, line.unitCode)
        add(`lines.${index}.unitPriceMinor`, line.unitPriceMinor)
        add(`lines.${index}.priceBasisQuantity`, line.priceBasisQuantity)
        add(`lines.${index}.netAmountMinor`, line.netAmountMinor)
        add(`lines.${index}.vatRateBasisPoints`, line.vatRateBasisPoints)
      })
      break
    }
    case 'vatBreakdown':
      draft.vatBreakdown.forEach((vat, index) => {
        add(`vatBreakdown.${index}.rateBasisPoints`, vat.rateBasisPoints)
        add(`vatBreakdown.${index}.taxableAmountMinor`, vat.taxableAmountMinor)
        add(`vatBreakdown.${index}.taxAmountMinor`, vat.taxAmountMinor)
      })
      break
    case 'totals':
      add('netTotalMinor', draft.netTotalMinor)
      add('taxTotalMinor', draft.taxTotalMinor)
      add('grossTotalMinor', draft.grossTotalMinor)
      break
    case 'payment':
      add('payment.iban', draft.payment.iban)
      add('payment.bic', draft.payment.bic)
      add('payment.reference', draft.payment.reference)
      add('payment.terms', draft.payment.terms)
      add('payment.conditions.discount', draft.payment.conditions?.discount)
      add('payment.conditions.net', draft.payment.conditions?.net)
      add(
        'payment.conditions.discountAmountMinor',
        draft.payment.conditions?.discountAmountMinor,
      )
      add(
        'payment.conditions.discountedPayableAmountMinor',
        draft.payment.conditions?.discountedPayableAmountMinor,
      )
      add(
        'payment.conditions.netPayableAmountMinor',
        draft.payment.conditions?.netPayableAmountMinor,
      )
      break
    default: {
      const exhaustive: never = section
      return exhaustive
    }
  }

  return candidates
}

const safetyReviewPaths = new Set([
  'payment.printedPayable',
  'payment.reviewBinding',
  'zeroVatCategory',
  'zeroVatExemptionReason',
  'zeroVatReasonCategory',
  'zeroVatReviewBinding',
  'buyer.vatId',
])

function hasValue(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'object') return Object.keys(value).length > 0
  return true
}

function hasBlockingValidationIssue(
  path: string,
  issues: ReadonlyArray<DraftValidationIssue>,
): boolean {
  return issues.some((issue) => {
    if (issue.severity !== 'error') return false
    if (
      issue.path === path &&
      issue.message === 'Pflichtangabe eingeben oder bestätigen'
    )
      return false
    return path === issue.path || path.startsWith(`${issue.path}.`)
  })
}

function isSpecialReviewPath(path: string): boolean {
  return (
    safetyReviewPaths.has(path) ||
    path.startsWith('duplicatePageProposals.') ||
    path.startsWith('zeroVat')
  )
}

function isBulkReviewablePath(path: string, draft: InvoiceDraft): boolean {
  if (isSpecialReviewPath(path)) return false

  const lineMatch = /^lines\.(\d+)\./.exec(path)
  if (lineMatch) {
    const line = draft.lines[Number(lineMatch[1])]
    if (
      !line ||
      !effectiveInvoiceLines(draft).includes(line) ||
      line.reconciliationRequired
    )
      return false
  }

  const vatMatch = /^vatBreakdown\.(\d+)\./.exec(path)
  if (vatMatch) {
    const vat = draft.vatBreakdown[Number(vatMatch[1])]
    if (
      !vat ||
      vat.reconciliationRequired ||
      retainedVatCopyConflict(draft, vat)
    )
      return false
  }

  if (path === 'payment.conditions.discount') {
    if (
      paymentAnchorIssue(
        draft.payment.conditions?.discount?.value,
        reviewedInvoiceDate(draft.issueDate),
      )
    )
      return false
  }
  if (path === 'payment.conditions.net') {
    if (
      paymentAnchorIssue(
        draft.payment.conditions?.net?.value,
        reviewedInvoiceDate(draft.issueDate),
      )
    )
      return false
  }

  return true
}

/**
 * Returns only ordinary, populated field paths that are safe for a section
 * bulk-confirm action. Call with paths derived from the current draft; this
 * helper never changes fields or satisfies invoice-level safety reviews.
 */
export function eligibleBulkConfirmationPaths({
  draft,
  candidates,
  validationIssues: suppliedValidationIssues,
}: {
  draft: InvoiceDraft
  candidates: ReadonlyArray<BulkConfirmationCandidate>
  validationIssues?: ReadonlyArray<DraftValidationIssue>
}): Array<string> {
  const eligible = new Set<string>()
  const validationIssues =
    suppliedValidationIssues ?? validateInvoiceDraft(draft)

  for (const { path, field } of candidates) {
    if (!isBulkReviewablePath(path, draft)) continue
    const location = draftFieldLocation(draft, path)
    if (!location || location.target[location.key] !== field) continue

    if (
      !fieldNeedsReview(path, field) ||
      !hasValue(field.value) ||
      field.origin === 'settings-profile' ||
      field.competingEvidence ||
      field.latestEvidenceMissing ||
      hasBlockingValidationIssue(path, validationIssues)
    )
      continue

    eligible.add(path)
  }

  return [...eligible]
}

export function createBulkConfirmationPlan({
  draft,
  section,
  validationIssues,
}: {
  draft: InvoiceDraft
  section: BulkConfirmSection
  validationIssues: ReadonlyArray<DraftValidationIssue>
}): BulkConfirmationPlan {
  const candidates = bulkConfirmationCandidates(draft, section)
  const eligible = new Set(
    eligibleBulkConfirmationPaths({ draft, candidates, validationIssues }),
  )
  return {
    sourceDraft: draft,
    sourceLines: [...draft.lines],
    sourceLineFingerprints: draft.lines.map((line) => JSON.stringify(line)),
    section,
    snapshots: candidates.flatMap(({ path, field }) =>
      eligible.has(path) ? [{ path, fingerprint: JSON.stringify(field) }] : [],
    ),
    ...(section === 'vatBreakdown'
      ? { sectionFingerprint: JSON.stringify(draft.vatBreakdown) }
      : {}),
  }
}

/** Confirms only click-time field/evidence snapshots still eligible now. */
export function confirmBulkSection({
  draft,
  plan,
}: {
  draft: InvoiceDraft
  plan: BulkConfirmationPlan
}): { draft: InvoiceDraft; confirmedPaths: Array<string> } {
  if (
    plan.sectionFingerprint !== undefined &&
    plan.sectionFingerprint !== JSON.stringify(draft.vatBreakdown)
  )
    return { draft, confirmedPaths: [] }
  if (
    plan.section === 'lines' &&
    plan.sourceLines.some(
      (line, index) =>
        JSON.stringify(line) !== plan.sourceLineFingerprints[index],
    )
  )
    return { draft, confirmedPaths: [] }

  const candidates = bulkConfirmationCandidates(draft, plan.section)
  const snapshots = plan.snapshots.flatMap((snapshot) => {
    const path =
      plan.section === 'lines'
        ? remapInvoiceLinePath(snapshot.path, plan.sourceLines, draft.lines)
        : snapshot.path
    if (!path) return []
    const candidate = candidates.find((item) => item.path === path)
    return candidate && JSON.stringify(candidate.field) === snapshot.fingerprint
      ? [candidate]
      : []
  })
  const validationIssues = validateInvoiceDraft(draft)
  const confirmedPaths = eligibleBulkConfirmationPaths({
    draft,
    candidates: snapshots,
    validationIssues,
  })
  if (!confirmedPaths.length) return { draft, confirmedPaths }

  const confirmed = new Set(confirmedPaths)
  const next = structuredClone(draft)
  for (const candidate of candidates) {
    if (!confirmed.has(candidate.path)) continue
    const location = draftFieldLocation(next, candidate.path)
    if (location)
      location.target[location.key] = confirmDraftField(candidate.field)
  }

  return { draft: next, confirmedPaths }
}
