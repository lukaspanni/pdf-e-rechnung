import { describe, expect, it } from 'vitest'
import {
  applySellerProfile,
  confirmDraftField,
  confirmPaymentReview,
  createInvoiceDraft,
  editDraftField,
  releaseProfileAccount,
  releaseProfileSeller,
  verifyInvoiceDraft,
} from '../src/index'
import { mockInvoice } from '../src/mock-invoice'
import { SAMPLE_PDF_IDENTITY } from './reviewed-payload-fixture'
import type { InvoiceDraft } from '../src/index'

const reviewPayment = (draft: InvoiceDraft) =>
  confirmPaymentReview({
    ...draft,
    payment: {
      ...draft.payment,
      printedPayable: editDraftField({ status: 'missing' }, 35700),
    },
  })

function reviewedDraft() {
  const draft = createInvoiceDraft()
  draft.documentIdentity = SAMPLE_PDF_IDENTITY
  draft.sourcePdfIdentity = SAMPLE_PDF_IDENTITY
  const reviewed = <T>(value: T) => ({
    value,
    status: 'user-confirmed' as const,
  })
  draft.number = reviewed(mockInvoice.number)
  draft.issueDate = reviewed(mockInvoice.issueDate)
  draft.deliveryDate = reviewed(mockInvoice.deliveryDate)
  draft.dueDate = reviewed(mockInvoice.payment.dueDate!)
  draft.currency = reviewed(mockInvoice.currency)
  draft.seller = {
    name: reviewed(mockInvoice.seller.name),
    street: reviewed(mockInvoice.seller.street),
    postalCode: reviewed(mockInvoice.seller.postalCode),
    city: reviewed(mockInvoice.seller.city),
    countryCode: reviewed(mockInvoice.seller.countryCode),
    vatId: reviewed(mockInvoice.seller.vatId),
  }
  draft.buyer = {
    name: reviewed(mockInvoice.buyer.name),
    street: reviewed(mockInvoice.buyer.street),
    postalCode: reviewed(mockInvoice.buyer.postalCode),
    city: reviewed(mockInvoice.buyer.city),
    countryCode: reviewed(mockInvoice.buyer.countryCode),
  }
  draft.lines = mockInvoice.lines.map((line) => ({
    description: reviewed(line.description),
    quantity: reviewed(line.quantity),
    unitCode: reviewed(line.unitCode),
    unitPriceMinor: reviewed(line.unitPriceMinor),
    netAmountMinor: reviewed(line.netAmountMinor),
    vatRateBasisPoints: reviewed(line.vatRateBasisPoints),
  }))
  draft.vatBreakdown = mockInvoice.vatBreakdown.map((vat) => ({
    rateBasisPoints: reviewed(vat.rateBasisPoints),
    taxableAmountMinor: reviewed(vat.taxableAmountMinor),
    taxAmountMinor: reviewed(vat.taxAmountMinor),
  }))
  draft.netTotalMinor = reviewed(mockInvoice.netTotalMinor)
  draft.taxTotalMinor = reviewed(mockInvoice.taxTotalMinor)
  draft.grossTotalMinor = reviewed(mockInvoice.grossTotalMinor)
  draft.payment.iban = reviewed(mockInvoice.payment.iban)
  return draft
}

describe('optional export fields', () => {
  it('allows absent BIC, reference and due date', () => {
    const draft = reviewedDraft()
    draft.dueDate = { status: 'missing' }
    draft.payment.terms = { value: 'Sofort fällig', status: 'user-confirmed' }
    const invoice = verifyInvoiceDraft(reviewPayment(draft))
    expect(invoice.payment).toEqual({
      iban: mockInvoice.payment.iban,
      terms: 'Sofort fällig',
    })
  })

  it.each(['extracted', 'uncertain', 'missing'] as const)(
    'rejects a present %s optional field instead of dropping it',
    (status) => {
      for (const name of ['bic', 'reference', 'terms', 'dueDate'] as const) {
        const draft = reviewedDraft()
        expect(() => verifyInvoiceDraft(reviewPayment(draft))).not.toThrow()
        const field = {
          value:
            name === 'dueDate'
              ? '2026-04-03'
              : name === 'bic'
                ? 'COBADEFFXXX'
                : 'SYNTHETIC',
          status,
        }
        if (name === 'dueDate') draft.dueDate = field
        else draft.payment[name] = field
        expect(() => verifyInvoiceDraft(reviewPayment(draft))).toThrow(
          'Eine optionale Angabe muss vor dem Export geprüft werden.',
        )
        if (name === 'dueDate') draft.dueDate = confirmDraftField(draft.dueDate)
        else draft.payment[name] = confirmDraftField(draft.payment[name]!)
        const invoice = verifyInvoiceDraft(reviewPayment(draft))
        expect(
          name === 'dueDate' ? invoice.payment.dueDate : invoice.payment[name],
        ).toBe(field.value)
      }
    },
  )

  it('validates a reviewed BIC and omits an explicitly cleared one', () => {
    const draft = reviewedDraft()
    draft.payment.bic = { value: 'COBADEFFXXX', status: 'user-confirmed' }
    expect(verifyInvoiceDraft(reviewPayment(draft)).payment.bic).toBe(
      'COBADEFFXXX',
    )
    draft.payment.bic = { value: 'bad', status: 'user-edited' }
    expect(() => verifyInvoiceDraft(reviewPayment(draft))).toThrow(
      expect.objectContaining({
        issues: expect.arrayContaining([
          expect.objectContaining({ path: ['payment', 'bic'] }),
        ]),
      }),
    )
    draft.payment.bic = { value: '', status: 'user-edited' }
    expect(verifyInvoiceDraft(reviewPayment(draft)).payment.bic).toBeUndefined()
  })

  it('does not silently substitute the schema default for an unreviewed line unit', () => {
    const draft = reviewedDraft()
    draft.lines[0]!.unitCode = { value: 'C62', status: 'missing' }
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Einheit/)
    draft.lines[0]!.unitCode = confirmDraftField(draft.lines[0]!.unitCode)
    expect(verifyInvoiceDraft(reviewPayment(draft)).lines[0]?.unitCode).toBe(
      'C62',
    )
    draft.lines[0]!.unitCode = { value: 'HUR', status: 'uncertain' }
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Einheit/)
  })

  it('requires review and a current association for profile-derived account values', () => {
    const draft = reviewedDraft()
    const blank = createInvoiceDraft()
    draft.seller = blank.seller
    draft.payment = blank.payment
    const suggested = applySellerProfile(draft, {
      ...mockInvoice.seller,
      iban: mockInvoice.payment.iban,
      bic: mockInvoice.payment.bic!,
    })
    expect(() => verifyInvoiceDraft(suggested)).toThrow()
    suggested.seller.name = confirmDraftField(suggested.seller.name)
    suggested.seller.street = confirmDraftField(suggested.seller.street)
    suggested.seller.postalCode = confirmDraftField(suggested.seller.postalCode)
    suggested.seller.city = confirmDraftField(suggested.seller.city)
    suggested.seller.countryCode = confirmDraftField(
      suggested.seller.countryCode,
    )
    suggested.seller.vatId = confirmDraftField(suggested.seller.vatId!)
    suggested.payment.iban = confirmDraftField(suggested.payment.iban)
    expect(() => verifyInvoiceDraft(reviewPayment(suggested))).toThrow(
      'Eine optionale Angabe muss vor dem Export geprüft werden.',
    ) // BIC is still unresolved.
    suggested.payment.bic = confirmDraftField(suggested.payment.bic!)
    const invoice = verifyInvoiceDraft(reviewPayment(suggested))
    expect(invoice.seller).toEqual(mockInvoice.seller)
    expect(invoice.payment).toEqual({
      iban: mockInvoice.payment.iban,
      bic: mockInvoice.payment.bic,
      dueDate: mockInvoice.payment.dueDate,
    })
    expect(invoice).not.toHaveProperty('profileAssociation')
    suggested.seller.name = editDraftField(suggested.seller.name, 'Andere GmbH')
    expect(() => verifyInvoiceDraft(suggested)).toThrow(/Zuordnung/)
  })

  it('does not silently pair a reviewed profile BIC with a changed IBAN', () => {
    const draft = reviewedDraft()
    draft.seller = createInvoiceDraft().seller
    draft.payment = createInvoiceDraft().payment
    const profile = {
      ...mockInvoice.seller,
      iban: mockInvoice.payment.iban,
      bic: mockInvoice.payment.bic!,
    }
    let proposed = applySellerProfile(draft, profile)
    for (const key of [
      'name',
      'street',
      'postalCode',
      'city',
      'countryCode',
      'vatId',
    ] as const) {
      proposed.seller[key] = confirmDraftField(proposed.seller[key]!)
    }
    proposed.payment.iban = editDraftField(
      proposed.payment.iban,
      'DE00123456789012345678',
    )
    proposed.payment.bic = confirmDraftField(proposed.payment.bic!)
    proposed = releaseProfileSeller(proposed, profile)
    expect(() => verifyInvoiceDraft(proposed)).toThrow(/BIC und IBAN/)
    proposed = releaseProfileAccount(proposed, profile)
    expect(() => verifyInvoiceDraft(proposed)).toThrow(/BIC und IBAN/)
    proposed.payment.bic = editDraftField(proposed.payment.bic!, 'ABCDEFGH')
    proposed = releaseProfileSeller(proposed, profile)
    proposed = releaseProfileAccount(proposed, profile)
    expect(verifyInvoiceDraft(reviewPayment(proposed)).payment.bic).toBe(
      'ABCDEFGH',
    )
    proposed.payment.iban = editDraftField(
      proposed.payment.iban,
      'DE99123456789012345678',
    )
    expect(() => verifyInvoiceDraft(proposed)).toThrow()
  })

  it('invalidates manual profile releases when seller, account evidence or settings change', () => {
    let draft = reviewedDraft()
    draft.seller = createInvoiceDraft().seller
    draft.payment = createInvoiceDraft().payment
    const profile = { ...mockInvoice.seller, iban: mockInvoice.payment.iban }
    draft = applySellerProfile(draft, profile)
    for (const key of [
      'name',
      'street',
      'postalCode',
      'city',
      'countryCode',
      'vatId',
    ] as const)
      draft.seller[key] = confirmDraftField(draft.seller[key]!)
    draft.payment.iban = confirmDraftField(draft.payment.iban)
    draft = applySellerProfile(draft, {})
    draft = releaseProfileSeller(draft, {})
    draft = releaseProfileAccount(draft, {})
    expect(verifyInvoiceDraft(reviewPayment(draft)).payment.iban).toBe(
      profile.iban,
    )
    const changedSeller = structuredClone(draft)
    changedSeller.seller.name = editDraftField(
      changedSeller.seller.name,
      'Andere GmbH',
    )
    expect(() => verifyInvoiceDraft(changedSeller)).toThrow(/Zuordnung/)
    const changedAndReverted = applySellerProfile(changedSeller, {})
    changedAndReverted.seller.name = editDraftField(
      changedAndReverted.seller.name,
      mockInvoice.seller.name,
    )
    expect(() =>
      verifyInvoiceDraft(applySellerProfile(changedAndReverted, {})),
    ).toThrow(/Zuordnung/)
    const changedEvidence = structuredClone(draft)
    changedEvidence.payment.iban.pdfEvidence = {
      value: 'DE00123456789012345678',
    }
    expect(() => verifyInvoiceDraft(changedEvidence)).toThrow(/Zuordnung/)
    const changedProfile = applySellerProfile(draft, { name: 'Neues Profil' })
    expect(() => verifyInvoiceDraft(changedProfile)).toThrow(/Zuordnung/)
  })
})
