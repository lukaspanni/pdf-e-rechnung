import type { DraftField, InvoiceDraft } from './index'

export type SellerProfile = {
  name?: string
  street?: string
  postalCode?: string
  city?: string
  countryCode?: string
  vatId?: string
  iban?: string
  bic?: string
}

const sellerKeys = [
  'name',
  'street',
  'postalCode',
  'city',
  'countryCode',
  'vatId',
] as const
type SellerKey = (typeof sellerKeys)[number]
const profileKeys = [...sellerKeys, 'iban', 'bic'] as const

function sellerField(draft: InvoiceDraft, key: SellerKey): DraftField<string> {
  return draft.seller[key] ?? { status: 'missing' }
}

function relevantFields(draft: InvoiceDraft): Array<DraftField<string>> {
  return [
    ...sellerKeys.map((key) => sellerField(draft, key)),
    draft.payment.iban,
    draft.payment.bic ?? { status: 'missing' },
  ]
}

/** Includes actual evidence and values, but not confirmation status: reviewing a
 * suggestion must not itself invalidate the association. */
function binding(draft: InvoiceDraft): string {
  return JSON.stringify(
    relevantFields(draft).map((field) => ({
      value: field.value,
      origin: field.origin,
      profileValue: field.profileValue,
      profileAccountReleased: field.profileAccountReleased,
      profileAccountIban: field.profileAccountIban,
      profileAccountReleaseIban: field.profileAccountReleaseIban,
      profileSellerReleased: field.profileSellerReleased,
      source: field.source,
      extractedValue: field.extractedValue,
      pdfEvidence:
        field.pdfEvidence ??
        (field.extractedValue !== undefined
          ? {
              value: field.extractedValue,
              ...(field.source ? { source: field.source } : {}),
            }
          : undefined),
      competingEvidence: field.competingEvidence,
      competingEvidenceHistory: field.competingEvidenceHistory,
      latestEvidenceMissing: field.latestEvidenceMissing,
    })),
  )
}

function revision(profile: SellerProfile): string {
  return JSON.stringify(
    [...sellerKeys, 'iban', 'bic'].map(
      (key) => profile[key as keyof SellerProfile] ?? '',
    ),
  )
}

// Manual releases are decisions about this seller and account, not permanent
// permission to reuse profile values after either evidence or values change.
function manualBinding(draft: InvoiceDraft): string {
  return JSON.stringify(
    relevantFields(draft).map((field) => ({
      value: field.value,
      origin: field.origin,
      profileValue: field.profileValue,
      source: field.source,
      extractedValue: field.extractedValue,
      pdfEvidence: field.pdfEvidence,
      competingEvidence: field.competingEvidence,
      competingEvidenceHistory: field.competingEvidenceHistory,
      latestEvidenceMissing: field.latestEvidenceMissing,
    })),
  )
}

export function profileSellerReleaseIsCurrent(draft: InvoiceDraft): boolean {
  return draft.profileSellerRelease?.binding === manualBinding(draft)
}

export function profileAccountReleaseIsCurrent(draft: InvoiceDraft): boolean {
  return (
    !profileBicMismatch(draft) &&
    draft.profileAccountRelease?.binding === manualBinding(draft)
  )
}

export function profileAssociationIsCurrent(draft: InvoiceDraft): boolean {
  return Boolean(
    draft.profileAssociation &&
    !profileBicMismatch(draft) &&
    draft.profileAssociation.binding === binding(draft),
  )
}

function missing(field: DraftField<string>): boolean {
  return (
    field.status === 'missing' &&
    field.value === undefined &&
    !field.source &&
    field.extractedValue === undefined &&
    field.originalExtractedValue === undefined &&
    !field.extractionMethod &&
    !field.originalExtractionMethod &&
    !field.confidence &&
    !field.alternatives?.length &&
    !field.pdfEvidence &&
    !field.competingEvidence &&
    !field.competingEvidenceHistory?.length &&
    !field.latestEvidenceMissing
  )
}

function suggested(value: string): DraftField<string> {
  return {
    value,
    profileValue: value,
    origin: 'settings-profile',
    status: 'profile-suggested',
  }
}

function stripSuggestion(field: DraftField<string>): DraftField<string> {
  return field.status === 'profile-suggested' &&
    field.origin === 'settings-profile' &&
    !field.source &&
    field.extractedValue === undefined &&
    field.originalExtractedValue === undefined &&
    !field.extractionMethod &&
    !field.originalExtractionMethod &&
    !field.confidence &&
    !field.alternatives?.length &&
    !field.pdfEvidence &&
    !field.competingEvidence &&
    !field.competingEvidenceHistory?.length &&
    !field.latestEvidenceMissing
    ? { status: 'missing' }
    : field
}

function normalizedAccount(value: string | undefined): string | undefined {
  return value?.replace(/\s/g, '').toUpperCase()
}

function profileBicMismatch(draft: InvoiceDraft): boolean {
  const bic = draft.payment.bic
  return Boolean(
    bic?.origin === 'settings-profile' &&
    bic.value &&
    (bic.profileValue === undefined ||
      normalizedAccount(bic.value) === normalizedAccount(bic.profileValue)) &&
    bic.profileAccountIban &&
    normalizedAccount(draft.payment.iban.value) !==
      normalizedAccount(bic.profileAccountIban),
  )
}

/** Suggestions are not an identity decision. Bind them only while all known
 * values agree with the profile and no newer evidence remains unresolved. */
function compatibleWithProfile(
  draft: InvoiceDraft,
  profile: SellerProfile,
): boolean {
  if (profileBicMismatch(draft)) return false
  if (
    relevantFields(draft).some(
      (field) => field.competingEvidence || field.latestEvidenceMissing,
    )
  )
    return false
  for (const key of [...sellerKeys, 'iban', 'bic'] as const) {
    const field =
      key === 'iban' || key === 'bic'
        ? draft.payment[key]
        : sellerField(draft, key)
    if (!field?.value?.trim()) continue
    const actual =
      key === 'iban' || key === 'bic'
        ? normalizedAccount(field.value)
        : field.value.trim()
    const expected =
      key === 'iban' || key === 'bic'
        ? normalizedAccount(profile[key])
        : profile[key]?.trim()
    if (
      (expected && actual !== expected) ||
      (field.origin === 'settings-profile' && actual !== expected)
    )
      return false
  }
  const bic = draft.payment.bic
  return !(
    bic?.origin === 'settings-profile' &&
    bic.value &&
    bic.profileAccountIban &&
    normalizedAccount(draft.payment.iban.value) !==
      normalizedAccount(bic.profileAccountIban) &&
    normalizedAccount(draft.payment.iban.value) !==
      normalizedAccount(bic.profileAccountReleaseIban)
  )
}

/** Without a configured value there is nothing to compare a changed field to.
 * Keep the old binding stale instead of automatically approving a new seller
 * or account just because the profile lacks that particular attribute. */
function unknownProfileEvidenceChanged(
  draft: InvoiceDraft,
  profile: SellerProfile,
): boolean {
  if (!draft.profileAssociation) return false
  let previous: unknown
  let current: unknown
  try {
    previous = JSON.parse(draft.profileAssociation.binding)
    current = JSON.parse(binding(draft))
  } catch {
    return true
  }
  if (!Array.isArray(previous) || !Array.isArray(current)) return true
  return profileKeys.some(
    (key, index) =>
      !profile[key]?.trim() &&
      JSON.stringify(previous[index]) !== JSON.stringify(current[index]),
  )
}

function putSellerSuggestions(
  draft: InvoiceDraft,
  profile: SellerProfile,
): void {
  for (const key of sellerKeys) {
    const value = profile[key]
    if (value && missing(sellerField(draft, key)))
      draft.seller[key] = suggested(value)
  }
}

function putAccountSuggestions(
  draft: InvoiceDraft,
  profile: SellerProfile,
): void {
  const bic = draft.payment.bic ?? { status: 'missing' }
  const matchingProfileBic =
    Boolean(profile.bic) &&
    !bic.competingEvidence &&
    normalizedAccount(bic.value) === normalizedAccount(profile.bic) &&
    (bic.origin !== 'settings-profile' ||
      normalizedAccount(bic.profileAccountIban) ===
        normalizedAccount(profile.iban))
  if (
    profile.iban &&
    missing(draft.payment.iban) &&
    (missing(bic) ||
      matchingProfileBic ||
      (bic.status === 'user-edited' && !bic.value?.trim()))
  ) {
    draft.payment.iban = suggested(profile.iban)
  }
  if (
    profile.bic &&
    profile.iban &&
    missing(bic) &&
    normalizedAccount(draft.payment.iban.value) ===
      normalizedAccount(profile.iban)
  ) {
    draft.payment.bic = {
      ...suggested(profile.bic),
      profileAccountIban: profile.iban.replace(/\s/g, '').toUpperCase(),
    }
  }
}

/** Applies defaults only after extraction. No profile value is PDF evidence. */
export function applySellerProfile(
  input: InvoiceDraft,
  profile: SellerProfile,
): InvoiceDraft {
  const draft = structuredClone(input)
  if (draft.profileSellerRelease?.profileRevision !== revision(profile))
    delete draft.profileSellerRelease
  if (draft.profileAccountRelease?.profileRevision !== revision(profile))
    delete draft.profileAccountRelease
  for (const key of sellerKeys)
    draft.seller[key] = stripSuggestion(sellerField(draft, key))
  draft.payment.iban = stripSuggestion(draft.payment.iban)
  draft.payment.bic = stripSuggestion(
    draft.payment.bic ?? { status: 'missing' },
  )
  const hasSellerProfile = sellerKeys.some((key) => Boolean(profile[key]))
  const hasAccountProfile = Boolean(profile.iban)
  if (hasSellerProfile) {
    putSellerSuggestions(draft, profile)
    draft.profileSuggestionRevision = revision(profile)
  } else delete draft.profileSuggestionRevision
  if (hasAccountProfile) putAccountSuggestions(draft, profile)
  if (
    (hasSellerProfile || hasAccountProfile) &&
    compatibleWithProfile(draft, profile) &&
    !unknownProfileEvidenceChanged(draft, profile)
  ) {
    draft.profileAssociation = {
      profileRevision: revision(profile),
      binding: binding(draft),
    }
  } else if (profileAssociationIsCurrent(draft)) {
    // A profile revision can invalidate an otherwise unchanged binding.
    delete draft.profileAssociation
  }
  if (!profileSellerReleaseIsCurrent(draft)) delete draft.profileSellerRelease
  if (!profileAccountReleaseIsCurrent(draft)) delete draft.profileAccountRelease
  return draft
}

/** A match on one attribute is not proof: the reviewer must affirm explicitly. */
export function canAffirmSellerProfile(
  draft: InvoiceDraft,
  profile: SellerProfile,
): boolean {
  if (!compatibleWithProfile(draft, profile)) return false
  if (
    !sellerKeys.some((key) => Boolean(profile[key])) &&
    !(
      profile.iban &&
      sellerKeys.some((key) => Boolean(sellerField(draft, key).value))
    )
  )
    return false
  if (
    relevantFields(draft).some(
      (field) =>
        field.competingEvidence ||
        field.status === 'extracted' ||
        field.status === 'uncertain',
    )
  )
    return false
  for (const key of sellerKeys) {
    const field = sellerField(draft, key)
    if (!missing(field) && profile[key] && field.value?.trim() !== profile[key])
      return false
  }
  for (const key of ['iban', 'bic'] as const) {
    const field = draft.payment[key]
    if (
      field?.origin === 'settings-profile' &&
      field.value &&
      field.value !== profile[key]
    )
      return false
  }
  return true
}

export function affirmSellerProfile(
  input: InvoiceDraft,
  profile: SellerProfile,
): InvoiceDraft {
  if (!canAffirmSellerProfile(input, profile)) return input
  const draft = structuredClone(input)
  putSellerSuggestions(draft, profile)
  putAccountSuggestions(draft, profile)
  draft.profileSuggestionRevision = revision(profile)
  draft.profileAssociation = {
    profileRevision: revision(profile),
    binding: binding(draft),
  }
  return draft
}

export function releaseProfileSeller(
  input: InvoiceDraft,
  profile: SellerProfile,
): InvoiceDraft {
  const draft = structuredClone(input)
  for (const key of sellerKeys) {
    const field = draft.seller[key]
    if (
      field?.origin === 'settings-profile' &&
      field.status !== 'profile-suggested'
    )
      draft.seller[key] = { ...field, profileSellerReleased: true }
  }
  const updated = applySellerProfile(draft, profile)
  updated.profileSellerRelease = {
    profileRevision: revision(profile),
    binding: manualBinding(updated),
  }
  return updated
}

export function releaseProfileAccount(
  input: InvoiceDraft,
  profile: SellerProfile,
): InvoiceDraft {
  if (profileBicMismatch(input)) return input
  const draft = structuredClone(input)
  for (const key of ['iban', 'bic'] as const) {
    const field = draft.payment[key]
    if (
      field?.origin === 'settings-profile' &&
      field.status !== 'profile-suggested'
    )
      draft.payment[key] = {
        ...field,
        profileAccountReleased: true,
        ...(key === 'bic'
          ? {
              profileAccountReleaseIban:
                draft.payment.iban.value?.replace(/\s/g, '').toUpperCase() ??
                '',
            }
          : {}),
      }
  }
  const updated = applySellerProfile(draft, profile)
  updated.profileAccountRelease = {
    profileRevision: revision(profile),
    binding: manualBinding(updated),
  }
  return updated
}
