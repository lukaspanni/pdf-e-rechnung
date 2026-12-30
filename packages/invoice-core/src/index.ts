import { z } from 'zod'
import { calculateLineAmount } from './line-amount'
import { paymentAnchorIssue, reviewedInvoiceDate } from './payment-anchor'
import { matchesParsedClause, netDueDateSuggestion, parsePaymentConditions, paymentAmountKeys, paymentConditionsSchema, paymentDeadlineRequired } from './payment-conditions'
import {
  profileAccountReleaseIsCurrent,
  profileAssociationIsCurrent,
  profileSellerReleaseIsCurrent,
} from './seller-profile'
import { retainedVatCopyConflict } from './vat-occurrence'
import { exportReviewSchema } from './export-review-schema'
import { isSourcePdfIdentity } from './pdf-identity'
import { draftPaymentReviewIssue, invoiceReviewBinding, paymentEvidence, unconditionalPaymentAmounts, zeroVatReviewBinding } from './export-review'
import type { DraftPaymentConditions } from './payment-conditions'

export { calculateLineAmount } from './line-amount'
export { assertSourcePdfIdentity, isSourcePdfIdentity, sourcePdfIdentity } from './pdf-identity'
export { localInvoiceDraftV1Schema, localInvoiceDraftV2Schema } from './local-draft-schema'
export { unconditionalPayableObservations } from './payable-observations'
export { mergePayableObservations } from './export-review'
export { clearExportReviews, confirmPaymentReview, confirmZeroVatReview, invalidateExportReviews, invoiceReviewBinding, paymentReviewBinding, unconditionalPaymentAmounts, zeroVatReviewBinding } from './export-review'
export {
  confirmRetainedVatCopy,
  reconcileVatOccurrences,
  retainedVatCopyConflict,
  setDuplicatePageDecision,
} from './vat-occurrence'
export {
  lineOccurrence,
  matchOccurrence,
  occurrenceContextKey,
  occurrenceSourceKey,
  tombstoneDisposition,
} from './line-occurrence'
export {
  applySellerProfile,
  affirmSellerProfile,
  profileAssociationIsCurrent,
  canAffirmSellerProfile,
  profileSellerReleaseIsCurrent,
  profileAccountReleaseIsCurrent,
  releaseProfileSeller,
  releaseProfileAccount,
} from './seller-profile'
export type { SellerProfile } from './seller-profile'
export { draftPaymentConditions, parsePaymentConditions, paymentConditionsSchema, refreshPaymentConditions, netDueDateSuggestion, invalidateDerivedDueDate, paymentDeadlineRequired } from './payment-conditions'
export type { DraftPaymentConditions, PaymentConditions } from './payment-conditions'
export { paymentAnchorIssue, reviewedInvoiceDate, selectedPaymentAnchor, synchronizePaymentInvoiceDate } from './payment-anchor'

export type Money = number

const money = z.number().int().safe().nonnegative()
const vatCategory = z.enum(['S', 'Z', 'E', 'AE'])
export type VatCategory = z.infer<typeof vatCategory>
export type ZeroVatCategory = Exclude<VatCategory, 'S'>
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) => {
      const constructed = new Date(`${value}T00:00:00Z`)
      return (
        Number.isFinite(constructed.getTime()) &&
        constructed.toISOString().startsWith(value)
      )
    },
    {
      message: 'muss ein gültiges Kalenderdatum sein',
    },
  )
const country = z.string().regex(/^[A-Z]{2}$/)
const currency = z.string().regex(/^[A-Z]{3}$/)

export const invoiceSchema = z
  .object({
    number: z.string().trim().min(1),
    issueDate: date,
    deliveryDate: date,
    currency,
    seller: z.object({
      name: z.string().trim().min(1),
      street: z.string().trim().min(1),
      postalCode: z.string().trim().min(1),
      city: z.string().trim().min(1),
      countryCode: country,
      vatId: z.string().trim().min(1),
    }),
    buyer: z.object({
      name: z.string().trim().min(1),
      street: z.string().trim().min(1),
      postalCode: z.string().trim().min(1),
      city: z.string().trim().min(1),
      countryCode: country,
      vatId: z.string().trim().min(1).optional(),
    }),
    lines: z
      .array(
        z.object({
          description: z.string().trim().min(1),
          quantity: z.number().positive(),
          unitCode: z.string().regex(/^[A-Z0-9]{1,3}$/),
          unitPriceMinor: money,
          priceBasisQuantity: z.number().finite().positive().optional(),
          netAmountMinor: money,
          vatCategory: vatCategory.default('S'),
          vatRateBasisPoints: z.number().int().min(0).max(10000),
        }),
      )
      .min(1),
    vatBreakdown: z
      .array(
        z.object({
          vatCategory: vatCategory.default('S'),
          rateBasisPoints: z.number().int().min(0).max(10000),
          taxableAmountMinor: money,
          taxAmountMinor: money,
          exemptionReason: z.string().trim().min(1).optional(),
        }),
      )
      .min(1),
    netTotalMinor: money,
    taxTotalMinor: money,
    grossTotalMinor: money,
    payment: z.object({
      iban: z.string().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/),
      bic: z
        .string()
        .regex(/^[A-Z0-9]{8}([A-Z0-9]{3})?$/)
        .optional(),
      dueDate: date.optional(),
      reference: z.string().trim().min(1).optional(),
      terms: z.string().refine((value) => value.trim().length > 0).optional(),
      conditions: paymentConditionsSchema.optional(),
    }),
    review: exportReviewSchema.optional(),
  })
  .superRefine((invoice, context) => {
    const add = (path: Array<string | number>, message: string) =>
      context.addIssue({ code: 'custom', path, message })
    const sum = (values: Array<number>) =>
      values.reduce((total, value) => total + value, 0)
    const parsedTerms = invoice.payment.terms ? parsePaymentConditions(invoice.payment.terms) : undefined
    const conditions = invoice.payment.conditions
    for (const kind of ['discount', 'net'] as const) {
      const problem = paymentAnchorIssue(conditions?.[kind], invoice.issueDate)
      if (problem) add(['payment', 'conditions', kind], problem)
    }
    if (conditions && invoice.payment.terms) {
      for (const kind of ['discount', 'net'] as const) {
        if (conditions[kind] && !matchesParsedClause(parsedTerms?.[kind], conditions[kind]))
          add(['payment', 'conditions', kind], 'Frist widerspricht dem Zahlungstext')
      }
      for (const key of paymentAmountKeys) {
        if (conditions[key] !== undefined && conditions[key] !== parsedTerms?.[key])
          add(['payment', 'conditions', key], 'Betrag widerspricht dem Zahlungstext')
      }
    }
    if (conditions?.net?.kind === 'absolute' && invoice.payment.dueDate && conditions.net.date !== invoice.payment.dueDate)
      add(['payment', 'dueDate'], 'Fälligkeit widerspricht der Nettofrist')
    const vatKey = (category: VatCategory, rateBasisPoints: number) =>
      `${category}:${rateBasisPoints}`
    const validateVat = (
      category: VatCategory,
      rateBasisPoints: number,
      path: Array<string | number>,
    ) => {
      if (category === 'S' && rateBasisPoints < 2) {
        add(path, 'Der Regelsteuersatz muss über einem Basispunkt liegen')
      }
      if (category !== 'S' && rateBasisPoints !== 0) {
        add(path, 'Der Steuersatz muss null Basispunkte betragen')
      }
    }

    invoice.lines.forEach((line, index) => {
      validateVat(line.vatCategory, line.vatRateBasisPoints, [
        'lines',
        index,
        'vatRateBasisPoints',
      ])
      if (
        calculateLineAmount(
          line.quantity,
          line.unitPriceMinor,
          line.priceBasisQuantity ?? 1,
        ) !== line.netAmountMinor
      ) {
        add(
          ['lines', index, 'netAmountMinor'],
          'muss Menge × Preis / Preiseinheit entsprechen (sicherer Wertebereich)',
        )
      }
    })

    const netTotal = sum(invoice.lines.map((line) => line.netAmountMinor))
    if (netTotal !== invoice.netTotalMinor)
      add(['netTotalMinor'], 'muss der Summe der Nettopositionen entsprechen')

    const taxTotal = sum(invoice.vatBreakdown.map((vat) => vat.taxAmountMinor))
    if (taxTotal !== invoice.taxTotalMinor)
      add(['taxTotalMinor'], 'muss der Summe der Umsatzsteuer entsprechen')

    if (
      invoice.netTotalMinor + invoice.taxTotalMinor !==
      invoice.grossTotalMinor
    ) {
      add(['grossTotalMinor'], 'muss Nettosumme + Umsatzsteuer entsprechen')
    }

    const lineVatKeys = new Set(
      invoice.lines.map((line) =>
        vatKey(line.vatCategory, line.vatRateBasisPoints),
      ),
    )
    const zeroVatCategories = new Set([
      ...invoice.lines.filter((line) => line.vatRateBasisPoints === 0).map((line) => line.vatCategory),
      ...invoice.vatBreakdown.filter((vat) => vat.rateBasisPoints === 0).map((vat) => vat.vatCategory),
    ])
    if (zeroVatCategories.size > 1)
      add(['vatBreakdown'], 'Unterschiedliche Umsatzsteuerkategorien bei 0 % werden nicht unterstützt')
    const breakdownVatKeys = new Set<string>()
    invoice.vatBreakdown.forEach((vat, index) => {
      if ((vat.vatCategory === 'E' || vat.vatCategory === 'AE') && !vat.exemptionReason)
        add(['vatBreakdown', index, 'exemptionReason'], 'Grund für die Steuerbefreiung bzw. Steuerschuldnerschaft angeben')
      if (vat.vatCategory === 'AE' && !invoice.buyer.vatId)
        add(['buyer', 'vatId'], 'Für Steuerschuldnerschaft des Leistungsempfängers die Umsatzsteuer-ID des Empfängers angeben')
      validateVat(vat.vatCategory, vat.rateBasisPoints, [
        'vatBreakdown',
        index,
        'rateBasisPoints',
      ])
      const key = vatKey(vat.vatCategory, vat.rateBasisPoints)
      if (!lineVatKeys.has(key))
        add(['vatBreakdown', index], 'Umsatzsteuergruppe hat keine zugehörige Position')
      if (breakdownVatKeys.has(key))
        add(['vatBreakdown', index], 'Umsatzsteuergruppe ist doppelt vorhanden')
      breakdownVatKeys.add(key)
      const lineNet = sum(
        invoice.lines
          .filter(
            (line) =>
              line.vatCategory === vat.vatCategory &&
              line.vatRateBasisPoints === vat.rateBasisPoints,
          )
          .map((line) => line.netAmountMinor),
      )
      if (vat.taxableAmountMinor !== lineNet) {
        add(
          ['vatBreakdown', index],
          'Nettobetrag muss den Positionen entsprechen',
        )
      }
      if (
        Number.isSafeInteger(vat.taxableAmountMinor) &&
        Number.isSafeInteger(vat.rateBasisPoints) &&
        Number.isSafeInteger(vat.taxAmountMinor) &&
        BigInt(vat.taxAmountMinor) !==
          (BigInt(vat.taxableAmountMinor) * BigInt(vat.rateBasisPoints) +
            5000n) /
            10000n
      ) {
        add(['vatBreakdown', index], 'Umsatzsteuerbetrag ist nicht stimmig')
      }
    })
    for (const key of lineVatKeys) {
      if (!breakdownVatKeys.has(key))
        add(['vatBreakdown'], `Umsatzsteuergruppe ${key} fehlt`)
    }
  })

export type Invoice = z.infer<typeof invoiceSchema>

declare const verifiedInvoiceBrand: unique symbol
export type VerifiedInvoice = Invoice & {
  readonly [verifiedInvoiceBrand]: true
}

const resolvedField = <T>(field: DraftField<T>): T | undefined => {
  if (
    field.status === 'missing' ||
    field.status === 'uncertain' ||
    field.status === 'extracted' ||
    field.status === 'profile-suggested'
  ) {
    return undefined
  }
  return field.value
}

// The checklist can prompt about unconfirmed visible values; export must only
// consider resolved values. Keep both views over the same review predicates.
function zeroVatReviewFacts(draft: InvoiceDraft, view: 'visible' | 'resolved') {
  const read = <T>(field: DraftField<T>): T | undefined =>
    view === 'visible' ? field.value : resolvedField(field)
  const hasZeroVat =
    effectiveInvoiceLines(draft).some((line) => read(line.vatRateBasisPoints) === 0) ||
    draft.vatBreakdown.some((vat) => read(vat.rateBasisPoints) === 0)
  const category = draft.zeroVatCategory ? read(draft.zeroVatCategory) : undefined
  const resolvedCategory = draft.zeroVatCategory
    ? resolvedField(draft.zeroVatCategory)
    : undefined
  const reason = draft.zeroVatExemptionReason
    ? resolvedField(draft.zeroVatExemptionReason)
    : undefined
  const requiresReason = hasZeroVat && (category === 'E' || category === 'AE')
  return {
    hasZeroVat,
    category,
    reason,
    categoryMissing: hasZeroVat && resolvedCategory === undefined,
    reasonMissing: requiresReason && !reason?.trim(),
    reasonCategoryMismatch:
      requiresReason &&
      (!draft.zeroVatReasonCategory ||
        resolvedField(draft.zeroVatReasonCategory) !== category),
    buyerVatIdMissing:
      hasZeroVat && category === 'AE' &&
      !resolvedField(draft.buyer.vatId ?? { status: 'missing' })?.trim(),
    reviewMissing:
      hasZeroVat &&
      (!draft.zeroVatReviewBinding ||
        draft.zeroVatReviewBinding !== zeroVatReviewBinding(draft)),
  }
}

// Keep issue presentation structured while each caller retains its own ordering.
function paymentReviewIssue(draft: InvoiceDraft): DraftValidationIssue | undefined {
  const message = draftPaymentReviewIssue(draft)
  return message ? { path: 'payment.printedPayable', message, severity: 'error' } : undefined
}

function paymentDeadlineIssue(
  draft: InvoiceDraft,
  view: 'visible' | 'resolved',
): DraftValidationIssue | undefined {
  const read = <T>(field: DraftField<T>): T | undefined =>
    view === 'visible' ? field.value : resolvedField(field)
  return paymentDeadlineRequired(read(draft.grossTotalMinor), read(draft.dueDate), read(draft.payment.terms))
    ? { path: 'payment.terms', message: 'BR-CO-25: Bei positivem Zahlbetrag Fälligkeit oder Zahlungsbedingungen angeben.', severity: 'error' }
    : undefined
}

function draftPaymentAnchorIssue(
  draft: InvoiceDraft,
  kind: 'discount' | 'net',
): DraftValidationIssue | undefined {
  const message = paymentAnchorIssue(draft.payment.conditions?.[kind]?.value, reviewedInvoiceDate(draft.issueDate))
  return message ? { path: `payment.conditions.${kind}`, message, severity: 'error' } : undefined
}

/** Builds a domain invoice only after every exported field is reviewer-resolved. */
export function verifyInvoiceDraft(draft: InvoiceDraft): VerifiedInvoice {
  if (
    draft.duplicatePageProposals?.some(
      (proposal) => proposal.decision === 'pending',
    )
  )
    throw new Error(
      'Mögliche Seitenkopien müssen vor dem Export geprüft werden.',
    )
  const invoiceLines = effectiveInvoiceLines(draft)
  if (invoiceLines.some((line) => line.reconciliationRequired))
    throw new Error(
      'Nicht zugeordnete Positionen müssen vor dem Export geprüft werden.',
    )
  if (draft.vatBreakdown.some((vat) => vat.reconciliationRequired))
    throw new Error(
      'Nicht zugeordnete Umsatzsteuergruppen müssen vor dem Export geprüft werden.',
    )
  if (draft.vatBreakdown.some((vat) => retainedVatCopyConflict(draft, vat)))
    throw new Error(
      'Umsatzsteuer bei beibehaltenen Seitenkopien muss erneut zugeordnet werden.',
    )
  if (
    [
      draft.netTotalMinor,
      draft.taxTotalMinor,
      draft.grossTotalMinor,
      ...draft.vatBreakdown.flatMap((vat) => [
        vat.rateBasisPoints,
        vat.taxableAmountMinor,
        vat.taxAmountMinor,
      ]),
    ].some((field) => field.latestEvidenceMissing)
  )
    throw new Error(
      'Fehlende PDF-Angaben zu Summen und Umsatzsteuer müssen erneut geprüft werden.',
    )
  const hasConflict = (value: unknown): boolean => {
    if (!value || typeof value !== 'object') return false
    if ('status' in value)
      return ('competingEvidence' in value && Boolean(value.competingEvidence)) || ('reviewRequired' in value && Boolean(value.reviewRequired))
    return Object.values(value).some(hasConflict)
  }
  if (hasConflict({ ...draft, lines: invoiceLines }))
    throw new Error('Angaben müssen erneut geprüft werden.')
  const bic = draft.payment.bic
  const iban = draft.payment.iban.value?.replace(/\s/g, '').toUpperCase()
  if (
    Object.values(draft.seller).some(
      (field) =>
        field.origin === 'settings-profile' &&
        field.profileSellerReleased &&
        Boolean(field.value),
    ) &&
    !profileSellerReleaseIsCurrent(draft) &&
    !profileAssociationIsCurrent(draft)
  )
    throw new Error(
      'Die manuelle Zuordnung des Rechnungsstellers muss erneut geprüft werden.',
    )
  if (
    [draft.payment.iban, draft.payment.bic].some(
      (field) =>
        field?.origin === 'settings-profile' &&
        field.profileAccountReleased &&
        Boolean(field.value),
    ) &&
    !profileAccountReleaseIsCurrent(draft) &&
    !profileAssociationIsCurrent(draft)
  )
    throw new Error('Die manuelle Kontozuordnung muss erneut geprüft werden.')
  if (
    bic?.origin === 'settings-profile' &&
    bic.value &&
    bic.profileAccountIban &&
    iban !== bic.profileAccountIban &&
    iban !== bic.profileAccountReleaseIban
  ) {
    throw new Error('BIC und IBAN müssen zusammen geprüft werden.')
  }
  if (
    ([draft.payment.iban, draft.payment.bic].some(
      (field) =>
        field?.origin === 'settings-profile' &&
        !field.profileAccountReleased &&
        Boolean(field.value),
    ) ||
      (Object.values(draft.seller).some(
        (field) =>
          field.origin === 'settings-profile' &&
          !field.profileSellerReleased &&
          Boolean(field.value),
      ) &&
        Boolean(draft.payment.iban.value))) &&
    !profileAssociationIsCurrent(draft)
  ) {
    throw new Error('Die Zuordnung des Kontos muss erneut geprüft werden.')
  }
  // Optional fields may be absent, but present extraction results cannot be
  // silently omitted from the invoice before the reviewer resolves them.
  for (const field of [
    draft.payment.bic,
    draft.payment.reference,
    draft.payment.terms,
    draft.payment.conditions?.discount,
    draft.payment.conditions?.net,
    ...paymentAmountKeys.map((key) => draft.payment.conditions?.[key]),
    draft.dueDate,
  ]) {
    if (
      field?.value !== undefined &&
      (field.status === 'extracted' ||
        field.status === 'uncertain' ||
        field.status === 'profile-suggested' ||
        field.status === 'missing')
    ) {
      throw new Error(
        'Eine optionale Angabe muss vor dem Export geprüft werden.',
      )
    }
  }
  const conditions = draft.payment.conditions
  for (const kind of ['discount', 'net'] as const) {
    const issue = draftPaymentAnchorIssue(draft, kind)
    if (issue) throw new Error(issue.message)
  }
  const deadlineIssue = paymentDeadlineIssue(draft, 'resolved')
  if (deadlineIssue) throw new Error(deadlineIssue.message)
  const parsedConditions = parsePaymentConditions(draft.payment.terms.value ?? '')
  if (conditions && (
    Boolean(conditions.discount) !== Boolean(parsedConditions?.discount) ||
    Boolean(conditions.net) !== Boolean(parsedConditions?.net) ||
    (conditions.discount && !matchesParsedClause(parsedConditions?.discount, conditions.discount.value)) ||
    (conditions.net && !matchesParsedClause(parsedConditions?.net, conditions.net.value)) ||
    paymentAmountKeys.some((key) => conditions[key] && conditions[key].value !== parsedConditions?.[key])
  ))
    throw new Error('Zahlungsbedingungen und erkannte Fristen müssen übereinstimmen.')
  const netDue = netDueDateSuggestion(draft)
  if (netDue && draft.dueDate.value && draft.dueDate.value !== netDue.date)
    throw new Error('Fälligkeit und bestätigte Nettofrist widersprechen sich.')
  if (draft.payment.derivedDueDate && (
    netDue?.key !== draft.payment.derivedDueDate.key ||
    draft.dueDate.value !== draft.payment.derivedDueDate.date
  )) throw new Error('Der Vorschlag zur Nettofälligkeit muss erneut geprüft werden.')
  if (invoiceLines.some((line) => resolvedField(line.unitCode) === undefined)) {
    throw new Error('Die Einheit jeder Position muss geprüft werden.')
  }
  if (
    invoiceLines.some(
      (line) =>
        line.priceBasisQuantity &&
        resolvedField(line.priceBasisQuantity) === undefined,
    )
  ) {
    throw new Error('Die Preiseinheit jeder Position muss geprüft werden.')
  }
  if (
    invoiceLines.some((line) =>
      [line.quantity, line.unitCode, line.priceBasisQuantity].some(
        (field) => field?.latestEvidenceMissing,
      ),
    )
  )
    throw new Error(
      'Fehlende PDF-Angaben zu Menge, Einheit oder Preiseinheit müssen erneut geprüft werden.',
    )
  const zeroReview = zeroVatReviewFacts(draft, 'resolved')
  const hasZeroVat = zeroReview.hasZeroVat
  const zeroCategory = zeroReview.category
  const exemptionReason = zeroReview.reason
  if (zeroReview.categoryMissing)
    throw new Error('Die Umsatzsteuerkategorie für 0 % ausdrücklich auswählen und prüfen.')
  if (zeroReview.reasonMissing)
    throw new Error('Bitte den Grund für die Steuerbefreiung bzw. Steuerschuldnerschaft angeben.')
  if (zeroReview.reasonCategoryMismatch)
    throw new Error('Bitte den Grund für die gewählte Umsatzsteuerkategorie erneut prüfen.')
  if (zeroReview.buyerVatIdMissing)
    throw new Error('Bitte die Umsatzsteuer-ID des Empfängers für Reverse Charge angeben und prüfen.')
  if (zeroReview.reviewMissing)
    throw new Error('Kategorie und zugehörige 0-%-Positionen mit der PDF vergleichen und bestätigen.')
  const paymentIssue = paymentReviewIssue(draft)
  if (paymentIssue) throw new Error(paymentIssue.message)
  const value = {
    number: resolvedField(draft.number),
    issueDate: resolvedField(draft.issueDate),
    deliveryDate: resolvedField(draft.deliveryDate),
    currency: resolvedField(draft.currency),
    seller: {
      name: resolvedField(draft.seller.name),
      street: resolvedField(draft.seller.street),
      postalCode: resolvedField(draft.seller.postalCode),
      city: resolvedField(draft.seller.city),
      countryCode: resolvedField(draft.seller.countryCode),
      vatId: resolvedField(draft.seller.vatId ?? { status: 'missing' }),
    },
    buyer: {
      name: resolvedField(draft.buyer.name),
      street: resolvedField(draft.buyer.street),
      postalCode: resolvedField(draft.buyer.postalCode),
      city: resolvedField(draft.buyer.city),
      countryCode: resolvedField(draft.buyer.countryCode),
      ...(hasZeroVat && zeroCategory === 'AE' ? { vatId: resolvedField(draft.buyer.vatId ?? { status: 'missing' }) } : {}),
    },
    lines: invoiceLines.map((line) => ({
      description: resolvedField(line.description),
      quantity: resolvedField(line.quantity),
      unitCode: resolvedField(line.unitCode),
      unitPriceMinor: resolvedField(line.unitPriceMinor),
      ...(line.priceBasisQuantity
        ? { priceBasisQuantity: resolvedField(line.priceBasisQuantity) }
        : {}),
      netAmountMinor: resolvedField(line.netAmountMinor),
      vatCategory:
        resolvedField(line.vatRateBasisPoints) === 0
          ? zeroCategory
          : ('S' as const),
      vatRateBasisPoints: resolvedField(line.vatRateBasisPoints),
    })),
    vatBreakdown: draft.vatBreakdown.map((vat) => ({
      vatCategory:
        resolvedField(vat.rateBasisPoints) === 0
          ? zeroCategory
          : ('S' as const),
      rateBasisPoints: resolvedField(vat.rateBasisPoints),
      taxableAmountMinor: resolvedField(vat.taxableAmountMinor),
      taxAmountMinor: resolvedField(vat.taxAmountMinor),
      ...(resolvedField(vat.rateBasisPoints) === 0 && (zeroCategory === 'E' || zeroCategory === 'AE')
        ? { exemptionReason }
        : {}),
    })),
    netTotalMinor: resolvedField(draft.netTotalMinor),
    taxTotalMinor: resolvedField(draft.taxTotalMinor),
    grossTotalMinor: resolvedField(draft.grossTotalMinor),
    payment: {
      iban: resolvedField(draft.payment.iban),
      ...(draft.payment.bic && resolvedField(draft.payment.bic)
        ? { bic: resolvedField(draft.payment.bic) }
        : {}),
      ...(resolvedField(draft.payment.reference)
        ? { reference: resolvedField(draft.payment.reference) }
        : {}),
      ...(resolvedField(draft.payment.terms)
        ? { terms: resolvedField(draft.payment.terms) }
        : {}),
      ...(conditions ? { conditions: {
        ...(conditions.discount ? { discount: resolvedField(conditions.discount) } : {}),
        ...(conditions.net ? { net: resolvedField(conditions.net) } : {}),
        ...Object.fromEntries(paymentAmountKeys.flatMap((key) => conditions[key] && resolvedField(conditions[key]) !== undefined ? [[key, resolvedField(conditions[key])]] : [])),
      } } : {}),
      ...(resolvedField(draft.dueDate)
        ? { dueDate: resolvedField(draft.dueDate) }
        : {}),
    },
  }
  if (!isSourcePdfIdentity(draft.sourcePdfIdentity) || draft.sourcePdfIdentity !== draft.documentIdentity)
    throw new Error('Die Identität der Quelldatei fehlt. PDF erneut öffnen und prüfen.')
  const invoice = invoiceSchema.parse(value)
  const evidence = paymentEvidence(draft)
  const binding = invoiceReviewBinding(invoice, evidence, draft.sourcePdfIdentity)
  return parseVerifiedInvoice({ ...invoice, review: {
    sourcePdfIdentity: draft.sourcePdfIdentity,
    payment: { payableMinor: draft.payment.printedPayable?.value, confirmed: true, binding, evidence },
    ...(hasZeroVat ? { zeroVat: { confirmed: true, binding } } : {}),
  } })
}

export function parseVerifiedInvoice(value: unknown): VerifiedInvoice {
  const invoice = invoiceSchema.parse(value)
  const binding = invoiceReviewBinding(invoice)
  if (!invoice.review?.payment || invoice.review.payment.binding !== binding)
    throw new Error('Zahlbetrag und Zahlungsdaten müssen für diese Rechnung ausdrücklich geprüft werden.')
  if (invoice.review.payment.payableMinor !== invoice.grossTotalMinor)
    throw new Error('Unbedingter Zahlbetrag und Bruttosumme stimmen nicht überein; Anzahlungen und Rundungen werden nicht unterstützt.')
  if (invoice.review.payment.evidence.observations?.some((item) => item.ambiguous))
    throw new Error('Mehrdeutige Zuordnung eines Zahlbetrags in der PDF; Export nicht unterstützt.')
  const observed = [
    ...(invoice.payment.conditions?.netPayableAmountMinor === undefined ? [] : [invoice.payment.conditions.netPayableAmountMinor]),
    ...unconditionalPaymentAmounts(invoice.payment.terms ?? ''),
    ...invoice.review.payment.evidence.amounts,
    ...(invoice.review.payment.evidence.observations?.map((item) => item.amountMinor) ?? []),
    ...invoice.review.payment.evidence.texts.flatMap(unconditionalPaymentAmounts),
  ]
  if (observed.some((amount) => amount !== invoice.review?.payment.payableMinor))
    throw new Error('Zahlungsdaten enthalten einen widersprechenden unbedingten Zahlbetrag. Rechnung und Zahlungsdaten prüfen; Export nicht unterstützt.')
  if (invoice.lines.some((line) => line.vatRateBasisPoints === 0) || invoice.vatBreakdown.some((vat) => vat.rateBasisPoints === 0)) {
    if (!invoice.review.zeroVat || invoice.review.zeroVat.binding !== binding)
      throw new Error('0-%-Umsatzsteuerkategorie und Grund müssen ausdrücklich für diese Rechnung geprüft werden.')
  }
  return invoice as VerifiedInvoice
}

export type ExtractionStatus =
  | 'extracted'
  | 'uncertain'
  | 'profile-suggested'
  | 'user-confirmed'
  | 'user-edited'
  | 'missing'

export type FieldSource = {
  page: number
  sourceText: string
  sourceItemIds: Array<string>
  boundingBox?: { x: number; y: number; width: number; height: number }
  label?: string
  provenance?: {
    source: 'pdf-text' | 'generated'
    pluginId?: string
    description?: string
  }
  fragments?: Array<Omit<FieldSource, 'fragments'>>
  /** Character ranges in sourceText, mapping back to individual PDF items. */
  textSegments?: Array<{ start: number; end: number; itemId: string; boundingBox?: { x: number; y: number; width: number; height: number } }>
}

export type PayableSourceObservation = {
  amountMinor: number
  source: Pick<FieldSource, 'page' | 'sourceText' | 'sourceItemIds' | 'boundingBox'>
  /** Competing layout associations must not be used as proof of a payable. */
  ambiguous?: true
}

export type DraftField<T> = {
  value?: T
  extractedValue?: T
  originalExtractedValue?: T
  extractionMethod?: 'deterministic' | 'semantic' | 'user'
  originalExtractionMethod?: 'deterministic' | 'semantic'
  confidence?: 'low' | 'medium' | 'high'
  status: ExtractionStatus
  source?: FieldSource
  origin?: 'settings-profile' | 'settings-default'
  profileValue?: T
  profileAccountReleased?: boolean
  profileAccountIban?: string
  profileAccountReleaseIban?: string
  profileSellerReleased?: boolean
  pdfEvidence?: { value: T; source?: FieldSource }
  competingEvidence?: { value: T; source?: FieldSource }
  competingEvidenceHistory?: Array<{ value: T; source?: FieldSource }>
  /** Reviewer acknowledgement is required after a related identity changes. */
  reviewRequired?: true
  latestEvidenceMissing?: boolean
  alternatives?: Array<{
    value: T
    source?: FieldSource
    label?: string
  }>
}

export type DraftParty = {
  name: DraftField<string>
  street: DraftField<string>
  postalCode: DraftField<string>
  city: DraftField<string>
  countryCode: DraftField<string>
  vatId?: DraftField<string>
}

export type InvoiceDraft = {
  documentIdentity?: string
  /** Only present when documentIdentity hashes the exact source PDF bytes. */
  sourcePdfIdentity?: string
  profileAssociation?: { profileRevision: string; binding: string }
  profileSellerRelease?: { profileRevision: string; binding: string }
  profileAccountRelease?: { profileRevision: string; binding: string }
  profileSuggestionRevision?: string
  removedLineKeys?: Array<string>
  removedLineSources?: Array<string>
  removedLineContexts?: Array<{ sourceKey: string; contextKey: string }>
  removedVatRates?: Array<number>
  duplicatePageProposals?: Array<{
    originalPage: number
    copyPage: number
    fingerprint: string
    /** Change through setDuplicatePageDecision to invalidate prior VAT review. */
    readonly decision: 'pending' | 'collapsed' | 'kept'
  }>
  number: DraftField<string>
  issueDate: DraftField<string>
  deliveryDate: DraftField<string>
  dueDate: DraftField<string>
  currency: DraftField<string>
  seller: DraftParty
  buyer: DraftParty
  /** One category for all 0% lines and their single VAT group. */
  zeroVatCategory?: DraftField<ZeroVatCategory>
  zeroVatExemptionReason?: DraftField<string>
  zeroVatReasonCategory?: DraftField<ZeroVatCategory>
  zeroVatReviewBinding?: string
  lines: Array<{
    manualId?: string
    occurrence?: {
      page: number
      sourceItemIds: Array<string>
      position?: string
      tableContext?: string
      articleId?: string
      articleIdSource?: FieldSource
      alternateLocations?: Array<FieldSource>
    }
    reconciliationRequired?: boolean
    description: DraftField<string>
    quantity: DraftField<number>
    unitCode: DraftField<string>
    unitPriceMinor: DraftField<number>
    priceBasisQuantity?: DraftField<number>
    netAmountMinor: DraftField<number>
    vatRateBasisPoints: DraftField<number>
  }>
  vatBreakdown: Array<{
    reconciliationRequired?: boolean
    /** Reviewer acknowledgement of a specific retained-copy VAT observation. */
    retainedCopyReview?: string
    rateBasisPoints: DraftField<number>
    taxableAmountMinor: DraftField<number>
    taxAmountMinor: DraftField<number>
  }>
  netTotalMinor: DraftField<number>
  taxTotalMinor: DraftField<number>
  grossTotalMinor: DraftField<number>
  payment: {
    iban: DraftField<string>
    bic?: DraftField<string>
    reference: DraftField<string>
    terms: DraftField<string>
    conditions?: DraftPaymentConditions
    derivedDueDate?: { date: string; key: string }
    printedPayable?: DraftField<number>
    reviewBinding?: string
    payableObservations?: Array<PayableSourceObservation>
    latestPayableObservations?: Array<PayableSourceObservation>
  }
}

/** Copies remain in the draft; only an explicit reviewer decision excludes them. */
export function effectiveInvoiceLines(
  draft: InvoiceDraft,
): InvoiceDraft['lines'] {
  const collapsed = new Set(
    draft.duplicatePageProposals
      ?.filter((item) => item.decision !== 'kept')
      .map((item) => item.copyPage),
  )
  return draft.lines.filter(
    (line) => !line.occurrence || !collapsed.has(line.occurrence.page),
  )
}

const missing = <T>(): DraftField<T> => ({ status: 'missing' })
const party = (): DraftParty => ({
  name: missing(),
  street: missing(),
  postalCode: missing(),
  city: missing(),
  countryCode: missing(),
  vatId: missing(),
})

export function createInvoiceDraft(): InvoiceDraft {
  return {
    number: missing(),
    issueDate: missing(),
    deliveryDate: missing(),
    dueDate: missing(),
    currency: { value: 'EUR', status: 'missing' },
    seller: party(),
    buyer: party(),
    zeroVatCategory: missing(),
    zeroVatExemptionReason: missing(),
    zeroVatReasonCategory: missing(),
    lines: [],
    vatBreakdown: [],
    netTotalMinor: missing(),
    taxTotalMinor: missing(),
    grossTotalMinor: missing(),
    payment: {
      iban: missing(),
      bic: missing(),
      reference: missing(),
      terms: missing(),
    },
  }
}

/** Keeps extracted evidence while making the edited value authoritative. */
export function editDraftField<T>(
  field: DraftField<T>,
  value: T,
): DraftField<T> {
  return {
    ...field,
    value,
    ...(field.extractedValue === undefined && field.source
      ? { extractedValue: field.value }
      : {}),
    ...(field.extractedValue !== undefined
      ? {
          originalExtractedValue:
            field.originalExtractedValue ?? field.extractedValue,
        }
      : {}),
    ...(field.extractionMethod && field.extractionMethod !== 'user'
      ? { originalExtractionMethod: field.extractionMethod }
      : {}),
    extractionMethod: 'user',
    status: 'user-edited',
  }
}

/** Records an explicit reviewer acceptance without discarding extraction evidence. */
export function confirmDraftField<T>(field: DraftField<T>): DraftField<T> {
  const {
    competingEvidence,
    competingEvidenceHistory: _history,
    latestEvidenceMissing: _missing,
    reviewRequired: _reviewRequired,
    ...rest
  } = field
  return {
    ...rest,
    ...(competingEvidence ? { pdfEvidence: competingEvidence } : {}),
    ...(field.extractedValue === undefined && field.source
      ? { extractedValue: field.value }
      : {}),
    status: 'user-confirmed',
  }
}

export type DraftValidationIssue = {
  path: string
  message: string
  severity: 'error' | 'warning'
}

export function validateInvoiceDraft(
  draft: InvoiceDraft,
): Array<DraftValidationIssue> {
  const issues: Array<DraftValidationIssue> = []
  draft.duplicatePageProposals?.forEach((proposal, index) => {
    if (proposal.decision === 'pending')
      issues.push({ path: `duplicatePageProposals.${index}`, message: `Seiten ${proposal.originalPage} und ${proposal.copyPage} vergleichen und Übernahme auswählen`, severity: 'error' })
  })
  if (!isSourcePdfIdentity(draft.sourcePdfIdentity) || draft.sourcePdfIdentity !== draft.documentIdentity)
    issues.push({ path: 'global', message: 'Identität der Quelldatei fehlt. PDF erneut öffnen und prüfen.', severity: 'error' })
  const zeroReview = zeroVatReviewFacts(draft, 'visible')
  if (zeroReview.categoryMissing || zeroReview.reviewMissing)
    issues.push({ path: 'zeroVatCategory', message: '0-%-Kategorie auswählen und zusammen mit den Positionen bestätigen', severity: 'error' })
  if (zeroReview.reasonMissing)
    issues.push({ path: 'zeroVatExemptionReason', message: 'Grund für die Steuerbefreiung bzw. Steuerschuldnerschaft angeben und prüfen', severity: 'error' })
  if (zeroReview.reasonCategoryMismatch)
    issues.push({ path: 'zeroVatExemptionReason', message: 'Grund für die gewählte Umsatzsteuerkategorie erneut prüfen', severity: 'error' })
  if (zeroReview.buyerVatIdMissing)
    issues.push({ path: 'buyer.vatId', message: 'Umsatzsteuer-ID des Empfängers für Reverse Charge angeben und prüfen', severity: 'error' })
  const paymentIssue = paymentReviewIssue(draft)
  if (paymentIssue) issues.push(paymentIssue)
  const deadlineIssue = paymentDeadlineIssue(draft, 'visible')
  if (deadlineIssue) issues.push(deadlineIssue)
  const parsedPayment = parsePaymentConditions(draft.payment.terms.value ?? '')
  for (const kind of ['discount', 'net'] as const) {
    const value = draft.payment.conditions?.[kind]?.value
    const issue = draftPaymentAnchorIssue(draft, kind)
    if (issue) issues.push(issue)
    if (value && !matchesParsedClause(parsedPayment?.[kind], value))
      issues.push({ path: `payment.conditions.${kind}`, message: 'Frist oder Beginn widerspricht dem Zahlungstext', severity: 'error' })
  }
  for (const key of paymentAmountKeys) {
    const field = draft.payment.conditions?.[key]
    if (field && field.value !== parsedPayment?.[key])
      issues.push({ path: `payment.conditions.${key}`, message: 'Betrag widerspricht dem Zahlungstext', severity: 'error' })
  }
  const netDue = netDueDateSuggestion(draft)
  if (netDue && draft.dueDate.value && draft.dueDate.value !== netDue.date)
    issues.push({ path: 'dueDate', message: 'Fälligkeit widerspricht der bestätigten Nettofrist', severity: 'error' })
  const required: Array<[string, DraftField<unknown>]> = [
    ['number', draft.number],
    ['issueDate', draft.issueDate],
    ['deliveryDate', draft.deliveryDate],
    ['currency', draft.currency],
    ['seller.name', draft.seller.name],
    ['seller.street', draft.seller.street],
    ['seller.postalCode', draft.seller.postalCode],
    ['seller.city', draft.seller.city],
    ['seller.countryCode', draft.seller.countryCode],
    ['seller.vatId', draft.seller.vatId ?? { status: 'missing' }],
    ['buyer.name', draft.buyer.name],
    ['buyer.street', draft.buyer.street],
    ['buyer.postalCode', draft.buyer.postalCode],
    ['buyer.city', draft.buyer.city],
    ['buyer.countryCode', draft.buyer.countryCode],
    ['payment.iban', draft.payment.iban],
    ['netTotalMinor', draft.netTotalMinor],
    ['taxTotalMinor', draft.taxTotalMinor],
    ['grossTotalMinor', draft.grossTotalMinor],
  ]
  for (const [path, field] of required) {
    if (field.value === undefined || (typeof field.value === 'string' && !field.value.trim()))
      issues.push({
        path,
        message: 'Pflichtangabe fehlt',
        severity: 'error',
      })
    else if (field.status === 'missing')
      issues.push({ path, message: 'Pflichtangabe eingeben oder bestätigen', severity: 'error' })
  }
  const uncertain = (path: string, field: DraftField<unknown>) => {
    if (field.status === 'uncertain' || field.status === 'extracted')
      issues.push({
        path,
        message:
          field.status === 'extracted'
            ? 'Erkannter Wert muss bestätigt oder bearbeitet werden'
            : 'Erkannter Wert muss geprüft werden',
        severity: 'warning',
      })
  }
  required.forEach(([path, field]) => uncertain(path, field))
  for (const [path, field, schema] of [
    ['issueDate', draft.issueDate, date], ['deliveryDate', draft.deliveryDate, date],
    ['dueDate', draft.dueDate, date], ['currency', draft.currency, currency],
    ['seller.countryCode', draft.seller.countryCode, country], ['buyer.countryCode', draft.buyer.countryCode, country],
    ['payment.iban', draft.payment.iban, z.string().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/)],
  ] as const) {
    if (field.value && !schema.safeParse(field.value).success)
      issues.push({
        path,
        message:
          path === 'seller.countryCode' || path === 'buyer.countryCode'
            ? 'Bitte den zweistelligen ISO-Ländercode eingeben (z. B. DE statt Deutschland).'
            : 'Ungültiges Format; bitte korrigieren',
        severity: 'error',
      })
  }
  if (!effectiveInvoiceLines(draft).length)
    issues.push({ path: 'lines', message: 'Mindestens eine Position hinzufügen', severity: 'error' })
  if (!draft.vatBreakdown.length)
    issues.push({ path: 'vatBreakdown', message: 'Umsatzsteuergruppe hinzufügen', severity: 'error' })
  const visibleLines = new Set(effectiveInvoiceLines(draft))
  draft.lines.forEach((line, index) => {
    if (!visibleLines.has(line)) return
    if (line.reconciliationRequired)
      issues.push({
        path: `lines.${index}.description`,
        message: 'Position muss manuell zugeordnet werden',
        severity: 'error',
      })
    for (const [name, field] of [
      ['description', line.description],
      ['quantity', line.quantity],
      ['unitCode', line.unitCode],
      ['unitPriceMinor', line.unitPriceMinor],
      ['netAmountMinor', line.netAmountMinor],
      ['vatRateBasisPoints', line.vatRateBasisPoints],
      ...(line.priceBasisQuantity
        ? [['priceBasisQuantity', line.priceBasisQuantity] as const]
        : []),
    ] as Array<readonly [string, DraftField<unknown>]>) {
      if (field.value === undefined || field.value === '')
        issues.push({
          path: `lines.${index}.${name}`,
          message: 'Pflichtangabe fehlt',
          severity: 'error',
        })
    }
    const quantity = line.quantity.value
    const price = line.unitPriceMinor.value
    const total = line.netAmountMinor.value
    const basis = line.priceBasisQuantity?.value
    if (
      line.priceBasisQuantity &&
      basis !== undefined &&
      (!Number.isFinite(basis) || basis <= 0)
    )
      issues.push({
        path: `lines.${index}.priceBasisQuantity`,
        message: 'Preiseinheit muss größer als null sein',
        severity: 'error',
      })
    if (
      quantity !== undefined &&
      price !== undefined &&
      total !== undefined &&
      (!line.priceBasisQuantity || (basis !== undefined && basis > 0)) &&
      calculateLineAmount(quantity, price, basis ?? 1) !== total
    )
      issues.push({
        path: `lines.${index}.netAmountMinor`,
        message: 'Positionssumme entspricht nicht Menge × Preis / Preiseinheit',
        severity: 'error',
      })
  })
  const invoiceLines = effectiveInvoiceLines(draft)
  const lineTotal = invoiceLines.reduce(
    (sum, line) => sum + (line.netAmountMinor.value ?? 0),
    0,
  )
  if (
    invoiceLines.length &&
    invoiceLines.every((line) => line.netAmountMinor.value !== undefined) &&
    draft.netTotalMinor.value !== undefined &&
    lineTotal !== draft.netTotalMinor.value
  )
    issues.push({
      path: 'netTotalMinor',
      message: 'Nettosumme entspricht nicht der Summe der Positionen',
      severity: 'error',
    })
  const vatTotal = draft.vatBreakdown.reduce(
    (sum, vat) => sum + (vat.taxAmountMinor.value ?? 0),
    0,
  )
  const completeVatRows =
    draft.vatBreakdown.length > 0 &&
    draft.vatBreakdown.every(
      (vat) =>
        vat.rateBasisPoints.value !== undefined &&
        vat.taxableAmountMinor.value !== undefined &&
        vat.taxAmountMinor.value !== undefined,
    )
  if (
    completeVatRows &&
    draft.taxTotalMinor.value !== undefined &&
    vatTotal !== draft.taxTotalMinor.value
  )
    issues.push({
      path: 'taxTotalMinor',
      message: 'Umsatzsteuer gesamt entspricht nicht der Aufschlüsselung',
      severity: 'error',
    })
  draft.vatBreakdown.forEach((vat, index) => {
    for (const [name, field] of [
      ['rateBasisPoints', vat.rateBasisPoints],
      ['taxableAmountMinor', vat.taxableAmountMinor],
      ['taxAmountMinor', vat.taxAmountMinor],
    ] as const) {
      if (field.value === undefined || field.status === 'missing')
        issues.push({ path: `vatBreakdown.${index}.${name}`, message: 'Pflichtangabe eingeben oder bestätigen', severity: 'error' })
    }
    if (retainedVatCopyConflict(draft, vat))
      issues.push({
        path: `vatBreakdown.${index}.rateBasisPoints`,
        message:
          'Umsatzsteuer bei beibehaltenen Seitenkopien muss erneut zugeordnet werden',
        severity: 'error',
      })
    if (vat.reconciliationRequired)
      issues.push({
        path: `vatBreakdown.${index}.rateBasisPoints`,
        message: 'Umsatzsteuergruppe muss manuell zugeordnet werden',
        severity: 'error',
      })
    const base = vat.taxableAmountMinor.value
    const rate = vat.rateBasisPoints.value
    const tax = vat.taxAmountMinor.value
    if (
      base !== undefined &&
      rate !== undefined &&
      tax !== undefined &&
      Number.isSafeInteger(base) &&
      Number.isSafeInteger(rate) &&
      Number.isSafeInteger(tax) &&
      base >= 0 &&
      rate >= 0 &&
      tax >= 0 &&
      (BigInt(base) * BigInt(rate) + 5000n) / 10000n !== BigInt(tax)
    )
      issues.push({
        path: `vatBreakdown.${index}.taxAmountMinor`,
        message: 'Umsatzsteuerbetrag ist nicht stimmig',
        severity: 'error',
      })
    if (
      rate !== undefined &&
      draft.vatBreakdown.findIndex(
        (other) => other.rateBasisPoints.value === rate,
      ) !== index
    )
      issues.push({
        path: `vatBreakdown.${index}.rateBasisPoints`,
        message: 'Umsatzsteuergruppe ist doppelt vorhanden',
        severity: 'error',
      })
  })
  if (
    completeVatRows &&
    draft.netTotalMinor.value !== undefined &&
    Number.isSafeInteger(draft.netTotalMinor.value) &&
    draft.vatBreakdown.every(
      (vat) =>
        vat.taxableAmountMinor.value !== undefined &&
        Number.isSafeInteger(vat.taxableAmountMinor.value),
    ) &&
    draft.vatBreakdown.reduce(
      (sum, vat) => sum + BigInt(vat.taxableAmountMinor.value ?? 0),
      0n,
    ) !== BigInt(draft.netTotalMinor.value)
  )
    issues.push({
      path: 'netTotalMinor',
      message: 'Nettosumme entspricht nicht der Umsatzsteueraufschlüsselung',
      severity: 'error',
    })
  if (
    draft.netTotalMinor.value !== undefined &&
    draft.taxTotalMinor.value !== undefined &&
    draft.grossTotalMinor.value !== undefined &&
    draft.netTotalMinor.value + draft.taxTotalMinor.value !==
      draft.grossTotalMinor.value
  )
    issues.push({
      path: 'grossTotalMinor',
      message: 'Bruttosumme entspricht nicht Nettosumme + Umsatzsteuer',
      severity: 'error',
    })
  if (!issues.some((issue) => issue.severity === 'error')) {
    try { verifyInvoiceDraft(draft) } catch (error) {
      if (error instanceof z.ZodError) {
        for (const issue of error.issues)
          issues.push({ path: issue.path.join('.'), message: issue.message, severity: 'error' })
      } else {
        issues.push({ path: 'global', message: error instanceof Error ? error.message : 'Rechnung erneut prüfen', severity: 'error' })
      }
    }
  }
  return issues
}

export function parseInvoice(value: unknown): Invoice {
  return invoiceSchema.parse(value)
}

export function formatMoney(minor: Money, currencyCode = 'EUR'): string {
  return new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency: currencyCode,
  }).format(minor / 100)
}
