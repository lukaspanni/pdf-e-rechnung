import {
  confirmDraftField,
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

export type BulkConfirmNonLineSection = Exclude<BulkConfirmSection, 'lines'>

type BulkConfirmationPlanFields = {
  sourceDraft: InvoiceDraft
  sourceLines: InvoiceDraft['lines']
  sourceLineFingerprints: Array<string>
  snapshots: Array<{ path: string; fingerprint: string }>
  sectionFingerprint?: string
}

export type BulkConfirmationPlan = BulkConfirmationPlanFields &
  BulkConfirmationTarget

export type BulkConfirmationTarget =
  | { section: 'lines'; lineIndex: number }
  | { section: BulkConfirmNonLineSection }

type BulkConfirmationEvaluationInput = {
  draft: InvoiceDraft
  validationIssues: ReadonlyArray<DraftValidationIssue>
} & BulkConfirmationTarget

function isValidLineIndex(
  draft: InvoiceDraft,
  lineIndex: number | undefined,
): lineIndex is number {
  return (
    lineIndex !== undefined &&
    Number.isSafeInteger(lineIndex) &&
    lineIndex >= 0 &&
    lineIndex < draft.lines.length
  )
}

function isVisibleInvoiceLine(draft: InvoiceDraft, index: number): boolean {
  const line = draft.lines[index]
  if (!line) return false
  const page = line.occurrence?.page
  // Mirrors invoice-core's effectiveInvoiceLines copy-page rule.
  // Inline lookup avoids scanning every line for each scoped control.
  return (
    page === undefined ||
    !draft.duplicatePageProposals?.some(
      (proposal) => proposal.decision !== 'kept' && proposal.copyPage === page,
    )
  )
}

function buildBulkConfirmationCandidates(
  draft: InvoiceDraft,
  section: BulkConfirmSection,
  lineIndex: number | undefined,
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
      const addLine = (line: InvoiceDraft['lines'][number], index: number) => {
        if (!isVisibleInvoiceLine(draft, index)) return
        add(`lines.${index}.description`, line.description)
        add(`lines.${index}.quantity`, line.quantity)
        add(`lines.${index}.unitCode`, line.unitCode)
        add(`lines.${index}.unitPriceMinor`, line.unitPriceMinor)
        add(`lines.${index}.priceBasisQuantity`, line.priceBasisQuantity)
        add(`lines.${index}.netAmountMinor`, line.netAmountMinor)
        add(`lines.${index}.vatRateBasisPoints`, line.vatRateBasisPoints)
      }
      if (lineIndex !== undefined) {
        const line = draft.lines[lineIndex]
        if (line) addLine(line, lineIndex)
      } else {
        draft.lines.forEach(addLine)
      }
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

export function bulkConfirmationCandidates(
  draft: InvoiceDraft,
  section: BulkConfirmNonLineSection,
): Array<BulkConfirmationCandidate>
export function bulkConfirmationCandidates(
  draft: InvoiceDraft,
  section: 'lines',
  lineIndex: number,
): Array<BulkConfirmationCandidate>
export function bulkConfirmationCandidates(
  draft: InvoiceDraft,
  section: BulkConfirmSection,
  lineIndex?: number,
): Array<BulkConfirmationCandidate> {
  if (section === 'lines' && !isValidLineIndex(draft, lineIndex)) return []
  return buildBulkConfirmationCandidates(draft, section, lineIndex)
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

function requiresIndividualCountryReview(
  path: string,
  field: DraftField<unknown>,
): boolean {
  const isPartyCountry =
    path === 'seller.countryCode' || path === 'buyer.countryCode'
  return (
    isPartyCountry &&
    ((field.origin === 'settings-default' &&
      field.status === 'profile-suggested') ||
      field.status === 'uncertain' ||
      field.status === 'extracted' ||
      Boolean(field.alternatives?.length))
  )
}

function isBulkReviewablePath(path: string, draft: InvoiceDraft): boolean {
  if (isSpecialReviewPath(path)) return false

  const lineMatch = /^lines\.(\d+)\./.exec(path)
  if (lineMatch) {
    const index = Number(lineMatch[1])
    const line = draft.lines[index]
    if (
      !line ||
      !isVisibleInvoiceLine(draft, index) ||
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
function eligibleBulkConfirmationPathSet({
  draft,
  candidates,
  validationIssues: suppliedValidationIssues,
}: {
  draft: InvoiceDraft
  candidates: ReadonlyArray<BulkConfirmationCandidate>
  validationIssues?: ReadonlyArray<DraftValidationIssue>
}): Set<string> {
  const eligible = new Set<string>()
  const validationIssues =
    suppliedValidationIssues ?? validateInvoiceDraft(draft)

  for (const { path, field } of candidates) {
    if (!isBulkReviewablePath(path, draft)) continue
    const location = draftFieldLocation(draft, path)
    if (!location || location.target[location.key] !== field) continue

    if (
      !fieldNeedsReview(path, field) ||
      field.reviewRequired ||
      !hasValue(field.value) ||
      field.origin === 'settings-profile' ||
      requiresIndividualCountryReview(path, field) ||
      field.competingEvidence ||
      field.latestEvidenceMissing ||
      hasBlockingValidationIssue(path, validationIssues)
    )
      continue

    eligible.add(path)
  }

  return eligible
}

export function eligibleBulkConfirmationPaths(input: {
  draft: InvoiceDraft
  candidates: ReadonlyArray<BulkConfirmationCandidate>
  validationIssues?: ReadonlyArray<DraftValidationIssue>
}): Array<string> {
  return [...eligibleBulkConfirmationPathSet(input)]
}

export function eligibleBulkConfirmationCount(
  input: BulkConfirmationEvaluationInput,
): number {
  const { draft, section, validationIssues } = input
  const candidates =
    section === 'lines'
      ? bulkConfirmationCandidates(draft, 'lines', input.lineIndex)
      : bulkConfirmationCandidates(draft, section)
  return eligibleBulkConfirmationPathSet({
    draft,
    candidates,
    validationIssues,
  }).size
}

export function createBulkConfirmationPlan(
  input: BulkConfirmationEvaluationInput,
): BulkConfirmationPlan | undefined {
  const { draft, section, validationIssues } = input
  if (section === 'lines' && !isValidLineIndex(draft, input.lineIndex))
    return undefined

  const candidates =
    section === 'lines'
      ? bulkConfirmationCandidates(draft, 'lines', input.lineIndex)
      : bulkConfirmationCandidates(draft, section)
  const eligible = eligibleBulkConfirmationPathSet({
    draft,
    candidates,
    validationIssues,
  })
  return {
    sourceDraft: draft,
    sourceLines: [...draft.lines],
    sourceLineFingerprints: draft.lines.map((line) => JSON.stringify(line)),
    ...(section === 'lines'
      ? { section, lineIndex: input.lineIndex }
      : { section }),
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

  // Resolve remapped paths against all current lines; plans themselves stay scoped.
  const candidates =
    plan.section === 'lines'
      ? buildBulkConfirmationCandidates(draft, 'lines', undefined)
      : bulkConfirmationCandidates(draft, plan.section)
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
  for (const candidate of snapshots) {
    if (!confirmed.has(candidate.path)) continue
    const location = draftFieldLocation(next, candidate.path)
    if (location)
      location.target[location.key] = confirmDraftField(candidate.field)
  }

  return { draft: next, confirmedPaths }
}
