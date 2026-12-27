import { matchOccurrence } from '@app/invoice-core'
import { defaultLineDefaults } from './extraction-settings'
import { reconcileExtraction } from './reconcile-extraction'
import type { DraftField, InvoiceDraft } from '@app/invoice-core'
import type { ExtractionSettings } from './extraction-settings'

/** Use the calendar date in the user's time zone, not the UTC date. */
export function localCalendarDate(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function genuinelyMissing<T>(field: DraftField<T>): boolean {
  return (
    field.status === 'missing' &&
    (field.value === undefined || field.value === '') &&
    field.extractedValue === undefined &&
    field.originalExtractedValue === undefined &&
    !field.source &&
    !field.pdfEvidence &&
    !field.competingEvidence &&
    !field.competingEvidenceHistory?.length &&
    !field.alternatives?.length &&
    !field.latestEvidenceMissing &&
    !field.origin &&
    !field.extractionMethod
  )
}

function untouchedSuggestion<T>(
  field: DraftField<T>,
  origin: 'settings-profile' | 'settings-default',
): boolean {
  return (
    field.origin === origin &&
    field.status === 'profile-suggested' &&
    field.extractedValue === undefined &&
    field.originalExtractedValue === undefined &&
    !field.extractionMethod &&
    !field.originalExtractionMethod &&
    !field.confidence &&
    !field.source &&
    !field.pdfEvidence &&
    !field.competingEvidence &&
    !field.competingEvidenceHistory?.length &&
    !field.alternatives?.length &&
    !field.latestEvidenceMissing
  )
}

function suggest<T>(field: DraftField<T>, value: T | null): DraftField<T> {
  if (untouchedSuggestion(field, 'settings-default')) {
    return value === null
      ? { status: 'missing' }
      : { value, status: 'profile-suggested', origin: 'settings-default' }
  }
  return value !== null && genuinelyMissing(field)
    ? { value, status: 'profile-suggested', origin: 'settings-default' }
    : field
}

/** Suggestions carry no PDF evidence and never replace reviewer decisions. */
export function applyInvoiceDefaults(
  draft: InvoiceDraft,
  settings: ExtractionSettings,
  today: string,
): InvoiceDraft {
  const defaults = settings.lineDefaults ?? defaultLineDefaults
  const sellerCountryProfile = settings.sellerProfile?.countryCode?.trim()
  const sellerCountry = draft.seller.countryCode
  const sellerCountryWithoutRemovedProfile =
    !sellerCountryProfile &&
    untouchedSuggestion(sellerCountry, 'settings-profile')
      ? { status: 'missing' as const }
      : sellerCountry
  return {
    ...draft,
    issueDate: genuinelyMissing(draft.issueDate)
      ? suggest(draft.issueDate, today)
      : draft.issueDate,
    seller: {
      ...draft.seller,
      // Let the configured seller profile supply its own suggestion after
      // defaults are applied; never let an untouched DE suggestion block it.
      countryCode: suggest(
        sellerCountryWithoutRemovedProfile,
        sellerCountryProfile ? null : 'DE',
      ),
    },
    buyer: {
      ...draft.buyer,
      countryCode: suggest(draft.buyer.countryCode, 'DE'),
    },
    lines: draft.lines.map((line) => ({
      ...line,
      unitCode: suggest(line.unitCode, defaults.unitCode),
      vatRateBasisPoints: suggest(
        line.vatRateBasisPoints,
        defaults.vatRateBasisPoints,
      ),
    })),
  }
}

/** Preserve an untouched date suggestion on a same-document retry, including blank extractor values. */
export function reconcileInvoiceDefaults(
  extracted: InvoiceDraft,
  current: InvoiceDraft | null,
  settings: ExtractionSettings,
  today: string,
): InvoiceDraft {
  const sameDocument =
    current &&
    !(
      current.documentIdentity &&
      extracted.documentIdentity &&
      current.documentIdentity !== extracted.documentIdentity
    )
  // The generic reconciler retains profile suggestions for a missing extraction.
  // A missing value can still carry PDF evidence (e.g. an ambiguous cell); let
  // that evidence replace an untouched default instead of hiding it.
  const exposesEvidence = <T>(next: DraftField<T>, previous: DraftField<T>) =>
    previous.origin === 'settings-default' &&
    previous.status === 'profile-suggested' &&
    next.status === 'missing' &&
    next.value === undefined &&
    !genuinelyMissing(next)
  let prior = current
  if (current && sameDocument) {
    const sameIdentity = Boolean(
      current.documentIdentity &&
      extracted.documentIdentity &&
      current.documentIdentity === extracted.documentIdentity,
    )
    const lines = [...current.lines]
    if (sameIdentity) {
      for (const line of extracted.lines) {
        const index = matchOccurrence({
          line,
          candidates: current.lines,
          peers: extracted.lines,
        })
        const previous = index === undefined ? undefined : lines[index]
        if (!previous || index === undefined) continue
        lines[index] = {
          ...previous,
          unitCode: exposesEvidence(line.unitCode, previous.unitCode)
            ? line.unitCode
            : previous.unitCode,
          vatRateBasisPoints: exposesEvidence(
            line.vatRateBasisPoints,
            previous.vatRateBasisPoints,
          )
            ? line.vatRateBasisPoints
            : previous.vatRateBasisPoints,
        }
      }
    }
    prior = {
      ...current,
      issueDate: exposesEvidence(extracted.issueDate, current.issueDate)
        ? extracted.issueDate
        : current.issueDate,
      seller: {
        ...current.seller,
        countryCode: exposesEvidence(
          extracted.seller.countryCode,
          current.seller.countryCode,
        )
          ? extracted.seller.countryCode
          : current.seller.countryCode,
      },
      buyer: {
        ...current.buyer,
        countryCode: exposesEvidence(
          extracted.buyer.countryCode,
          current.buyer.countryCode,
        )
          ? extracted.buyer.countryCode
          : current.buyer.countryCode,
      },
      lines,
    }
  }
  const keepDate =
    sameDocument &&
    current.issueDate.origin === 'settings-default' &&
    current.issueDate.status === 'profile-suggested' &&
    genuinelyMissing(extracted.issueDate)
  const next = keepDate
    ? { ...extracted, issueDate: current.issueDate }
    : extracted
  return applyInvoiceDefaults(reconcileExtraction(next, prior), settings, today)
}
