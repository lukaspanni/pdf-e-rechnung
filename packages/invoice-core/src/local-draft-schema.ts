import { z } from 'zod'

// Persisted formats are immutable; extensions require a new version.
const text = z.string()
const number = z.number().finite()
const box = z.strictObject({
  x: number,
  y: number,
  width: number,
  height: number,
})
const provenance = z.strictObject({
  source: z.enum(['pdf-text', 'generated']),
  pluginId: text.optional(),
  description: text.optional(),
})
const sourceBase = {
  page: number,
  sourceText: text,
  sourceItemIds: z.array(text),
  boundingBox: box.optional(),
  label: text.optional(),
  provenance: provenance.optional(),
  textSegments: z
    .array(
      z.strictObject({
        start: number,
        end: number,
        itemId: text,
        boundingBox: box.optional(),
      }),
    )
    .optional(),
}
const fragment = z.strictObject(sourceBase)
const source = z.strictObject({
  ...sourceBase,
  fragments: z.array(fragment).optional(),
})
const observationSource = z.strictObject({
  page: number,
  sourceText: text,
  sourceItemIds: z.array(text),
  boundingBox: box.optional(),
})
const observation = z.strictObject({
  amountMinor: number,
  source: observationSource,
  ambiguous: z.literal(true).optional(),
})

function createLocalInvoiceDraftSchema(version: 1 | 2) {
  function field<T extends z.ZodType>(value: T) {
    const evidence = z.strictObject({ value, source: source.optional() })
    return z.strictObject({
      value: value.optional(),
      extractedValue: value.optional(),
      originalExtractedValue: value.optional(),
      extractionMethod: z
        .enum(['deterministic', 'semantic', 'user'])
        .optional(),
      originalExtractionMethod: z
        .enum(['deterministic', 'semantic'])
        .optional(),
      confidence: z.enum(['low', 'medium', 'high']).optional(),
      status: z.enum([
        'extracted',
        'uncertain',
        'profile-suggested',
        'user-confirmed',
        'user-edited',
        'missing',
      ]),
      source: source.optional(),
      origin: z.enum(['settings-profile', 'settings-default']).optional(),
      profileValue: value.optional(),
      profileAccountReleased: z.boolean().optional(),
      profileAccountIban: text.optional(),
      profileAccountReleaseIban: text.optional(),
      profileSellerReleased: z.boolean().optional(),
      pdfEvidence: evidence.optional(),
      competingEvidence: evidence.optional(),
      competingEvidenceHistory: z.array(evidence).optional(),
      ...(version === 2 ? { reviewRequired: z.literal(true).optional() } : {}),
      latestEvidenceMissing: z.boolean().optional(),
      alternatives: z
        .array(
          z.strictObject({
            value,
            source: source.optional(),
            label: text.optional(),
          }),
        )
        .optional(),
    })
  }
  const stringField = field(text)
  const numberField = field(number)
  const categoryField = field(z.enum(['Z', 'E', 'AE']))
  const party = z.strictObject({
    name: stringField,
    street: stringField,
    postalCode: stringField,
    city: stringField,
    countryCode: stringField,
    vatId: stringField.optional(),
  })
  const anchor = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('unknown') }),
    z.strictObject({
      kind: z.literal('invoice-date'),
      date: z.iso.date().optional(),
    }),
    z.strictObject({
      kind: z.literal('receipt-date'),
      date: z.iso.date().optional(),
    }),
    z.strictObject({ kind: z.literal('other'), date: z.iso.date().optional() }),
  ])
  const days = z.number().int().min(1).max(3650)
  const percentage = z.number().int().min(1).max(10000)
  const discount = z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('relative'),
      days,
      percentBasisPoints: percentage,
      anchor,
    }),
    z.strictObject({
      kind: z.literal('absolute'),
      date: z.iso.date(),
      percentBasisPoints: percentage,
    }),
  ])
  const net = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('relative'), days, anchor }),
    z.strictObject({ kind: z.literal('absolute'), date: z.iso.date() }),
  ])
  const association = z.strictObject({ profileRevision: text, binding: text })

  return z.strictObject({
    documentIdentity: text.optional(),
    sourcePdfIdentity: text.optional(),
    profileAssociation: association.optional(),
    profileSellerRelease: association.optional(),
    profileAccountRelease: association.optional(),
    profileSuggestionRevision: text.optional(),
    removedLineKeys: z.array(text).optional(),
    removedLineSources: z.array(text).optional(),
    removedLineContexts: z
      .array(z.strictObject({ sourceKey: text, contextKey: text }))
      .optional(),
    removedVatRates: z.array(number).optional(),
    duplicatePageProposals: z
      .array(
        z.strictObject({
          originalPage: number,
          copyPage: number,
          fingerprint: text,
          decision: z.enum(['pending', 'collapsed', 'kept']),
        }),
      )
      .optional(),
    number: stringField,
    issueDate: stringField,
    deliveryDate: stringField,
    dueDate: stringField,
    currency: stringField,
    seller: party,
    buyer: party,
    zeroVatCategory: categoryField.optional(),
    zeroVatExemptionReason: stringField.optional(),
    zeroVatReasonCategory: categoryField.optional(),
    zeroVatReviewBinding: text.optional(),
    lines: z.array(
      z.strictObject({
        manualId: text.optional(),
        occurrence: z
          .strictObject({
            page: number,
            sourceItemIds: z.array(text),
            position: text.optional(),
            tableContext: text.optional(),
            articleId: text.optional(),
            articleIdSource: source.optional(),
            alternateLocations: z.array(source).optional(),
          })
          .optional(),
        reconciliationRequired: z.boolean().optional(),
        description: stringField,
        quantity: numberField,
        unitCode: stringField,
        unitPriceMinor: numberField,
        priceBasisQuantity: numberField.optional(),
        netAmountMinor: numberField,
        vatRateBasisPoints: numberField,
      }),
    ),
    vatBreakdown: z.array(
      z.strictObject({
        reconciliationRequired: z.boolean().optional(),
        retainedCopyReview: text.optional(),
        rateBasisPoints: numberField,
        taxableAmountMinor: numberField,
        taxAmountMinor: numberField,
      }),
    ),
    netTotalMinor: numberField,
    taxTotalMinor: numberField,
    grossTotalMinor: numberField,
    payment: z.strictObject({
      iban: stringField,
      bic: stringField.optional(),
      reference: stringField,
      terms: stringField,
      conditions: z
        .strictObject({
          discount: field(discount).optional(),
          net: field(net).optional(),
          discountAmountMinor: numberField.optional(),
          discountedPayableAmountMinor: numberField.optional(),
          netPayableAmountMinor: numberField.optional(),
        })
        .optional(),
      derivedDueDate: z.strictObject({ date: text, key: text }).optional(),
      printedPayable: numberField.optional(),
      reviewBinding: text.optional(),
      payableObservations: z.array(observation).optional(),
      latestPayableObservations: z.array(observation).optional(),
    }),
  })
}

export const localInvoiceDraftV1Schema = createLocalInvoiceDraftSchema(1)
export const localInvoiceDraftV2Schema = createLocalInvoiceDraftSchema(2)
