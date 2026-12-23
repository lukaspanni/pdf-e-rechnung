import { describe, expect, it } from 'vitest'
import {
  affirmSellerProfile,
  applySellerProfile,
  canAffirmSellerProfile,
  confirmDraftField,
  confirmPaymentReview,
  createInvoiceDraft,
  editDraftField,
  profileAccountReleaseIsCurrent,
  profileAssociationIsCurrent,
  releaseProfileAccount,
  verifyInvoiceDraft,
} from '../src/index'
import { mockInvoice } from '../src/mock-invoice'
import { reviewedProfileDraft } from './reviewed-profile-fixture'

const profile = {
  name: 'Fiktiv GmbH',
  street: 'Musterweg 1',
  postalCode: '12345',
  city: 'Musterstadt',
  countryCode: 'DE',
  vatId: 'DE123456789',
  iban: 'DE89370400440532013000',
  bic: 'COBADEFFXXX',
}

describe('seller profile suggestions', () => {
  it('offers seller and account together without inventing PDF evidence', () => {
    const empty = createInvoiceDraft()
    const draft = applySellerProfile(empty, profile)
    expect(draft.seller.name).toEqual({
      value: profile.name,
      profileValue: profile.name,
      origin: 'settings-profile',
      status: 'profile-suggested',
    })
    expect(draft.payment.iban.value).toBe(profile.iban)
    expect(draft.payment.bic?.value).toBe(profile.bic)
    expect(profileAssociationIsCurrent(draft)).toBe(true)
    expect(empty.seller.name.status).toBe('missing')
    expect(draft.payment.iban).not.toHaveProperty('source')
    expect(draft.payment.iban).not.toHaveProperty('extractedValue')
    expect(draft.payment.iban).not.toHaveProperty('confidence')
    const confirmed = confirmDraftField(draft.seller.name)
    expect(confirmed.origin).toBe('settings-profile')
    expect(confirmed).not.toHaveProperty('source')
    expect(confirmed).not.toHaveProperty('extractedValue')
  })

  it('keeps an account-only association stale when an unknown seller is entered', () => {
    const accountOnly = { iban: profile.iban, bic: profile.bic }
    const draft = applySellerProfile(createInvoiceDraft(), accountOnly)
    expect(draft.payment.iban.status).toBe('profile-suggested')
    expect(draft.payment.bic?.status).toBe('profile-suggested')
    draft.payment.iban = confirmDraftField(draft.payment.iban)
    draft.seller.name = editDraftField(draft.seller.name, 'Fiktiv GmbH')
    const changed = applySellerProfile(draft, accountOnly)
    expect(profileAssociationIsCurrent(changed)).toBe(false)
    expect(
      profileAssociationIsCurrent(applySellerProfile(changed, accountOnly)),
    ).toBe(false)
    expect(
      profileAssociationIsCurrent(affirmSellerProfile(changed, accountOnly)),
    ).toBe(true)
  })

  it('keeps the IBAN suggestion when the profile BIC is confirmed first', () => {
    const draft = applySellerProfile(createInvoiceDraft(), profile)
    draft.payment.bic = confirmDraftField(draft.payment.bic!)
    const updated = applySellerProfile(draft, profile)
    expect(updated.payment.iban.value).toBe(profile.iban)
    expect(updated.payment.iban.status).toBe('profile-suggested')
    expect(updated.payment.bic?.status).toBe('user-confirmed')
    expect(profileAssociationIsCurrent(updated)).toBe(true)
  })

  it('keeps a rejected BIC empty while allowing the IBAN', () => {
    let draft = applySellerProfile(createInvoiceDraft(), profile)
    draft.payment.bic = editDraftField(draft.payment.bic!, '')
    draft = applySellerProfile(draft, profile)
    expect(draft.payment.bic?.value).toBe('')
    expect(profileAssociationIsCurrent(draft)).toBe(true)
    expect(draft.payment.iban.value).toBe(profile.iban)
    expect(draft.payment.bic?.value).toBe('')
    expect(draft.payment.bic?.status).toBe('user-edited')
  })

  it.each(['extracted', 'uncertain', 'user-edited'] as const)(
    'prefills reviewable suggestions alongside %s seller evidence',
    (status) => {
      const draft = createInvoiceDraft()
      draft.seller.name = { value: profile.name, status }
      const result = applySellerProfile(draft, profile)
      expect(result.seller.name).toEqual(draft.seller.name)
      expect(result.seller.street).toMatchObject({
        value: profile.street,
        status: 'profile-suggested',
      })
      expect(result.payment.iban).toMatchObject({
        value: profile.iban,
        status: 'profile-suggested',
      })
      expect(profileAssociationIsCurrent(result)).toBe(true)
    },
  )

  it('requires explicit association for a matching resolved seller, and blocks conflicts including VAT', () => {
    const draft = createInvoiceDraft()
    draft.seller.name = { value: profile.name, status: 'user-confirmed' }
    const waiting = applySellerProfile(draft, profile)
    expect(canAffirmSellerProfile(waiting, profile)).toBe(true)
    const affirmed = affirmSellerProfile(waiting, profile)
    expect(affirmed.payment.iban.value).toBe(profile.iban)
    expect(profileAssociationIsCurrent(affirmed)).toBe(true)
    waiting.seller.vatId = { value: 'DE000000000', status: 'user-confirmed' }
    expect(canAffirmSellerProfile(waiting, profile)).toBe(false)
    expect(affirmSellerProfile(waiting, profile)).toBe(waiting)
  })

  it('suggests values even with an unreviewed VAT candidate', () => {
    const draft = createInvoiceDraft()
    draft.seller.vatId = { value: profile.vatId, status: 'uncertain' }
    const pending = applySellerProfile(draft, profile)
    expect(pending.seller.name.status).toBe('profile-suggested')
    expect(pending.payment.iban.status).toBe('profile-suggested')
    expect(canAffirmSellerProfile(pending, profile)).toBe(false)
    pending.seller.vatId = confirmDraftField(pending.seller.vatId!)
    expect(canAffirmSellerProfile(pending, profile)).toBe(true)
    expect(pending.payment.iban.status).toBe('profile-suggested')
  })

  it('does not couple BIC to a different IBAN or insert IBAN alongside an unrelated BIC', () => {
    const draft = createInvoiceDraft()
    draft.seller.name = { value: profile.name, status: 'user-confirmed' }
    draft.payment.iban = {
      value: 'DE00123456789012345678',
      status: 'user-edited',
    }
    expect(
      affirmSellerProfile(draft, profile).payment.bic?.value,
    ).toBeUndefined()
    draft.payment.iban = { status: 'missing' }
    draft.payment.bic = { value: 'ABCDEFGH', status: 'user-edited' }
    expect(
      affirmSellerProfile(draft, profile).payment.iban.value,
    ).toBeUndefined()
    draft.payment.iban = { value: profile.iban, status: 'user-confirmed' }
    draft.payment.bic = { status: 'missing' }
    expect(affirmSellerProfile(draft, profile).payment.bic?.value).toBe(
      profile.bic,
    )
  })

  it('suggests a missing IBAN alongside a matching PDF BIC, preserving its evidence', () => {
    const draft = createInvoiceDraft()
    draft.payment.bic = {
      value: profile.bic.toLowerCase(),
      status: 'extracted',
      source: { page: 1, sourceText: profile.bic, sourceItemIds: ['bic'] },
    }
    const result = applySellerProfile(draft, profile)
    expect(result.payment.bic).toEqual(draft.payment.bic)
    expect(result.payment.iban).toMatchObject({
      value: profile.iban,
      status: 'profile-suggested',
    })
    expect(profileAssociationIsCurrent(result)).toBe(true)
  })

  it('offers a missing seller and BIC alongside a matching unreviewed PDF account', () => {
    const draft = createInvoiceDraft()
    draft.payment.iban = { value: profile.iban, status: 'extracted' }
    const suggested = applySellerProfile(draft, profile)
    expect(suggested.seller.name.status).toBe('profile-suggested')
    expect(suggested.payment.bic?.status).toBe('profile-suggested')
    expect(profileAssociationIsCurrent(suggested)).toBe(true)
    expect(canAffirmSellerProfile(suggested, profile)).toBe(false)
    suggested.payment.iban = confirmDraftField(suggested.payment.iban)
    expect(
      profileAssociationIsCurrent(applySellerProfile(suggested, profile)),
    ).toBe(true)
  })

  it('preserves explicit clears and invalidates account approval on edits or profile changes', () => {
    let draft = applySellerProfile(createInvoiceDraft(), profile)
    draft.payment.iban = confirmDraftField(draft.payment.iban)
    draft.seller.name = editDraftField(draft.seller.name, '')
    draft = applySellerProfile(draft, profile)
    expect(draft.seller.name.value).toBe('')
    expect(draft.payment.iban.value).toBe(profile.iban)
    expect(profileAssociationIsCurrent(draft)).toBe(true)
    expect(applySellerProfile(draft, profile).seller.name.value).toBe('')
    const removed = applySellerProfile(draft, {})
    expect(removed.payment.iban.value).toBe(profile.iban)
    expect(profileAssociationIsCurrent(removed)).toBe(false)
  })

  it('replaces or removes only untouched suggestions when settings change', () => {
    const draft = applySellerProfile(createInvoiceDraft(), profile)
    const updated = applySellerProfile(draft, {
      ...profile,
      name: 'Andere GmbH',
    })
    expect(updated.seller.name.value).toBe('Andere GmbH')
    expect(updated.payment.iban.value).toBe(profile.iban)
    const removed = applySellerProfile(updated, {})
    expect(removed.seller.name.value).toBeUndefined()
    expect(removed.payment.iban.value).toBeUndefined()
  })

  it('keeps mismatching PDF evidence, offers missing suggestions and leaves the association unresolved', () => {
    const draft = createInvoiceDraft()
    const source = {
      page: 1,
      sourceText: 'Other seller',
      sourceItemIds: ['seller'],
    }
    draft.seller.name = {
      value: 'Andere GmbH',
      extractedValue: 'Andere GmbH',
      status: 'uncertain',
      source,
    }
    const result = applySellerProfile(draft, profile)
    expect(result.seller.name).toEqual(draft.seller.name)
    expect(result.seller.street.status).toBe('profile-suggested')
    expect(result.payment.iban.status).toBe('profile-suggested')
    expect(profileAssociationIsCurrent(result)).toBe(false)
  })

  it('never pairs a suggested BIC with another IBAN or releases that pair', () => {
    const draft = applySellerProfile(createInvoiceDraft(), profile)
    draft.payment.bic = confirmDraftField(draft.payment.bic!)
    draft.payment.iban = editDraftField(
      draft.payment.iban,
      'DE00123456789012345678',
    )
    const updated = applySellerProfile(draft, profile)
    expect(updated.payment.bic?.value).toBe(profile.bic)
    expect(profileAssociationIsCurrent(updated)).toBe(false)
    expect(releaseProfileAccount(updated, profile)).toBe(updated)
    expect(updated.payment.bic?.profileAccountReleaseIban).toBeUndefined()
    updated.payment.bic = editDraftField(
      updated.payment.bic!,
      profile.bic.toLowerCase(),
    )
    expect(releaseProfileAccount(updated, profile)).toBe(updated)
  })

  it('does not trust an older account release for a profile BIC bound to another IBAN', () => {
    let draft = applySellerProfile(createInvoiceDraft(), profile)
    draft.payment.bic = confirmDraftField(draft.payment.bic!)
    draft = releaseProfileAccount(draft, profile)
    expect(profileAccountReleaseIsCurrent(draft)).toBe(true)
    draft.payment.bic!.profileAccountIban = 'DE00123456789012345678'
    expect(profileAccountReleaseIsCurrent(draft)).toBe(false)
    expect(profileAssociationIsCurrent(draft)).toBe(false)
  })

  it('preserves evidence on a profile suggestion rather than stripping it on rerun', () => {
    const draft = applySellerProfile(createInvoiceDraft(), profile)
    draft.seller.street.competingEvidence = { value: 'Other street' }
    const result = applySellerProfile(draft, profile)
    expect(result.seller.street.competingEvidence).toEqual({
      value: 'Other street',
    })
    expect(profileAssociationIsCurrent(result)).toBe(false)
  })

  it('exports after each suggestion and matching PDF evidence has been reviewed', () => {
    const saved = {
      ...mockInvoice.seller,
      iban: mockInvoice.payment.iban,
      bic: mockInvoice.payment.bic,
    }
    const draft = reviewedProfileDraft()
    draft.seller.street = { status: 'missing' }
    draft.seller.name = {
      value: saved.name,
      status: 'extracted',
      source: { page: 1, sourceText: saved.name, sourceItemIds: ['name'] },
    }
    const proposed = applySellerProfile(draft, saved)
    expect(() => verifyInvoiceDraft(proposed)).toThrow()
    proposed.seller.name = confirmDraftField(proposed.seller.name)
    proposed.seller.street = confirmDraftField(proposed.seller.street)
    let reviewed = applySellerProfile(proposed, saved)
    expect(profileAssociationIsCurrent(reviewed)).toBe(true)
    reviewed.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
    reviewed = confirmPaymentReview(reviewed)
    expect(verifyInvoiceDraft(reviewed).seller.name).toBe(saved.name)
  })
})
