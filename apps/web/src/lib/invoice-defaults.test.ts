import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applySellerProfile,
  confirmDraftField,
  confirmPaymentReview,
  createInvoiceDraft,
  editDraftField,
  verifyInvoiceDraft,
} from '@app/invoice-core'
import { mockInvoice } from '@app/invoice-core/mock-invoice'
import { reviewedProfileDraft } from '../../../../packages/invoice-core/test/reviewed-profile-fixture'
import {
  applyInvoiceDefaults,
  localCalendarDate,
  reconcileInvoiceDefaults,
} from './invoice-defaults'
import { buildReviewQueue } from './review'
import type { InvoiceDraft } from '@app/invoice-core'

const settings = { invoiceNumberPatterns: [] }
const source = { page: 1, sourceText: 'printed', sourceItemIds: ['1'] }
const makeDraft = (): InvoiceDraft => ({
  ...createInvoiceDraft(),
  documentIdentity: 'doc-1',
  lines: [
    {
      occurrence: { page: 1, sourceItemIds: ['line-1'] },
      description: { value: 'Example', status: 'extracted', source },
      quantity: { value: 1, status: 'extracted' },
      unitCode: { status: 'missing' },
      unitPriceMinor: { value: 100, status: 'extracted' },
      netAmountMinor: { value: 100, status: 'extracted' },
      vatRateBasisPoints: { status: 'missing' },
    },
  ],
})

afterEach(() => vi.unstubAllEnvs())

describe('invoice suggestions', () => {
  it('uses the local date on both sides of UTC midnight', () => {
    vi.stubEnv('TZ', 'Pacific/Kiritimati')
    expect(localCalendarDate(new Date('2025-12-31T12:15:00Z'))).toBe(
      '2026-01-01',
    )
    vi.stubEnv('TZ', 'America/Los_Angeles')
    expect(localCalendarDate(new Date('2026-01-01T00:15:00Z'))).toBe(
      '2025-12-31',
    )
  })

  it('makes missing values review-required suggestions without source or VAT category', () => {
    const result = applyInvoiceDefaults(makeDraft(), settings, '2026-01-01')
    expect(result.issueDate).toEqual({
      value: '2026-01-01',
      status: 'profile-suggested',
      origin: 'settings-default',
    })
    expect(result.lines[0]!.unitCode).toEqual({
      value: 'C62',
      status: 'profile-suggested',
      origin: 'settings-default',
    })
    expect(result.lines[0]!.vatRateBasisPoints).toEqual({
      value: 1900,
      status: 'profile-suggested',
      origin: 'settings-default',
    })
    expect(result.lines[0]).not.toHaveProperty('vatCategory')
    expect(buildReviewQueue(result).map((issue) => issue.path)).toEqual(
      expect.arrayContaining([
        'issueDate',
        'lines.0.unitCode',
        'lines.0.vatRateBasisPoints',
      ]),
    )
    expect(
      buildReviewQueue(result).find((issue) => issue.path === 'issueDate')
        ?.message,
    ).toContain('Lokales Datum')
    expect(() => verifyInvoiceDraft(result)).toThrow()
  })

  it('suggests DE for genuinely missing seller and buyer countries', () => {
    const result = applyInvoiceDefaults(makeDraft(), settings, '2026-01-01')
    for (const field of [result.seller.countryCode, result.buyer.countryCode]) {
      expect(field).toEqual({
        value: 'DE',
        status: 'profile-suggested',
        origin: 'settings-default',
      })
    }
    expect(buildReviewQueue(result).map((issue) => issue.path)).toEqual(
      expect.arrayContaining(['seller.countryCode', 'buyer.countryCode']),
    )
    expect(() => verifyInvoiceDraft(result)).toThrow()
  })

  it('preserves extracted foreign evidence and reviewer country decisions', () => {
    const draft = applyInvoiceDefaults(makeDraft(), settings, '2026-01-01')
    draft.seller.countryCode = {
      value: 'FR',
      status: 'uncertain',
      source,
      extractedValue: 'FR',
    }
    draft.buyer.countryCode = confirmDraftField(
      editDraftField(draft.buyer.countryCode, 'CH'),
    )
    const profile = { countryCode: 'DE' }
    const result = applySellerProfile(
      applyInvoiceDefaults(
        draft,
        { ...settings, sellerProfile: profile },
        '2026-01-01',
      ),
      profile,
    )
    expect(result.seller.countryCode).toEqual(draft.seller.countryCode)
    expect(result.buyer.countryCode).toEqual(draft.buyer.countryCode)
  })

  it('exposes later country evidence on re-extraction instead of keeping DE', () => {
    const initial = applyInvoiceDefaults(makeDraft(), settings, '2026-01-01')
    initial.buyer.countryCode = confirmDraftField(
      editDraftField(initial.buyer.countryCode, 'CH'),
    )
    const extracted = makeDraft()
    extracted.seller.countryCode = {
      value: 'FR',
      status: 'uncertain',
      source,
      extractedValue: 'FR',
    }
    const result = reconcileInvoiceDefaults(
      extracted,
      initial,
      settings,
      '2026-01-02',
    )
    expect(result.seller.countryCode).toEqual(extracted.seller.countryCode)
    expect(result.buyer.countryCode).toEqual(initial.buyer.countryCode)
  })

  it.each([
    {
      label: 'source text',
      party: 'seller' as const,
      field: { status: 'missing' as const, source },
    },
    {
      label: 'alternative readings',
      party: 'buyer' as const,
      field: {
        status: 'missing' as const,
        alternatives: [
          { value: 'FR', source },
          { value: 'AT', source: { ...source, sourceItemIds: ['2'] } },
        ],
      },
    },
    {
      label: 'competing evidence',
      party: 'seller' as const,
      field: {
        status: 'missing' as const,
        competingEvidence: { value: 'CH', source },
      },
    },
  ])(
    'shows a later missing country with $label instead of retaining DE',
    ({ party, field }) => {
      const initial = applyInvoiceDefaults(makeDraft(), settings, '2026-01-01')
      const extracted = makeDraft()
      extracted[party].countryCode = field

      const result = reconcileInvoiceDefaults(
        extracted,
        initial,
        settings,
        '2026-01-02',
      )

      expect(result[party].countryCode).toEqual(field)
      expect(result[party].countryCode.value).toBeUndefined()
    },
  )

  it('clears an untouched DE seller default for a configured or changed profile country', () => {
    const initial = applyInvoiceDefaults(makeDraft(), settings, '2026-01-01')
    const frenchSettings = {
      ...settings,
      sellerProfile: { countryCode: 'FR' },
    }
    const french = applySellerProfile(
      applyInvoiceDefaults(initial, frenchSettings, '2026-01-01'),
      frenchSettings.sellerProfile,
    )
    expect(french.seller.countryCode).toEqual({
      value: 'FR',
      profileValue: 'FR',
      origin: 'settings-profile',
      status: 'profile-suggested',
    })

    const austrianSettings = {
      ...settings,
      sellerProfile: { countryCode: 'AT' },
    }
    const austrian = applySellerProfile(
      applyInvoiceDefaults(french, austrianSettings, '2026-01-01'),
      austrianSettings.sellerProfile,
    )
    expect(austrian.seller.countryCode).toEqual({
      value: 'AT',
      profileValue: 'AT',
      origin: 'settings-profile',
      status: 'profile-suggested',
    })
    expect(austrian.buyer.countryCode.value).toBe('DE')
  })

  it('restores reviewable DE after removing a seller country profile, but preserves decisions', () => {
    const frenchSettings = {
      ...settings,
      sellerProfile: { countryCode: 'FR' },
    }
    const profileSuggestion = applySellerProfile(
      applyInvoiceDefaults(makeDraft(), frenchSettings, '2026-01-01'),
      frenchSettings.sellerProfile,
    )

    const removed = applySellerProfile(
      applyInvoiceDefaults(profileSuggestion, settings, '2026-01-01'),
      {},
    )
    expect(removed.seller.countryCode).toEqual({
      value: 'DE',
      status: 'profile-suggested',
      origin: 'settings-default',
    })

    const decision = structuredClone(profileSuggestion)
    decision.seller.countryCode = confirmDraftField(
      editDraftField(decision.seller.countryCode, 'CH'),
    )
    const removedAfterDecision = applySellerProfile(
      applyInvoiceDefaults(decision, settings, '2026-01-01'),
      {},
    )
    expect(removedAfterDecision.seller.countryCode).toEqual(
      decision.seller.countryCode,
    )

    const manualEdit = structuredClone(profileSuggestion)
    manualEdit.seller.countryCode = editDraftField(
      manualEdit.seller.countryCode,
      'CH',
    )
    const removedAfterManualEdit = applySellerProfile(
      applyInvoiceDefaults(manualEdit, settings, '2026-01-01'),
      {},
    )
    expect(removedAfterManualEdit.seller.countryCode).toEqual(
      manualEdit.seller.countryCode,
    )
  })

  it.each([
    { label: 'confidence', metadata: { confidence: 'high' as const } },
    {
      label: 'extraction method',
      metadata: { extractionMethod: 'deterministic' as const },
    },
    {
      label: 'original extraction method',
      metadata: { originalExtractionMethod: 'semantic' as const },
    },
  ])(
    'does not replace a profile country carrying $label metadata when removed',
    ({ metadata }) => {
      const profile = { countryCode: 'FR' }
      const profileSuggestion = applySellerProfile(
        applyInvoiceDefaults(
          makeDraft(),
          { ...settings, sellerProfile: profile },
          '2026-01-01',
        ),
        profile,
      )
      const field = {
        ...profileSuggestion.seller.countryCode,
        ...metadata,
      }
      const draft = {
        ...profileSuggestion,
        seller: { ...profileSuggestion.seller, countryCode: field },
      }

      const result = applySellerProfile(
        applyInvoiceDefaults(draft, settings, '2026-01-01'),
        {},
      )

      expect(result.seller.countryCode).toEqual(field)
    },
  )

  it('blocks export independently for each unconfirmed suggestion', () => {
    let draft = reviewedProfileDraft()
    const set = <T>(value: T) => ({ value, status: 'user-confirmed' as const })
    draft.seller = {
      name: set(mockInvoice.seller.name),
      street: set(mockInvoice.seller.street),
      postalCode: set(mockInvoice.seller.postalCode),
      city: set(mockInvoice.seller.city),
      countryCode: set(mockInvoice.seller.countryCode),
      vatId: set(mockInvoice.seller.vatId),
    }
    draft.payment.iban = set(mockInvoice.payment.iban)
    draft.payment.bic = set(mockInvoice.payment.bic ?? '')
    draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
    draft = confirmPaymentReview(draft)
    expect(() => verifyInvoiceDraft(draft)).not.toThrow()
    draft.issueDate = { status: 'missing' }
    draft.lines[0]!.unitCode = { status: 'missing' }
    draft.lines[0]!.vatRateBasisPoints = { status: 'missing' }
    let result = applyInvoiceDefaults(draft, settings, mockInvoice.issueDate)
    expect(() => verifyInvoiceDraft(result)).toThrow()
    result.issueDate = confirmDraftField(result.issueDate)
    result = confirmPaymentReview(result)
    expect(() => verifyInvoiceDraft(result)).toThrow()
    result.lines[0]!.unitCode = confirmDraftField(result.lines[0]!.unitCode)
    expect(() => verifyInvoiceDraft(result)).toThrow()
    result.lines[0]!.vatRateBasisPoints = confirmDraftField(
      result.lines[0]!.vatRateBasisPoints,
    )
    expect(() => verifyInvoiceDraft(result)).not.toThrow()
  })

  it('only fills truly missing and blank fields, never evidence or explicit clears', () => {
    const draft = makeDraft()
    draft.issueDate = { value: '', status: 'missing' }
    draft.lines[0]!.unitCode = { value: '', status: 'missing', source }
    draft.lines[0]!.vatRateBasisPoints = {
      status: 'user-edited',
      extractionMethod: 'user',
    }
    const result = applyInvoiceDefaults(draft, settings, '2026-01-01')
    expect(result.issueDate.value).toBe('2026-01-01')
    expect(result.lines[0]!.unitCode).toEqual(draft.lines[0]!.unitCode)
    expect(result.lines[0]!.vatRateBasisPoints).toEqual(
      draft.lines[0]!.vatRateBasisPoints,
    )
    draft.issueDate = { value: '2025-10-30', status: 'extracted', source }
    draft.lines[0]!.unitCode = { value: 'KGM', status: 'extracted', source }
    draft.lines[0]!.vatRateBasisPoints = {
      value: 0,
      status: 'extracted',
      source,
    }
    const withEvidence = applyInvoiceDefaults(draft, settings, '2026-01-01')
    expect(withEvidence.issueDate).toEqual(draft.issueDate)
    expect(withEvidence.lines[0]!.unitCode).toEqual(draft.lines[0]!.unitCode)
    expect(withEvidence.lines[0]!.vatRateBasisPoints).toEqual(
      draft.lines[0]!.vatRateBasisPoints,
    )
  })

  it('keeps the first suggested date on retry, accepts later PDF evidence, and resets for another file', () => {
    const initial = reconcileInvoiceDefaults(
      makeDraft(),
      null,
      settings,
      '2026-01-01',
    )
    const blankRetry = makeDraft()
    blankRetry.issueDate = { value: '', status: 'missing' }
    const retry = reconcileInvoiceDefaults(
      blankRetry,
      initial,
      settings,
      '2026-01-02',
    )
    expect(retry.issueDate).toEqual(initial.issueDate)
    const evidenced = makeDraft()
    evidenced.issueDate = { value: '2025-12-01', status: 'extracted', source }
    evidenced.lines[0]!.unitCode = { value: 'KGM', status: 'extracted', source }
    evidenced.lines[0]!.vatRateBasisPoints = {
      value: 700,
      status: 'extracted',
      source,
    }
    const withEvidence = reconcileInvoiceDefaults(
      evidenced,
      retry,
      settings,
      '2026-01-02',
    )
    expect(withEvidence.issueDate).toEqual(evidenced.issueDate)
    expect(withEvidence.lines[0]!.unitCode).toEqual(
      evidenced.lines[0]!.unitCode,
    )
    expect(withEvidence.lines[0]!.vatRateBasisPoints).toEqual(
      evidenced.lines[0]!.vatRateBasisPoints,
    )
    const newFile = makeDraft()
    newFile.documentIdentity = 'doc-2'
    expect(
      reconcileInvoiceDefaults(newFile, initial, settings, '2026-01-02')
        .issueDate.value,
    ).toBe('2026-01-02')
  })

  it('does not hide ambiguous evidence arriving in a missing field on retry', () => {
    const initial = reconcileInvoiceDefaults(
      makeDraft(),
      null,
      settings,
      '2026-01-01',
    )
    const extracted = makeDraft()
    extracted.issueDate = { status: 'missing', source }
    extracted.lines[0]!.unitCode = { status: 'missing', source }
    extracted.lines[0]!.vatRateBasisPoints = {
      status: 'missing',
      alternatives: [{ value: 700, source }],
    }
    const result = reconcileInvoiceDefaults(
      extracted,
      initial,
      settings,
      '2026-01-02',
    )
    expect(result.issueDate).toEqual(extracted.issueDate)
    expect(result.lines[0]!.unitCode).toEqual(extracted.lines[0]!.unitCode)
    expect(result.lines[0]!.vatRateBasisPoints).toEqual(
      extracted.lines[0]!.vatRateBasisPoints,
    )
  })

  it('updates or removes only untouched suggestions when settings change', () => {
    const initial = applyInvoiceDefaults(makeDraft(), settings, '2026-01-01')
    const changed = {
      invoiceNumberPatterns: [],
      lineDefaults: { unitCode: 'KGM', vatRateBasisPoints: 700 },
    }
    const updated = applyInvoiceDefaults(initial, changed, '2026-01-02')
    expect(updated.issueDate).toEqual(initial.issueDate)
    expect(updated.lines[0]!.unitCode.value).toBe('KGM')
    expect(updated.lines[0]!.vatRateBasisPoints.value).toBe(700)
    updated.lines[0]!.unitCode = confirmDraftField(updated.lines[0]!.unitCode)
    updated.lines[0]!.vatRateBasisPoints = {
      status: 'user-edited',
      extractionMethod: 'user',
      origin: 'settings-default',
    }
    const disabled = {
      invoiceNumberPatterns: [],
      lineDefaults: { unitCode: null, vatRateBasisPoints: null },
    }
    const preserved = applyInvoiceDefaults(updated, disabled, '2026-01-02')
    expect(preserved.lines[0]!.unitCode).toEqual(updated.lines[0]!.unitCode)
    expect(preserved.lines[0]!.vatRateBasisPoints).toEqual(
      updated.lines[0]!.vatRateBasisPoints,
    )
    const removed = applyInvoiceDefaults(initial, disabled, '2026-01-02')
    expect(removed.lines[0]!.unitCode).toEqual({ status: 'missing' })
    expect(removed.lines[0]!.vatRateBasisPoints).toEqual({ status: 'missing' })
    expect(
      applyInvoiceDefaults(removed, changed, '2026-01-02').lines[0]!.unitCode
        .value,
    ).toBe('KGM')
  })

  it('retains explicit date and line decisions during re-extraction', () => {
    const initial = applyInvoiceDefaults(makeDraft(), settings, '2026-01-01')
    initial.issueDate = editDraftField(initial.issueDate, '')
    initial.lines[0]!.unitCode = editDraftField(initial.lines[0]!.unitCode, '')
    initial.lines[0]!.vatRateBasisPoints = confirmDraftField(
      initial.lines[0]!.vatRateBasisPoints,
    )
    const retry = reconcileInvoiceDefaults(
      makeDraft(),
      initial,
      settings,
      '2026-01-02',
    )
    expect(retry.issueDate).toEqual(initial.issueDate)
    expect(retry.lines[0]!.unitCode).toEqual(initial.lines[0]!.unitCode)
    expect(retry.lines[0]!.vatRateBasisPoints).toEqual(
      initial.lines[0]!.vatRateBasisPoints,
    )
  })

  it('retains confirmed suggestions but exposes contradictory new PDF values', () => {
    const initial = applyInvoiceDefaults(makeDraft(), settings, '2026-01-01')
    initial.issueDate = confirmDraftField(initial.issueDate)
    initial.lines[0]!.unitCode = confirmDraftField(initial.lines[0]!.unitCode)
    const extracted = makeDraft()
    extracted.issueDate = { value: '2025-12-01', status: 'extracted', source }
    extracted.lines[0]!.unitCode = { value: 'KGM', status: 'extracted', source }
    const result = reconcileInvoiceDefaults(
      extracted,
      initial,
      settings,
      '2026-01-02',
    )
    expect(result.issueDate.value).toBe('2026-01-01')
    expect(result.issueDate.competingEvidence).toEqual({
      value: '2025-12-01',
      source,
    })
    expect(result.lines[0]!.unitCode.value).toBe('C62')
    expect(result.lines[0]!.unitCode.competingEvidence).toEqual({
      value: 'KGM',
      source,
    })
  })
})
