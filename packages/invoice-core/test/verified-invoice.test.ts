import { describe, expect, it } from 'vitest'
import {
  confirmDraftField,
  confirmPaymentReview,
  confirmRetainedVatCopy,
  createInvoiceDraft,
  editDraftField,
  parseVerifiedInvoice,
  refreshPaymentConditions,
  retainedVatCopyConflict,
  setDuplicatePageDecision,
  validateInvoiceDraft,
  verifyInvoiceDraft,
} from '../src/index'
import { mockInvoice } from '../src/mock-invoice'
import {
  SAMPLE_PDF_IDENTITY,
  reviewedSyntheticPayload,
} from './reviewed-payload-fixture'
import { reviewedProfileDraft } from './reviewed-profile-fixture'
import type { InvoiceDraft } from '../src/index'

const withPaymentReview = (draft: InvoiceDraft, payable = 35700) =>
  confirmPaymentReview({
    ...draft,
    payment: {
      ...draft.payment,
      printedPayable: editDraftField({ status: 'missing' }, payable),
    },
  })

describe('verifyInvoiceDraft', () => {
  it('explains that invoice party countries require an ISO code', () => {
    const draft = reviewedProfileDraft()
    draft.seller.countryCode = {
      value: 'Deutschland',
      status: 'user-edited',
    }
    draft.buyer.countryCode = {
      value: 'Deutschland',
      status: 'user-edited',
    }

    expect(
      validateInvoiceDraft(draft).filter(
        (issue) =>
          issue.path === 'seller.countryCode' ||
          issue.path === 'buyer.countryCode',
      ),
    ).toEqual([
      {
        path: 'seller.countryCode',
        message:
          'Bitte den zweistelligen ISO-Ländercode eingeben (z. B. DE statt Deutschland).',
        severity: 'error',
      },
      {
        path: 'buyer.countryCode',
        message:
          'Bitte den zweistelligen ISO-Ländercode eingeben (z. B. DE statt Deutschland).',
        severity: 'error',
      },
    ])
  })

  it('blocks export until unresolved country evidence is explicitly confirmed', () => {
    const draft = reviewedProfileDraft()
    for (const field of [
      ...Object.values(draft.seller),
      draft.payment.iban,
      draft.payment.bic,
    ])
      if (field) delete field.origin
    draft.seller.countryCode.competingEvidence = {
      value: 'Country: Freedonia',
      source: {
        page: 1,
        sourceText: 'Country: Freedonia',
        sourceItemIds: ['unknown-country'],
      },
    }

    expect(() => verifyInvoiceDraft(withPaymentReview(draft))).toThrow(
      'Angaben müssen erneut geprüft werden.',
    )

    draft.seller.countryCode = confirmDraftField(draft.seller.countryCode)
    expect(() => verifyInvoiceDraft(withPaymentReview(draft))).not.toThrow()
  })

  it('blocks an otherwise exportable buyer until its review requirement is confirmed', () => {
    const draft = reviewedProfileDraft()
    for (const field of [
      ...Object.values(draft.seller),
      draft.payment.iban,
      draft.payment.bic,
    ])
      if (field) delete field.origin
    expect(() => verifyInvoiceDraft(withPaymentReview(draft))).not.toThrow()
    draft.buyer.countryCode.reviewRequired = true
    expect(() => verifyInvoiceDraft(withPaymentReview(draft))).toThrow(
      'Angaben müssen erneut geprüft werden.',
    )
    draft.buyer.countryCode = confirmDraftField(draft.buyer.countryCode)
    expect(() => verifyInvoiceDraft(withPaymentReview(draft))).not.toThrow()
  })

  it('requires actual terms or a date for positive payable without breaking legacy parsing', () => {
    const draft = reviewedProfileDraft()
    draft.dueDate = { status: 'missing' }
    expect(validateInvoiceDraft(draft)).toContainEqual(
      expect.objectContaining({ path: 'payment.terms', severity: 'error' }),
    )
    expect(() => verifyInvoiceDraft(draft)).toThrow(/BR-CO-25/)
    const { dueDate: _dueDate, ...payment } = mockInvoice.payment
    expect(
      reviewedSyntheticPayload({ ...mockInvoice, payment }, 35700).payment
        .dueDate,
    ).toBeUndefined()
    draft.payment.terms = { value: 'Sofort fällig', status: 'user-confirmed' }
    expect(verifyInvoiceDraft(withPaymentReview(draft)).payment.terms).toBe(
      'Sofort fällig',
    )
  })
  it('carries reviewed printed amounts and absolute terms without changing totals', () => {
    let draft = reviewedProfileDraft()
    const terms =
      'bis 10.01.2026 2 % Skonto Skontobetrag: 7,14 EUR Zahlbetrag mit Skonto: 349,86 EUR\nzahlbar bis 31.01.2026 netto Zahlbetrag ohne Skonto: 357,00 EUR'
    draft.payment.terms = { value: terms, status: 'user-confirmed' }
    draft = refreshPaymentConditions(draft)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/optionale/)
    draft.payment.conditions!.discount = confirmDraftField(
      draft.payment.conditions!.discount!,
    )
    draft.payment.conditions!.net = confirmDraftField(
      draft.payment.conditions!.net!,
    )
    draft.payment.conditions!.discountAmountMinor = confirmDraftField(
      draft.payment.conditions!.discountAmountMinor!,
    )
    draft.payment.conditions!.discountedPayableAmountMinor = confirmDraftField(
      draft.payment.conditions!.discountedPayableAmountMinor!,
    )
    draft.payment.conditions!.netPayableAmountMinor = confirmDraftField(
      draft.payment.conditions!.netPayableAmountMinor!,
    )
    draft.dueDate = { value: '2026-01-31', status: 'user-confirmed' }
    const invoice = verifyInvoiceDraft(withPaymentReview(draft))
    expect(invoice.payment.conditions).toMatchObject({
      discount: {
        kind: 'absolute',
        date: '2026-01-10',
        percentBasisPoints: 200,
      },
      net: { kind: 'absolute', date: '2026-01-31' },
      discountAmountMinor: 714,
      discountedPayableAmountMinor: 34986,
      netPayableAmountMinor: 35700,
    })
    expect(invoice.grossTotalMinor).toBe(mockInvoice.grossTotalMinor)
    expect(
      parseVerifiedInvoice(JSON.parse(JSON.stringify(invoice))).payment
        .conditions,
    ).toEqual(invoice.payment.conditions)
    draft.dueDate.value = '2026-01-10'
    expect(() => verifyInvoiceDraft(draft)).toThrow(/widersprechen/)
    draft.dueDate.value = '2026-01-31'
    draft.payment.conditions!.discountAmountMinor.value = 715
    expect(() => verifyInvoiceDraft(draft)).toThrow(/übereinstimmen/)
  })
  it('requires review of each parsed clause and retains accepted terms', () => {
    let draft = reviewedProfileDraft()
    draft.payment.terms = {
      value: 'innerhalb 10 Tagen 2 % Skonto, ansonsten 30 Tage netto',
      status: 'user-confirmed',
    }
    draft = refreshPaymentConditions(draft)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/optionale/)
    draft.payment.conditions!.discount = confirmDraftField(
      draft.payment.conditions!.discount!,
    )
    expect(() => verifyInvoiceDraft(draft)).toThrow(/optionale/)
    draft.payment.conditions!.net = confirmDraftField(
      draft.payment.conditions!.net!,
    )
    const invoice = verifyInvoiceDraft(withPaymentReview(draft))
    expect(
      parseVerifiedInvoice(JSON.parse(JSON.stringify(invoice))).payment,
    ).toMatchObject({
      terms: draft.payment.terms.value,
      conditions: {
        discount: {
          days: 10,
          percentBasisPoints: 200,
          anchor: { kind: 'unknown' },
        },
        net: { days: 30, anchor: { kind: 'unknown' } },
      },
    })
    draft.payment.terms.value =
      'innerhalb 10 Tagen 3 % Skonto, ansonsten 30 Tage netto'
    expect(() => verifyInvoiceDraft(draft)).toThrow(/übereinstimmen/)
    const changed = refreshPaymentConditions(draft)
    expect(changed.payment.conditions?.discount?.status).toBe('uncertain')
  })
  it('creates a verified invoice only from reviewer-resolved values', () => {
    const draft = createInvoiceDraft()
    draft.documentIdentity = SAMPLE_PDF_IDENTITY
    draft.sourcePdfIdentity = SAMPLE_PDF_IDENTITY
    const set = <T>(value: T) => ({ value, status: 'user-confirmed' as const })
    draft.number = set(mockInvoice.number)
    draft.issueDate = set(mockInvoice.issueDate)
    draft.deliveryDate = set(mockInvoice.deliveryDate)
    draft.currency = set(mockInvoice.currency)
    draft.seller = Object.fromEntries(
      Object.entries(mockInvoice.seller).map(([key, value]) => [
        key,
        set(value),
      ]),
    ) as typeof draft.seller
    draft.buyer = Object.fromEntries(
      Object.entries(mockInvoice.buyer).map(([key, value]) => [
        key,
        set(value),
      ]),
    ) as typeof draft.buyer
    draft.lines = mockInvoice.lines.map((line) => ({
      description: set(line.description),
      quantity: set(line.quantity),
      unitCode: set(line.unitCode),
      unitPriceMinor: set(line.unitPriceMinor),
      netAmountMinor: set(line.netAmountMinor),
      vatRateBasisPoints: set(line.vatRateBasisPoints),
    }))
    draft.vatBreakdown = mockInvoice.vatBreakdown.map((vat) => ({
      rateBasisPoints: set(vat.rateBasisPoints),
      taxableAmountMinor: set(vat.taxableAmountMinor),
      taxAmountMinor: set(vat.taxAmountMinor),
    }))
    draft.netTotalMinor = set(mockInvoice.netTotalMinor)
    draft.taxTotalMinor = set(mockInvoice.taxTotalMinor)
    draft.grossTotalMinor = set(mockInvoice.grossTotalMinor)
    draft.payment.iban = set(mockInvoice.payment.iban)
    draft.payment.bic = set(mockInvoice.payment.bic!)
    draft.payment.reference = set(mockInvoice.payment.reference!)
    draft.dueDate = set(mockInvoice.payment.dueDate!)

    expect(verifyInvoiceDraft(withPaymentReview(draft))).toEqual(
      expect.objectContaining(mockInvoice),
    )

    const unit = draft.lines[0]!.unitCode
    draft.lines[0]!.unitCode = { status: 'missing' }
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Einheit/)
    draft.lines[0]!.unitCode = unit

    draft.lines[0]!.priceBasisQuantity = { status: 'missing' }
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Preiseinheit/)
    delete draft.lines[0]!.priceBasisQuantity

    draft.lines[0]!.quantity.latestEvidenceMissing = true
    expect(() => verifyInvoiceDraft(draft)).toThrow(/erneut geprüft/)
    draft.lines[0]!.quantity = confirmDraftField(draft.lines[0]!.quantity)
    expect(verifyInvoiceDraft(withPaymentReview(draft))).toEqual(
      expect.objectContaining(mockInvoice),
    )

    for (const role of ['seller', 'buyer'] as const) {
      draft[role].countryCode = {
        value: 'DE',
        confidence: 'low',
        status: 'uncertain',
      }
      expect(() => verifyInvoiceDraft(withPaymentReview(draft))).toThrow(
        expect.objectContaining({
          issues: expect.arrayContaining([
            expect.objectContaining({ path: [role, 'countryCode'] }),
          ]),
        }),
      )
      draft[role].countryCode = confirmDraftField(draft[role].countryCode)
      expect(verifyInvoiceDraft(withPaymentReview(draft))).toEqual(
        expect.objectContaining(mockInvoice),
      )
    }
  })

  it('rejects uncertain and incomplete fields', () => {
    const draft = createInvoiceDraft()
    draft.number = { value: 'INV-1', status: 'uncertain' }
    expect(() => verifyInvoiceDraft(draft)).toThrow()
  })

  it('requires a duplicate-page decision and keeps copy evidence reversible', () => {
    let draft = reviewedProfileDraft()
    draft.lines = draft.lines.map((line, index) => ({
      ...line,
      occurrence: { page: 1, sourceItemIds: [`1:${index}`] },
    }))
    const copies = draft.lines.map((line, index) => ({
      ...structuredClone(line),
      occurrence: { page: 2, sourceItemIds: [`2:${index}`] },
      description: {
        ...line.description,
        source: {
          page: 2,
          sourceText: 'Synthetic copy',
          sourceItemIds: [`2:${index}`],
        },
      },
    }))
    draft.lines.push(...copies)
    draft.duplicatePageProposals = [
      {
        originalPage: 1,
        copyPage: 2,
        fingerprint: 'synthetic',
        decision: 'pending',
      },
    ]
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Seitenkopien/)
    draft.lines[2]!.reconciliationRequired = true
    draft = setDuplicatePageDecision(draft, 1, 2, 'collapsed')
    expect(verifyInvoiceDraft(withPaymentReview(draft)).lines).toHaveLength(2)
    expect(draft.lines[2]!.description.source).toMatchObject({
      page: 2,
      sourceItemIds: ['2:0'],
    })
    draft = setDuplicatePageDecision(draft, 1, 2, 'kept')
    expect(() => verifyInvoiceDraft(draft)).toThrow(/zugeordnete Positionen/)
    delete draft.lines[2]!.reconciliationRequired
    expect(() => verifyInvoiceDraft(withPaymentReview(draft))).toThrow(
      expect.objectContaining({
        issues: expect.arrayContaining([
          expect.objectContaining({
            path: ['netTotalMinor'],
            message: 'muss der Summe der Nettopositionen entsprechen',
          }),
          expect.objectContaining({
            path: ['vatBreakdown', 0],
            message: 'Nettobetrag muss den Positionen entsprechen',
          }),
        ]),
      }),
    )
    draft.netTotalMinor.value = mockInvoice.netTotalMinor * 2
    draft.taxTotalMinor.value = mockInvoice.taxTotalMinor * 2
    draft.grossTotalMinor.value = mockInvoice.grossTotalMinor * 2
    draft.vatBreakdown[0]!.taxableAmountMinor.value =
      mockInvoice.vatBreakdown[0]!.taxableAmountMinor * 2
    draft.vatBreakdown[0]!.taxAmountMinor.value =
      mockInvoice.vatBreakdown[0]!.taxAmountMinor * 2
    expect(
      verifyInvoiceDraft(withPaymentReview(draft, 71400)).lines,
    ).toHaveLength(4)
  })

  it('requires an explicit, current VAT review after keeping a copy, even for earlier edits', () => {
    let draft = reviewedProfileDraft()
    draft.lines = draft.lines.map((line, index) => ({
      ...line,
      occurrence: { page: 1, sourceItemIds: [`1:${index}`] },
    }))
    draft.lines.push(
      ...draft.lines.map((line, index) => ({
        ...structuredClone(line),
        occurrence: { page: 2, sourceItemIds: [`2:${index}`] },
      })),
    )
    draft.duplicatePageProposals = [
      {
        originalPage: 1,
        copyPage: 2,
        fingerprint: 'synthetic',
        decision: 'collapsed',
      },
    ]
    const vat = draft.vatBreakdown[0]!
    const source = {
      page: 1,
      sourceText: 'synthetic VAT',
      sourceItemIds: ['1:vat'],
      fragments: [
        { page: 2, sourceText: 'synthetic VAT', sourceItemIds: ['2:vat'] },
      ],
    }
    vat.rateBasisPoints.source = source
    vat.taxableAmountMinor = {
      ...vat.taxableAmountMinor,
      source,
      extractedValue: 30000,
      value: 60000,
      status: 'user-edited',
    }
    vat.taxAmountMinor = {
      ...vat.taxAmountMinor,
      source,
      extractedValue: 5700,
      value: 11400,
      status: 'user-edited',
    }
    draft.netTotalMinor.value = 60000
    draft.taxTotalMinor.value = 11400
    draft.grossTotalMinor.value = 71400

    draft = setDuplicatePageDecision(draft, 1, 2, 'kept')
    expect(draft.vatBreakdown[0]!.taxAmountMinor.value).toBe(11400)
    expect(retainedVatCopyConflict(draft, draft.vatBreakdown[0]!)).toBe(true)
    expect(validateInvoiceDraft(draft)).toContainEqual(
      expect.objectContaining({
        path: 'vatBreakdown.0.rateBasisPoints',
        severity: 'error',
      }),
    )
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Seitenkopien/)

    draft.vatBreakdown[0] = confirmRetainedVatCopy(
      draft,
      draft.vatBreakdown[0]!,
    )
    expect(
      verifyInvoiceDraft(withPaymentReview(draft, 71400)).lines,
    ).toHaveLength(4)

    const changedEvidence = structuredClone(draft)
    changedEvidence.vatBreakdown[0]!.taxAmountMinor.source!.sourceText =
      'synthetic changed VAT evidence'
    expect(
      retainedVatCopyConflict(
        changedEvidence,
        changedEvidence.vatBreakdown[0]!,
      ),
    ).toBe(true)
    expect(() => verifyInvoiceDraft(changedEvidence)).toThrow(/Seitenkopien/)
    const changedStatus = structuredClone(draft)
    changedStatus.vatBreakdown[0]!.taxAmountMinor.status = 'user-confirmed'
    expect(
      retainedVatCopyConflict(changedStatus, changedStatus.vatBreakdown[0]!),
    ).toBe(true)
    expect(() => verifyInvoiceDraft(changedStatus)).toThrow(/Seitenkopien/)

    draft.vatBreakdown[0].taxAmountMinor.value = 11401
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Seitenkopien/)
    draft.vatBreakdown[0].taxAmountMinor.value = 11400

    draft = setDuplicatePageDecision(draft, 1, 2, 'collapsed')
    expect(draft.vatBreakdown[0]!.taxAmountMinor.value).toBe(11400)
    expect(() => verifyInvoiceDraft(draft)).toThrow()
    draft = setDuplicatePageDecision(draft, 1, 2, 'kept')
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Seitenkopien/)
    draft.vatBreakdown[0] = confirmRetainedVatCopy(
      draft,
      draft.vatBreakdown[0]!,
    )
    expect(
      verifyInvoiceDraft(withPaymentReview(draft, 71400)).lines,
    ).toHaveLength(4)
  })

  it('invalidates only the affected copy review and leaves non-copy VAT unchanged', () => {
    const draft = createInvoiceDraft()
    draft.duplicatePageProposals = [
      {
        originalPage: 1,
        copyPage: 2,
        fingerprint: 'synthetic-1',
        decision: 'kept',
      },
      {
        originalPage: 3,
        copyPage: 4,
        fingerprint: 'synthetic-2',
        decision: 'kept',
      },
    ]
    const source = (page: number, copyPage?: number) => ({
      page,
      sourceText: 'synthetic VAT',
      sourceItemIds: [`${page}:vat`],
      ...(copyPage === undefined
        ? {}
        : {
            fragments: [
              {
                page: copyPage,
                sourceText: 'synthetic VAT copy',
                sourceItemIds: [`${copyPage}:vat`],
              },
            ],
          }),
    })
    const vat = (rate: number, evidence: ReturnType<typeof source>) => ({
      rateBasisPoints: {
        value: rate,
        source: evidence,
        status: 'user-confirmed' as const,
      },
      taxableAmountMinor: {
        value: 10000,
        source: evidence,
        status: 'user-confirmed' as const,
      },
      taxAmountMinor: {
        value: 1000,
        source: evidence,
        status: 'user-confirmed' as const,
      },
    })
    draft.vatBreakdown = [
      vat(1900, source(1, 2)),
      vat(700, source(3, 4)),
      vat(0, source(9)),
    ]
    draft.vatBreakdown = draft.vatBreakdown.map((item) =>
      confirmRetainedVatCopy(draft, item),
    )
    expect(
      draft.vatBreakdown.map((item) => item.retainedCopyReview !== undefined),
    ).toEqual([true, true, false])

    const collapsed = setDuplicatePageDecision(draft, 1, 2, 'collapsed')
    expect(collapsed.vatBreakdown[0]!.retainedCopyReview).toBeUndefined()
    expect(collapsed.vatBreakdown[0]!.taxAmountMinor.value).toBe(1000)
    expect(retainedVatCopyConflict(collapsed, collapsed.vatBreakdown[0]!)).toBe(
      false,
    )
    expect(retainedVatCopyConflict(collapsed, collapsed.vatBreakdown[1]!)).toBe(
      false,
    )
    expect(retainedVatCopyConflict(collapsed, collapsed.vatBreakdown[2]!)).toBe(
      false,
    )

    const keptAgain = setDuplicatePageDecision(collapsed, 1, 2, 'kept')
    expect(retainedVatCopyConflict(keptAgain, keptAgain.vatBreakdown[0]!)).toBe(
      true,
    )
    expect(retainedVatCopyConflict(keptAgain, keptAgain.vatBreakdown[1]!)).toBe(
      false,
    )
    expect(retainedVatCopyConflict(keptAgain, keptAgain.vatBreakdown[2]!)).toBe(
      false,
    )
  })
})
