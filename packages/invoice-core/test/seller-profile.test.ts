import { describe, expect, it } from 'vitest'
import {
  affirmSellerProfile,
  applySellerProfile,
  canAffirmSellerProfile,
  confirmDraftField,
  createInvoiceDraft,
  editDraftField,
  profileAssociationIsCurrent,
} from '../src/index'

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

  it('can suggest an account-only profile and requires renewed association after a seller is entered', () => {
    const accountOnly = { iban: profile.iban, bic: profile.bic }
    const draft = applySellerProfile(createInvoiceDraft(), accountOnly)
    expect(draft.payment.iban.status).toBe('profile-suggested')
    expect(draft.payment.bic?.status).toBe('profile-suggested')
    draft.payment.iban = confirmDraftField(draft.payment.iban)
    draft.seller.name = editDraftField(draft.seller.name, 'Fiktiv GmbH')
    const changed = applySellerProfile(draft, accountOnly)
    expect(profileAssociationIsCurrent(changed)).toBe(false)
    expect(canAffirmSellerProfile(changed, accountOnly)).toBe(true)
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

  it('keeps a rejected BIC empty while allowing the IBAN after explicit reassociation', () => {
    let draft = applySellerProfile(createInvoiceDraft(), profile)
    draft.payment.bic = editDraftField(draft.payment.bic!, '')
    draft = applySellerProfile(draft, profile)
    expect(draft.payment.bic?.value).toBe('')
    expect(profileAssociationIsCurrent(draft)).toBe(false)
    draft = affirmSellerProfile(draft, profile)
    expect(draft.payment.iban.value).toBe(profile.iban)
    expect(draft.payment.bic?.value).toBe('')
    expect(draft.payment.bic?.status).toBe('user-edited')
  })

  it.each(['extracted', 'uncertain', 'user-edited'] as const)(
    'does not infer association from %s seller evidence',
    (status) => {
      const draft = createInvoiceDraft()
      draft.seller.name = { value: profile.name, status }
      const result = applySellerProfile(draft, profile)
      expect(result.seller.street.value).toBeUndefined()
      expect(result.payment.iban.value).toBeUndefined()
      if (status !== 'user-edited')
        expect(canAffirmSellerProfile(result, profile)).toBe(false)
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

  it('does not infer seller identity from a VAT candidate alone', () => {
    const draft = createInvoiceDraft()
    draft.seller.vatId = { value: profile.vatId, status: 'uncertain' }
    const pending = applySellerProfile(draft, profile)
    expect(pending.seller.name.value).toBeUndefined()
    expect(pending.payment.iban.value).toBeUndefined()
    expect(canAffirmSellerProfile(pending, profile)).toBe(false)
    pending.seller.vatId = confirmDraftField(pending.seller.vatId!)
    expect(canAffirmSellerProfile(pending, profile)).toBe(true)
    expect(pending.payment.iban.value).toBeUndefined()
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

  it('offers a missing seller with an existing PDF account, but requires explicit association and account review', () => {
    const draft = createInvoiceDraft()
    draft.payment.iban = { value: profile.iban, status: 'extracted' }
    const suggested = applySellerProfile(draft, profile)
    expect(suggested.seller.name.status).toBe('profile-suggested')
    expect(suggested.payment.bic?.value).toBeUndefined()
    expect(profileAssociationIsCurrent(suggested)).toBe(false)
    expect(canAffirmSellerProfile(suggested, profile)).toBe(false)
    suggested.payment.iban = confirmDraftField(suggested.payment.iban)
    const affirmed = affirmSellerProfile(suggested, profile)
    expect(affirmed.payment.bic?.value).toBe(profile.bic)
    expect(profileAssociationIsCurrent(affirmed)).toBe(true)
  })

  it('preserves explicit clears and invalidates account approval on edits or profile changes', () => {
    let draft = applySellerProfile(createInvoiceDraft(), profile)
    draft.payment.iban = confirmDraftField(draft.payment.iban)
    draft.seller.name = editDraftField(draft.seller.name, '')
    draft = applySellerProfile(draft, profile)
    expect(draft.seller.name.value).toBe('')
    expect(draft.payment.iban.value).toBe(profile.iban)
    expect(profileAssociationIsCurrent(draft)).toBe(false)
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
})
