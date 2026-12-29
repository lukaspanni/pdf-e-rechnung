// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  applySellerProfile,
  confirmDraftField,
  createInvoiceDraft,
  editDraftField,
} from '@app/invoice-core'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import {
  applyInvoiceDefaults,
  reconcileInvoiceDefaults,
} from './invoice-defaults'
import { buildReviewQueue } from './review'
import type { DocumentModel, DocumentTextItem } from '@app/pdf-core'
import type { InvoiceDraft } from '@app/invoice-core'

const item = (
  id: string,
  text: string,
  x: number,
  y: number,
): DocumentTextItem => ({
  id,
  text,
  boundingBox: { x, y, width: 120, height: 10 },
})

function address(
  role: 'seller' | 'buyer',
  x: number,
  country?: string,
  name = `${role} Example GmbH`,
  postalCity = '12345 Exampletown',
): Array<DocumentTextItem> {
  return [
    item(`${role}-heading`, role === 'seller' ? 'Seller' : 'Buyer', x, 514),
    item(`${role}-name`, name, x, 500),
    item(`${role}-street`, 'Birch Lane 7', x, 486),
    item(`${role}-city`, postalCity, x, 472),
    ...(country ? [item(`${role}-country`, country, x, 458)] : []),
  ]
}

const document = (...pages: Array<Array<DocumentTextItem>>): DocumentModel => ({
  pages: pages.map((textItems, index) => ({ number: index + 1, textItems })),
})

const settings = { invoiceNumberPatterns: [], localDraftEnabled: false }
const countrySource = {
  page: 1,
  sourceText: 'printed country',
  sourceItemIds: ['country'],
}
const unresolvedCountrySource = {
  page: 1,
  sourceText: 'Country: Freedonia',
  sourceItemIds: ['unresolved-country'],
}

const makeDraft = (documentIdentity = 'country-document'): InvoiceDraft => ({
  ...createInvoiceDraft(),
  documentIdentity,
})

async function extractDraft(input: DocumentModel) {
  const result = await runInvoiceExtraction(input)
  if (!result.draft)
    throw new Error('Invoice extraction did not produce a draft')
  return result.draft
}

describe('extracted party countries with invoice defaults', () => {
  it('keeps seller ISO codes and buyer country names instead of replacing them with DE', async () => {
    const extracted = await extractDraft(
      document([
        ...address('seller', 100, 'NL'),
        ...address('buyer', 350, 'Niederlande'),
      ]),
    )
    const result = applyInvoiceDefaults(extracted, settings, '2026-01-01')

    expect(result.seller.countryCode).toMatchObject({
      value: 'NL',
      status: 'uncertain',
      source: { sourceItemIds: expect.arrayContaining(['seller-country']) },
    })
    expect(result.buyer.countryCode).toMatchObject({
      value: 'NL',
      status: 'uncertain',
      source: { sourceItemIds: expect.arrayContaining(['buyer-country']) },
    })
  })

  it('does not default explicitly unknown seller/buyer country evidence', async () => {
    const extracted = await extractDraft(
      document([
        ...address('seller', 100, 'Atlantis'),
        ...address('buyer', 350, 'Country: Freedonia'),
      ]),
    )
    const result = applyInvoiceDefaults(extracted, settings, '2026-01-01')

    expect(result.seller.countryCode).toMatchObject({
      status: 'missing',
      source: {
        sourceText: 'Atlantis',
        sourceItemIds: ['seller-country'],
      },
    })
    expect(result.buyer.countryCode).toMatchObject({
      status: 'missing',
      source: {
        sourceText: 'Country: Freedonia',
        sourceItemIds: ['buyer-country'],
      },
    })
    expect(result.seller.countryCode.value).toBeUndefined()
    expect(result.buyer.countryCode.value).toBeUndefined()
  })

  it('does not apply DE when a split Country label has no value', async () => {
    const extracted = await extractDraft(
      document([
        ...address('seller', 100),
        item('seller-country-label', 'Country:', 100, 458),
        ...address('buyer', 350),
      ]),
    )
    const result = applyInvoiceDefaults(extracted, settings, '2026-01-01')

    expect(result.seller.countryCode).toMatchObject({
      status: 'missing',
      source: {
        sourceText: 'Country:',
        sourceItemIds: ['seller-country-label'],
      },
    })
    expect(result.seller.countryCode.value).toBeUndefined()
    expect(result.buyer.countryCode).toMatchObject({
      value: 'DE',
      origin: 'settings-default',
      status: 'profile-suggested',
    })
  })

  it('does not treat unlabeled lowercase country-like text as ISO codes or default it', async () => {
    const extracted = await extractDraft(
      document([
        ...address('seller', 100, 'in'),
        ...address('buyer', 350, 'it'),
      ]),
    )
    const result = applyInvoiceDefaults(extracted, settings, '2026-01-01')

    expect(result.seller.countryCode).toMatchObject({
      status: 'missing',
      source: { sourceText: 'in', sourceItemIds: ['seller-country'] },
    })
    expect(result.buyer.countryCode).toMatchObject({
      status: 'missing',
      source: { sourceText: 'it', sourceItemIds: ['buyer-country'] },
    })
  })

  it('does not borrow the next party name as a split seller country', async () => {
    const extracted = await extractDraft(
      document([
        item('seller-heading', 'Seller', 100, 600),
        item('seller-name', 'German GmbH', 100, 586),
        item('seller-street', 'Birch Lane 7', 100, 572),
        item('seller-city', '10115 Berlin', 100, 558),
        item('seller-country-label', 'Country:', 100, 544),
        item('buyer-name', 'France', 100, 530),
        item('buyer-street', 'Rue de Paris 1', 100, 516),
        item('buyer-city', '75001 Paris', 100, 502),
      ]),
    )
    const result = applyInvoiceDefaults(extracted, settings, '2026-01-01')

    expect(result.seller.name.value).toBe('German GmbH')
    expect(result.seller.city.value).toBe('Berlin')
    expect(result.buyer.name.value).toBe('France')
    expect(result.seller.countryCode).toMatchObject({
      status: 'missing',
      source: {
        sourceText: 'Country:',
        sourceItemIds: ['seller-country-label'],
      },
    })
    expect(result.seller.countryCode.value).toBeUndefined()
  })

  it('preserves competing country readings and source through defaults', async () => {
    const extracted = await extractDraft(
      document(
        address('seller', 100, 'NL'),
        address('seller', 100, 'Atlantis'),
      ),
    )
    const result = applyInvoiceDefaults(extracted, settings, '2026-01-01')

    expect(result.seller.countryCode).toMatchObject({
      value: 'NL',
      status: 'uncertain',
      alternatives: [
        {
          value: 'Atlantis',
          source: { sourceText: 'Atlantis', sourceItemIds: ['seller-country'] },
        },
      ],
    })
  })

  it('does not apply an alternative address country to the selected party', async () => {
    const sourceDocument = document(
      address('seller', 100, undefined, 'German GmbH', '10115 Berlin'),
      address('seller', 100, 'France', 'French SARL', '75001 Paris'),
    )
    const extracted = await extractDraft(sourceDocument)
    const result = applyInvoiceDefaults(extracted, settings, '2026-01-01')

    expect(result.seller.name.value).toBe('German GmbH')
    expect(result.seller.city.value).toBe('Berlin')
    expect(result.seller.countryCode).toMatchObject({
      status: 'missing',
      alternatives: [
        {
          value: 'FR',
          source: {
            sourceText: 'France',
            sourceItemIds: ['seller-country'],
          },
        },
      ],
    })
    expect(result.seller.countryCode.value).toBeUndefined()

    // A prior reviewer choice survives when this same document later surfaces
    // the alternate address country, but the new evidence must be reviewed.
    const previous = structuredClone(extracted)
    previous.seller.countryCode = {
      value: 'DE',
      status: 'user-confirmed',
    }
    const surfaced = reconcileInvoiceDefaults(
      extracted,
      previous,
      settings,
      '2026-01-02',
    )
    expect(surfaced.seller.countryCode).toMatchObject({
      value: 'DE',
      competingEvidence: {
        value: 'FR',
        source: { sourceText: 'France' },
      },
    })
    const reviewed = structuredClone(surfaced)
    reviewed.seller.countryCode = confirmDraftField(reviewed.seller.countryCode)
    const sameDocumentRetry = await extractDraft(sourceDocument)
    const retry = reconcileInvoiceDefaults(
      sameDocumentRetry,
      reviewed,
      settings,
      '2026-01-03',
    )

    expect(retry.seller.countryCode.value).toBe('DE')
    expect(retry.seller.countryCode.competingEvidence).toBeUndefined()
    expect(retry.seller.countryCode.alternatives).toContainEqual(
      expect.objectContaining({
        value: 'FR',
        source: expect.objectContaining({ sourceText: 'France' }),
      }),
    )
  })

  it('defaults only cleanly missing countries, not nearby invoice text or prose', async () => {
    const extracted = await extractDraft(
      document([
        item('invoice-mention', 'Versand nach Niederlande', 100, 700),
        ...address('seller', 100),
        item('seller-due', 'Fälligkeit: 14 Tage', 100, 458),
        ...address('buyer', 350),
        item('buyer-thanks', 'Vielen Dank für Ihren Auftrag', 350, 458),
      ]),
    )
    const result = applyInvoiceDefaults(extracted, settings, '2026-01-01')

    for (const role of ['seller', 'buyer'] as const) {
      expect(result[role].countryCode).toEqual({
        value: 'DE',
        status: 'profile-suggested',
        origin: 'settings-default',
      })
    }
  })
})

describe('seller profile country precedence', () => {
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

  it('surfaces unresolved later country evidence over an untouched profile suggestion', () => {
    const profile = { countryCode: 'FR' }
    const profileSettings = { ...settings, sellerProfile: profile }
    const initial = applySellerProfile(
      applyInvoiceDefaults(makeDraft(), profileSettings, '2026-01-01'),
      profile,
    )
    const extracted = makeDraft()
    extracted.seller.countryCode = {
      status: 'missing',
      source: countrySource,
    }

    const result = reconcileInvoiceDefaults(
      extracted,
      initial,
      profileSettings,
      '2026-01-02',
    )

    expect(result.seller.countryCode).toEqual({
      status: 'missing',
      source: countrySource,
    })
  })
})

describe('country evidence during re-extraction', () => {
  const alternatives = [
    {
      value: 'FR',
      source: { page: 1, sourceText: 'France', sourceItemIds: ['country-fr'] },
    },
    {
      value: 'AT',
      source: {
        page: 1,
        sourceText: 'Austria',
        sourceItemIds: ['country-at'],
      },
    },
  ]

  it('surfaces a new FR alternative beside an unchanged confirmed DE primary', () => {
    const primarySource = {
      page: 1,
      sourceText: 'Deutschland',
      sourceItemIds: ['de'],
    }
    const french = {
      value: 'FR',
      source: {
        page: 2,
        sourceText: 'France',
        sourceItemIds: ['fr'],
      },
    }
    const current = makeDraft()
    current.seller.countryCode = confirmDraftField({
      value: 'DE',
      extractedValue: 'DE',
      status: 'uncertain',
      source: primarySource,
    })
    const extracted = makeDraft()
    extracted.seller.countryCode = {
      value: 'DE',
      extractedValue: 'DE',
      status: 'uncertain',
      source: primarySource,
      alternatives: [french],
    }

    const result = reconcileInvoiceDefaults(
      extracted,
      current,
      settings,
      '2026-01-02',
    )

    expect(result.seller.countryCode.value).toBe('DE')
    expect(result.seller.countryCode.alternatives).toContainEqual(french)
    expect(result.seller.countryCode.competingEvidence).toEqual(french)

    const reviewed = structuredClone(result)
    reviewed.seller.countryCode = confirmDraftField(reviewed.seller.countryCode)
    const retry = reconcileInvoiceDefaults(
      structuredClone(extracted),
      reviewed,
      settings,
      '2026-01-03',
    )
    expect(retry.seller.countryCode.value).toBe('DE')
    expect(retry.seller.countryCode.competingEvidence).toBeUndefined()
    expect(buildReviewQueue(retry)).not.toContainEqual(
      expect.objectContaining({ path: 'seller.countryCode' }),
    )
  })

  it('keeps a directly selected FR alternative resolved on an identical retry', () => {
    const french = {
      value: 'FR',
      source: {
        page: 2,
        sourceText: 'France',
        sourceItemIds: ['fr'],
      },
    }
    const extracted = makeDraft()
    extracted.seller.countryCode = {
      status: 'missing',
      alternatives: [french],
    }
    const selectedCountry = editDraftField(
      {
        ...extracted.seller.countryCode,
        source: french.source,
        extractedValue: french.value,
      },
      french.value,
    )
    const current = makeDraft()
    current.seller.countryCode = selectedCountry

    const result = reconcileInvoiceDefaults(
      structuredClone(extracted),
      current,
      settings,
      '2026-01-02',
    )

    expect(result.seller.countryCode).toMatchObject({
      value: 'FR',
      status: 'user-edited',
    })
    expect(result.seller.countryCode.competingEvidence).toBeUndefined()
    expect(buildReviewQueue(result)).not.toContainEqual(
      expect.objectContaining({ path: 'seller.countryCode' }),
    )
  })

  const reviewedFrenchCountry = () => {
    const current = applyInvoiceDefaults(makeDraft(), settings, '2026-01-01')
    current.seller.countryCode = confirmDraftField(current.seller.countryCode)
    const extracted = makeDraft()
    extracted.seller.countryCode = { status: 'missing', alternatives }
    const firstReview = reconcileInvoiceDefaults(
      extracted,
      current,
      settings,
      '2026-01-02',
    )
    const french = alternatives[0]!
    const selected = editDraftField(
      {
        ...firstReview.seller.countryCode,
        source: french.source,
        extractedValue: french.value,
      },
      french.value,
    )
    firstReview.seller.countryCode = confirmDraftField(selected)
    return firstReview
  }

  it('does not re-open identical alternative-only evidence after selecting and confirming FR', () => {
    const reviewed = reviewedFrenchCountry()
    const extracted = makeDraft()
    extracted.seller.countryCode = {
      status: 'missing',
      alternatives,
    }
    const retry = reconcileInvoiceDefaults(
      extracted,
      reviewed,
      settings,
      '2026-01-03',
    )

    expect(retry.seller.countryCode).toMatchObject({
      value: 'FR',
      status: 'user-confirmed',
      alternatives,
    })
    expect(retry.seller.countryCode.competingEvidence).toBeUndefined()
    expect(retry.seller.countryCode.latestEvidenceMissing).toBeUndefined()
    expect(buildReviewQueue(retry)).not.toContainEqual(
      expect.objectContaining({ path: 'seller.countryCode' }),
    )
  })

  it.each([
    {
      label: 'changed source',
      evidence: {
        value: 'FR',
        source: {
          page: 2,
          sourceText: 'France',
          sourceItemIds: ['country-fr-new'],
        },
      },
    },
    {
      label: 'new alternative',
      evidence: {
        value: 'IT',
        source: {
          page: 1,
          sourceText: 'Italy',
          sourceItemIds: ['country-it'],
        },
      },
    },
  ])('re-opens review for a genuinely new $label', ({ evidence }) => {
    const reviewed = reviewedFrenchCountry()
    const changed = makeDraft()
    changed.seller.countryCode = {
      status: 'missing',
      alternatives: [...alternatives, evidence],
    }

    const result = reconcileInvoiceDefaults(
      changed,
      reviewed,
      settings,
      '2026-01-03',
    )

    expect(result.seller.countryCode.value).toBe('FR')
    expect(result.seller.countryCode.competingEvidence).toEqual(evidence)
    expect(result.seller.countryCode.alternatives).toEqual([
      ...alternatives,
      evidence,
    ])
    expect(buildReviewQueue(result)).toContainEqual(
      expect.objectContaining({
        path: 'seller.countryCode',
        message: 'Neue PDF-Angabe muss geprüft werden',
      }),
    )
  })

  it.each(['manual edit', 'confirmation'] as const)(
    'preserves a same-document %s and requires renewed review for unknown country evidence',
    (decision) => {
      const current = applyInvoiceDefaults(makeDraft(), settings, '2026-01-01')
      const editedCountry = editDraftField(current.seller.countryCode, 'CH')
      current.seller.countryCode =
        decision === 'confirmation'
          ? confirmDraftField(editedCountry)
          : editedCountry
      const extracted = makeDraft()
      extracted.seller.countryCode = {
        status: 'missing',
        source: unresolvedCountrySource,
      }

      const result = reconcileInvoiceDefaults(
        extracted,
        current,
        settings,
        '2026-01-02',
      )

      expect(result.seller.countryCode).toMatchObject({
        value: 'CH',
        status: decision === 'confirmation' ? 'user-confirmed' : 'user-edited',
        pdfEvidence: {
          value: 'Country: Freedonia',
          source: unresolvedCountrySource,
        },
        competingEvidence: {
          value: 'Country: Freedonia',
          source: unresolvedCountrySource,
        },
      })
      expect(result.seller.countryCode.latestEvidenceMissing).toBeUndefined()
      expect(buildReviewQueue(result)).toContainEqual(
        expect.objectContaining({
          path: 'seller.countryCode',
          message: 'Neue PDF-Angabe muss geprüft werden',
        }),
      )
    },
  )

  it('does not carry a prior document choice into a different document with unresolved country evidence', () => {
    const current = applyInvoiceDefaults(makeDraft(), settings, '2026-01-01')
    current.seller.countryCode = confirmDraftField(
      editDraftField(current.seller.countryCode, 'CH'),
    )
    const extracted = makeDraft('different-document')
    extracted.seller.countryCode = {
      status: 'missing',
      source: unresolvedCountrySource,
    }

    const result = reconcileInvoiceDefaults(
      extracted,
      current,
      settings,
      '2026-01-02',
    )

    expect(result.seller.countryCode).toEqual({
      status: 'missing',
      source: unresolvedCountrySource,
    })
  })
})
