import { describe, expect, it } from 'vitest'
import {
  confirmDraftField,
  createInvoiceDraft,
  editDraftField,
} from '@app/invoice-core'
import { planSellerProfileSave } from './seller-profile-save'
import type { InvoiceDraft, SellerProfile } from '@app/invoice-core'

const identity = {
  name: 'Fiktiv GmbH',
  street: 'Musterweg 1',
  postalCode: '12345',
  city: 'Musterstadt',
  countryCode: 'de',
} satisfies SellerProfile

function manuallyEnteredSeller(): InvoiceDraft {
  const draft = createInvoiceDraft()
  const fields = [
    ['name', identity.name],
    ['street', identity.street],
    ['postalCode', identity.postalCode],
    ['city', identity.city],
    ['countryCode', identity.countryCode],
  ] satisfies ReadonlyArray<readonly [keyof typeof identity, string]>
  for (const [key, value] of fields) {
    draft.seller[key] = editDraftField(draft.seller[key], value)
  }
  return draft
}

describe('seller profile save planning', () => {
  it('accepts reviewed, manually entered identity values for originally missing seller fields', () => {
    const draft = manuallyEnteredSeller()
    const before = structuredClone(draft)

    expect(planSellerProfileSave(draft, {})).toEqual({
      kind: 'ready',
      profile: {
        name: identity.name,
        street: identity.street,
        postalCode: identity.postalCode,
        city: identity.city,
        countryCode: 'DE',
      },
      mode: 'initial',
    })
    expect(draft).toEqual(before)
    expect(draft.seller.name).not.toHaveProperty('source')
    expect(draft.seller.name).not.toHaveProperty('extractedValue')
  })

  it('requires every required identity field to have a reviewed non-empty value', () => {
    const missing = createInvoiceDraft()
    expect(planSellerProfileSave(missing, {})).toEqual({
      kind: 'ineligible',
      reason: 'required-value-missing',
    })

    const incomplete = manuallyEnteredSeller()
    incomplete.seller.city = editDraftField(incomplete.seller.city, ' ')
    expect(planSellerProfileSave(incomplete, {})).toEqual({
      kind: 'ineligible',
      reason: 'required-value-missing',
    })

    const unreviewed = manuallyEnteredSeller()
    unreviewed.seller.street = {
      value: identity.street,
      status: 'extracted',
    }
    expect(planSellerProfileSave(unreviewed, {})).toEqual({
      kind: 'ineligible',
      reason: 'required-value-not-reviewed',
    })
  })

  it('does not mistake an edited PDF-derived value for an originally missing value', () => {
    const draft = manuallyEnteredSeller()
    draft.seller.name = editDraftField(
      {
        value: identity.name,
        status: 'extracted',
        source: {
          page: 1,
          sourceText: identity.name,
          sourceItemIds: ['seller-name'],
        },
      },
      identity.name,
    )

    expect(draft.seller.name.status).toBe('user-edited')
    expect(draft.seller.name.source).toBeDefined()
    expect(draft.seller.name.extractedValue).toBe(identity.name)
    expect(planSellerProfileSave(draft, {})).toEqual({
      kind: 'ineligible',
      reason: 'seller-name-was-not-originally-missing',
    })

    const confirmedWithoutSource = manuallyEnteredSeller()
    confirmedWithoutSource.seller.name = {
      value: identity.name,
      status: 'user-confirmed',
      extractionMethod: 'deterministic',
    }
    expect(planSellerProfileSave(confirmedWithoutSource, {})).toEqual({
      kind: 'ineligible',
      reason: 'seller-name-was-not-originally-missing',
    })
  })

  it('allows reviewed PDF-backed address fields when the seller name was originally missing', () => {
    const draft = manuallyEnteredSeller()
    draft.seller.street = confirmDraftField({
      value: identity.street,
      status: 'extracted',
      source: {
        page: 1,
        sourceText: identity.street,
        sourceItemIds: ['seller-street'],
      },
    })

    const before = structuredClone(draft)
    const plan = planSellerProfileSave(draft, {})

    expect(plan).toMatchObject({
      kind: 'ready',
      profile: {
        name: identity.name,
        street: identity.street,
      },
    })
    expect(draft).toEqual(before)
    expect(draft.seller.street.source).toBeDefined()
    expect(draft.seller.street.pdfEvidence).toBeUndefined()
  })

  it('allows a user-selected alternative after review even when the alternatives list remains', () => {
    const draft = manuallyEnteredSeller()
    const cityAlternative = {
      value: identity.city,
      source: {
        page: 1,
        sourceText: identity.city,
        sourceItemIds: ['city-alternative'],
      },
    }
    draft.seller.city = editDraftField(
      {
        value: 'Other city',
        status: 'uncertain',
        alternatives: [cityAlternative],
        source: cityAlternative.source,
        extractedValue: cityAlternative.value,
      },
      cityAlternative.value,
    )

    const plan = planSellerProfileSave(draft, {})
    expect(plan).toMatchObject({
      kind: 'ready',
      profile: { city: identity.city },
    })
    expect(draft.seller.city.alternatives).toEqual([cityAlternative])
  })

  it('does not treat profile suggestions or unresolved competing evidence as reviewed seller values', () => {
    const suggested = manuallyEnteredSeller()
    suggested.seller.name = {
      value: identity.name,
      origin: 'settings-profile',
      status: 'user-confirmed',
    }
    expect(planSellerProfileSave(suggested, {})).toEqual({
      kind: 'ineligible',
      reason: 'seller-name-was-not-originally-missing',
    })

    const profileOnlyAddress = manuallyEnteredSeller()
    profileOnlyAddress.seller.street = {
      value: identity.street,
      origin: 'settings-profile',
      status: 'user-confirmed',
    }
    expect(planSellerProfileSave(profileOnlyAddress, {})).toEqual({
      kind: 'ineligible',
      reason: 'required-value-is-profile-only',
    })

    const competing = manuallyEnteredSeller()
    competing.seller.city.competingEvidence = { value: 'Andere Stadt' }
    expect(planSellerProfileSave(competing, {})).toEqual({
      kind: 'ineligible',
      reason: 'required-value-has-unresolved-evidence',
    })

    const missingLatestEvidence = manuallyEnteredSeller()
    missingLatestEvidence.seller.street.latestEvidenceMissing = true
    expect(planSellerProfileSave(missingLatestEvidence, {})).toEqual({
      kind: 'ineligible',
      reason: 'required-value-has-unresolved-evidence',
    })

    const unresolvedHistory = manuallyEnteredSeller()
    unresolvedHistory.seller.postalCode.competingEvidenceHistory = [
      { value: '54321' },
    ]
    expect(planSellerProfileSave(unresolvedHistory, {})).toEqual({
      kind: 'ineligible',
      reason: 'required-value-has-unresolved-evidence',
    })
  })

  it('includes an optional VAT ID only when user-reviewed and valid', () => {
    const draft = manuallyEnteredSeller()
    draft.seller.vatId = { value: 'DE123456789', status: 'extracted' }
    const withoutUnreviewedVat = planSellerProfileSave(draft, {})
    expect(withoutUnreviewedVat).toMatchObject({ kind: 'ready' })
    if (withoutUnreviewedVat.kind === 'ready')
      expect(withoutUnreviewedVat.profile).not.toHaveProperty('vatId')

    draft.seller.vatId = editDraftField({ status: 'missing' }, 'DE123456789')
    const withReviewedVat = planSellerProfileSave(draft, {})
    expect(withReviewedVat).toMatchObject({ kind: 'ready' })
    if (withReviewedVat.kind === 'ready')
      expect(withReviewedVat.profile.vatId).toBe('DE123456789')

    draft.seller.vatId.competingEvidence = { value: 'DE987654321' }
    const withConflictingVat = planSellerProfileSave(draft, {})
    expect(withConflictingVat).toMatchObject({ kind: 'ready' })
    if (withConflictingVat.kind === 'ready')
      expect(withConflictingVat.profile).not.toHaveProperty('vatId')

    delete draft.seller.vatId.competingEvidence
    draft.seller.vatId.latestEvidenceMissing = true
    const withStaleVat = planSellerProfileSave(draft, {})
    expect(withStaleVat).toMatchObject({ kind: 'ready' })
    if (withStaleVat.kind === 'ready')
      expect(withStaleVat.profile).not.toHaveProperty('vatId')
  })

  it('requires an explicit merge or replace choice for any existing profile', () => {
    const draft = manuallyEnteredSeller()
    const existing = { iban: 'DE89370400440532013000', bic: 'COBADEFFXXX' }

    expect(planSellerProfileSave(draft, existing)).toEqual({
      kind: 'confirmation-required',
      candidate: {
        name: identity.name,
        street: identity.street,
        postalCode: identity.postalCode,
        city: identity.city,
        countryCode: 'DE',
      },
      existingProfile: existing,
    })
  })

  it('merges identity values while preserving bank details and omitted VAT', () => {
    const draft = manuallyEnteredSeller()
    const existing = {
      name: 'Alt GmbH',
      vatId: 'DE987654321',
      iban: 'DE89370400440532013000',
      bic: 'COBADEFFXXX',
    }

    expect(planSellerProfileSave(draft, existing, 'merge')).toEqual({
      kind: 'ready',
      mode: 'merge',
      profile: {
        name: identity.name,
        street: identity.street,
        postalCode: identity.postalCode,
        city: identity.city,
        countryCode: 'DE',
        vatId: 'DE987654321',
        iban: existing.iban,
        bic: existing.bic,
      },
    })
  })

  it('replaces identity values but preserves existing bank details', () => {
    const draft = manuallyEnteredSeller()
    const existing = {
      name: 'Alt GmbH',
      vatId: 'DE987654321',
      iban: 'DE89370400440532013000',
      bic: 'COBADEFFXXX',
    }

    expect(planSellerProfileSave(draft, existing, 'replace')).toEqual({
      kind: 'ready',
      mode: 'replace',
      profile: {
        name: identity.name,
        street: identity.street,
        postalCode: identity.postalCode,
        city: identity.city,
        countryCode: 'DE',
        iban: existing.iban,
        bic: existing.bic,
      },
    })
  })

  it('rejects invalid required identity values without mutating the draft', () => {
    const draft = manuallyEnteredSeller()
    draft.seller.countryCode = editDraftField(
      draft.seller.countryCode,
      'Deutschland',
    )
    const before = structuredClone(draft)

    expect(planSellerProfileSave(draft, {})).toEqual({
      kind: 'ineligible',
      reason: 'invalid-profile',
    })
    expect(draft).toEqual(before)
  })
})
