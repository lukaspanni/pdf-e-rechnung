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
  return draft.profileAccountRelease?.binding === manualBinding(draft)
}

export function profileAssociationIsCurrent(draft: InvoiceDraft): boolean {
  return Boolean(
    draft.profileAssociation &&
    draft.profileAssociation.binding === binding(draft),
  )
}

function missing(field: DraftField<string>): boolean {
  return field.status === 'missing' && field.value === undefined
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
    field.origin === 'settings-profile'
    ? { status: 'missing' }
    : field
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
    bic.origin === 'settings-profile' &&
    !bic.profileAccountReleased &&
    !bic.competingEvidence &&
    bic.value === profile.bic &&
    bic.profileAccountIban === profile.iban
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
    draft.payment.iban.value?.replace(/\s/g, '').toUpperCase() === profile.iban
  ) {
    draft.payment.bic = {
      ...suggested(profile.bic),
      profileAccountIban: profile.iban,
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
  const wasCurrent =
    profileAssociationIsCurrent(input) &&
    input.profileAssociation?.profileRevision === revision(profile)
  for (const key of sellerKeys)
    draft.seller[key] = stripSuggestion(sellerField(draft, key))
  draft.payment.iban = stripSuggestion(draft.payment.iban)
  draft.payment.bic = stripSuggestion(
    draft.payment.bic ?? { status: 'missing' },
  )
  const hasSellerProfile = sellerKeys.some((key) => Boolean(profile[key]))
  const hasAccountProfile = Boolean(profile.iban)
  const emptySeller = sellerKeys.every((key) =>
    missing(sellerField(draft, key)),
  )
  const emptyAccount = missing(draft.payment.iban) && missing(draft.payment.bic)
  const sameProfileSeller =
    input.profileSuggestionRevision === revision(profile) &&
    sellerKeys.every((key) => {
      const field = sellerField(draft, key)
      return (
        missing(field) ||
        (field.origin === 'settings-profile' &&
          !field.profileSellerReleased &&
          field.status === 'user-confirmed' &&
          field.value === profile[key] &&
          !field.pdfEvidence &&
          !field.competingEvidence &&
          !field.source)
      )
    })
  if (hasSellerProfile && (wasCurrent || emptySeller || sameProfileSeller)) {
    putSellerSuggestions(draft, profile)
    draft.profileSuggestionRevision = revision(profile)
  } else delete draft.profileSuggestionRevision
  if (
    (hasSellerProfile || hasAccountProfile) &&
    (wasCurrent || (emptySeller && emptyAccount))
  ) {
    putAccountSuggestions(draft, profile)
    draft.profileAssociation = {
      profileRevision: revision(profile),
      binding: binding(draft),
    }
  } else {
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
