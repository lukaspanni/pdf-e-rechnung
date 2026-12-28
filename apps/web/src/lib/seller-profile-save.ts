import {
  normalizeSellerProfile,
  validateSellerProfile,
} from './extraction-settings'
import type { DraftField, InvoiceDraft, SellerProfile } from '@app/invoice-core'

const requiredSellerKeys = [
  'name',
  'street',
  'postalCode',
  'city',
  'countryCode',
] as const

const identityKeys = [
  ...requiredSellerKeys,
  'vatId',
] as const satisfies ReadonlyArray<keyof SellerProfile>

type RequiredSellerKey = (typeof requiredSellerKeys)[number]

export type SellerProfileSavePlan =
  | {
      kind: 'ineligible'
      reason:
        | 'required-value-missing'
        | 'required-value-not-reviewed'
        | 'required-value-is-profile-only'
        | 'seller-name-was-not-originally-missing'
        | 'required-value-has-unresolved-evidence'
        | 'invalid-profile'
    }
  | {
      kind: 'confirmation-required'
      candidate: SellerProfile
      existingProfile: SellerProfile
    }
  | {
      kind: 'ready'
      profile: SellerProfile
      mode: 'initial' | 'merge' | 'replace'
    }

type ProfileChoice = 'merge' | 'replace'

function hasValue(
  field: DraftField<string> | undefined,
): field is DraftField<string> & {
  value: string
} {
  return Boolean(field?.value?.trim())
}

function isReviewed(field: DraftField<string>): boolean {
  return field.status === 'user-edited' || field.status === 'user-confirmed'
}

function hasOriginalPdfEvidence(field: DraftField<string>): boolean {
  return Boolean(
    field.source ||
    (field.extractionMethod && field.extractionMethod !== 'user') ||
    field.extractedValue !== undefined ||
    field.originalExtractedValue !== undefined ||
    field.originalExtractionMethod ||
    field.confidence ||
    field.pdfEvidence ||
    field.alternatives?.length,
  )
}

function hasUnresolvedEvidence(field: DraftField<string>): boolean {
  return Boolean(
    field.competingEvidence ||
    field.competingEvidenceHistory?.length ||
    field.latestEvidenceMissing,
  )
}

function reviewedValue(
  field: DraftField<string> | undefined,
): string | undefined {
  return hasValue(field) &&
    isReviewed(field) &&
    field.origin !== 'settings-profile' &&
    !hasUnresolvedEvidence(field)
    ? field.value.trim()
    : undefined
}

function profileHasValues(profile: SellerProfile): boolean {
  return Object.values(normalizeSellerProfile(profile)).some(Boolean)
}

function identityValues(profile: SellerProfile): SellerProfile {
  const identity: SellerProfile = {}
  for (const key of identityKeys) {
    const value = profile[key]
    if (value) identity[key] = value
  }
  return identity
}

function applyIdentityChoice(
  existingProfile: SellerProfile,
  candidate: SellerProfile,
  choice: ProfileChoice,
): SellerProfile {
  const preservedAccount = {
    ...(existingProfile.iban ? { iban: existingProfile.iban } : {}),
    ...(existingProfile.bic ? { bic: existingProfile.bic } : {}),
  }
  const base = choice === 'merge' ? identityValues(existingProfile) : {}
  return normalizeSellerProfile({
    ...base,
    ...identityValues(candidate),
    ...preservedAccount,
  })
}

/**
 * Creates a profile-save plan from reviewed seller fields without changing the
 * draft or its evidence. The seller name must be user-reviewed and evidence-
 * free: editing an extracted name retains evidence and is not treated as an
 * originally missing seller. Other identity fields must be reviewed, but may
 * retain resolved PDF evidence. Unresolved evidence blocks those fields.
 * VAT ID is optional and included only when reviewed with no unresolved
 * evidence; the caller's existing bank fields are always preserved.
 *
 * Pass the latest settings profile at action time. For a UI integration, read
 * the current settings ref (and, if coordinating tabs, refresh persisted
 * settings immediately before planning) rather than closing over render-time
 * state. Local storage has no compare-and-swap; this protects same-tab stale
 * closures, not simultaneous writes from another browser tab.
 */
export function planSellerProfileSave(
  draft: InvoiceDraft,
  latestProfile: SellerProfile,
  choice?: ProfileChoice,
): SellerProfileSavePlan {
  const candidate: SellerProfile = {}
  const requiredValues = new Map<RequiredSellerKey, string>()

  for (const key of requiredSellerKeys) {
    const field = draft.seller[key]
    if (!hasValue(field))
      return { kind: 'ineligible', reason: 'required-value-missing' }
    if (!isReviewed(field))
      return { kind: 'ineligible', reason: 'required-value-not-reviewed' }
    if (field.origin === 'settings-profile')
      return {
        kind: 'ineligible',
        reason:
          key === 'name'
            ? 'seller-name-was-not-originally-missing'
            : 'required-value-is-profile-only',
      }
    if (hasUnresolvedEvidence(field))
      return {
        kind: 'ineligible',
        reason: 'required-value-has-unresolved-evidence',
      }
    if (key === 'name' && hasOriginalPdfEvidence(field))
      return {
        kind: 'ineligible',
        reason: 'seller-name-was-not-originally-missing',
      }
    requiredValues.set(key, field.value.trim())
  }

  for (const [key, value] of requiredValues) candidate[key] = value
  const vatId = reviewedValue(draft.seller.vatId)
  if (vatId) candidate.vatId = vatId

  const normalizedCandidate = normalizeSellerProfile(candidate)
  if (Object.keys(validateSellerProfile(normalizedCandidate)).length)
    return { kind: 'ineligible', reason: 'invalid-profile' }

  const existingProfile = normalizeSellerProfile(latestProfile)
  const existingIsNonempty = profileHasValues(existingProfile)
  if (!existingIsNonempty) {
    return {
      kind: 'ready',
      profile: applyIdentityChoice({}, normalizedCandidate, 'merge'),
      mode: 'initial',
    }
  }

  if (!choice) {
    return {
      kind: 'confirmation-required',
      candidate: normalizedCandidate,
      existingProfile,
    }
  }

  return {
    kind: 'ready',
    profile: applyIdentityChoice(existingProfile, normalizedCandidate, choice),
    mode: choice,
  }
}
