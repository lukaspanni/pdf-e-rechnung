import { z } from 'zod'
import { paymentAmountObservations } from './payment-amounts'
import { invalidatePaymentAnchorReviews, paymentAnchorIssue, reviewedInvoiceDate, synchronizePaymentInvoiceDate } from './payment-anchor'
import { discountClauseSchema, netClauseSchema, parsePaymentClauses } from './payment-clauses'
import type { DraftField, FieldSource, InvoiceDraft } from './index'

export const paymentAmountKeys = [
  'discountAmountMinor',
  'discountedPayableAmountMinor',
  'netPayableAmountMinor',
] as const
export type PaymentAmountKey = (typeof paymentAmountKeys)[number]
const amount = z.number().int().safe().nonnegative()
export const paymentConditionsSchema = z
  .object({
    discount: discountClauseSchema.optional(),
    net: netClauseSchema.optional(),
    discountAmountMinor: amount.optional(),
    discountedPayableAmountMinor: amount.optional(),
    netPayableAmountMinor: amount.optional(),
  })
  .refine(
    (value) =>
      value.discount !== undefined ||
      value.net !== undefined ||
      paymentAmountKeys.some((key) => value[key] !== undefined),
  )

export type PaymentConditions = z.infer<typeof paymentConditionsSchema>
export type DraftPaymentConditions = {
  discount?: DraftField<NonNullable<PaymentConditions['discount']>>
  net?: DraftField<NonNullable<PaymentConditions['net']>>
} & Partial<Record<PaymentAmountKey, DraftField<number>>>

/** Conservative BR-CO-25 check for invoices; BT-115 is currently the gross total. */
export function paymentDeadlineRequired(
  payableMinor: number | undefined,
  dueDate: string | undefined,
  terms: string | undefined,
): boolean {
  return payableMinor !== undefined && payableMinor > 0 && !dueDate && !terms?.trim()
}

/** Recognize only unambiguous relative clauses. Wording remains authoritative. */
export function parsePaymentConditions(
  text: string,
): PaymentConditions | undefined {
  const clauses = parsePaymentClauses(text)
  const result = {
    ...(clauses.discount ? { discount: clauses.discount.value } : {}),
    ...(clauses.net ? { net: clauses.net.value } : {}),
    ...Object.fromEntries(
      paymentAmountObservations(text).map(({ key, minor }) => [key, minor]),
    ),
  }
  const parsed = paymentConditionsSchema.safeParse(result)
  return parsed.success ? parsed.data : undefined
}

export function draftPaymentConditions(
  terms: DraftField<string>,
): DraftPaymentConditions | undefined {
  const parsed = terms.value ? parsePaymentConditions(terms.value) : undefined
  if (!parsed) return undefined
  const evidenced =
    terms.source && terms.value === terms.extractedValue
      ? terms.source
      : undefined
  const make = <T>(value: T, source?: FieldSource): DraftField<T> => ({
    value,
    ...(source ? { extractedValue: value } : {}),
    extractionMethod:
      terms.extractionMethod === 'semantic'
        ? 'semantic'
        : evidenced
          ? 'deterministic'
          : 'user',
    status: 'uncertain',
    ...(source ? { source } : {}),
  })
  const amounts = paymentAmountObservations(terms.value ?? '')
  const sourceAmounts = evidenced
    ? paymentAmountObservations(evidenced.sourceText)
    : []
  const sourceRange = (
    start: number,
    end: number,
  ): FieldSource | undefined => {
    const source = evidenced
    if (!source) return undefined
    const segments =
      source.textSegments?.filter(
        (part) => part.start < end && part.end > start,
      ) ?? []
    if (!segments.length) return source
    const boxes = segments.flatMap((part) =>
      part.boundingBox ? [part.boundingBox] : [],
    )
    const x = boxes.length ? Math.min(...boxes.map((box) => box.x)) : 0
    const y = boxes.length ? Math.min(...boxes.map((box) => box.y)) : 0
    return {
      page: source.page,
      sourceText: source.sourceText.slice(start, end),
      sourceItemIds: segments.map((part) => part.itemId),
      ...(source.provenance ? { provenance: source.provenance } : {}),
      ...(boxes.length
        ? {
            boundingBox: {
              x,
              y,
              width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
              height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
            },
          }
        : {}),
    }
  }
  const sourceClauses = evidenced ? parsePaymentClauses(evidenced.sourceText) : undefined
  const clauseSource = (kind: 'discount' | 'net'): FieldSource | undefined => {
    const observation = sourceClauses?.[kind]
    return observation && JSON.stringify(observation.value) === JSON.stringify(parsed[kind])
      ? sourceRange(observation.start, observation.end)
      : evidenced
  }
  return {
    ...(parsed.discount
      ? { discount: make(parsed.discount, clauseSource('discount')) }
      : {}),
    ...(parsed.net ? { net: make(parsed.net, clauseSource('net')) } : {}),
    ...Object.fromEntries(
      amounts.map(({ key, minor }) => {
        const observation = sourceAmounts.find(
          (item) => item.key === key && item.minor === minor,
        )
        const source = observation
          ? sourceRange(
              observation.start,
              observation.end,
            )
          : undefined
        return [key, make(minor, source)]
      }),
    ),
  }
}

/** Reinterpret changed wording, but retain reviews when the wording and values are unchanged. */
export function refreshPaymentConditions(
  draft: InvoiceDraft,
  previous?: InvoiceDraft,
): InvoiceDraft {
  let parsed = draftPaymentConditions(draft.payment.terms)
  const prior = previous?.payment.conditions
  const sameText = previous?.payment.terms.value === draft.payment.terms.value
  if (
    !parsed &&
    prior &&
    paymentAmountKeys.some((key) => prior[key]?.status === 'user-edited')
  )
    parsed = {}
  if (parsed && prior) {
    const retain = <T>(
      next: DraftField<T>,
      old: DraftField<T>,
    ): DraftField<T> => {
      const { source: _source, ...rest } = old
      return {
        ...rest,
        ...(next.source ? { source: next.source } : {}),
        ...(!sameText
          ? {
              status: 'uncertain' as const,
              ...(next.extractionMethod
                ? { extractionMethod: next.extractionMethod }
                : {}),
            }
          : {}),
      }
    }
    for (const key of ['discount', 'net'] as const) {
      const current = parsed[key]
      const old = prior[key]
      if (
        current &&
        old &&
        ((sameText &&
          (old.status === 'user-edited' || old.status === 'user-confirmed' || old.extractionMethod === 'user')) ||
          matchesParsedClause(current.value, old.value))
      ) {
        if (key === 'discount' && prior.discount && parsed.discount)
          parsed.discount = retain(parsed.discount, prior.discount)
        if (key === 'net' && prior.net && parsed.net)
          parsed.net = retain(parsed.net, prior.net)
      }
    }
    for (const key of paymentAmountKeys) {
      const old = prior[key]
      const current = parsed[key]
      if (
        old &&
        (old.status === 'user-edited' ||
          (sameText && old.status === 'user-confirmed'))
      ) {
        const { source: oldSource, ...withoutSource } = old
        parsed[key] = {
          ...withoutSource,
          ...(sameText && oldSource ? { source: oldSource } : {}),
          ...(current?.source ? { source: current.source } : {}),
        }
      }
    }
  }
  const { conditions: _conditions, ...payment } = draft.payment
  const refreshed = {
    ...draft,
    payment: { ...payment, ...(parsed ? { conditions: parsed } : {}) },
  }
  return invalidateDerivedDueDate(previous ? synchronizePaymentInvoiceDate(refreshed, previous) : refreshed)
}

export function sameClause(
  a: PaymentConditions['discount'] | PaymentConditions['net'],
  b: PaymentConditions['discount'] | PaymentConditions['net'],
): boolean {
  if (!a || !b || a.kind !== b.kind) return false
  if (a.kind === 'absolute' && b.kind === 'absolute' && a.date !== b.date)
    return false
  if (a.kind === 'relative' && b.kind === 'relative' && a.days !== b.days)
    return false
  if ('percentBasisPoints' in a || 'percentBasisPoints' in b)
    return (
      'percentBasisPoints' in a &&
      'percentBasisPoints' in b &&
      a.percentBasisPoints === b.percentBasisPoints
    )
  return true
}

export function matchesParsedClause(
  parsed: PaymentConditions['discount'] | PaymentConditions['net'],
  reviewed: PaymentConditions['discount'] | PaymentConditions['net'],
): boolean {
  return Boolean(
    parsed &&
    reviewed &&
    sameClause(parsed, reviewed) &&
    (parsed.kind === 'absolute' ||
      (reviewed.kind === 'relative' &&
        (parsed.anchor.kind === 'unknown' ||
          parsed.anchor.kind === reviewed.anchor.kind))),
  )
}

const resolved = (field: DraftField<unknown>) =>
  !field.competingEvidence &&
  (field.status === 'user-confirmed' || field.status === 'user-edited')

/** The supported convention is anchor + N calendar days, calculated in UTC. */
export function netDueDateSuggestion(
  draft: InvoiceDraft,
): { date: string; key: string } | undefined {
  const field = draft.payment.conditions?.net
  const clause = field?.value
  if (
    !field ||
    !clause ||
    !netClauseSchema.safeParse(clause).success ||
    !matchesParsedClause(
      parsePaymentConditions(draft.payment.terms.value ?? '')?.net,
      clause,
    ) ||
    paymentAnchorIssue(clause, reviewedInvoiceDate(draft.issueDate)) ||
    !resolved(field) ||
    !resolved(draft.payment.terms)
  )
    return undefined
  let result: string
  if (clause.kind === 'absolute') result = clause.date
  else {
    if (
      clause.anchor.kind === 'unknown' ||
      !clause.anchor.date ||
      !z.iso.date().safeParse(clause.anchor.date).success
    )
      return undefined
    if (
      clause.anchor.kind === 'invoice-date' &&
      (!resolved(draft.issueDate) ||
        draft.issueDate.value !== clause.anchor.date)
    )
      return undefined
    const date = new Date(`${clause.anchor.date}T00:00:00Z`)
    date.setUTCDate(date.getUTCDate() + clause.days)
    if (!Number.isFinite(date.getTime())) return undefined
    result = date.toISOString().slice(0, 10)
  }
  if (!z.iso.date().safeParse(result).success) return undefined
  return {
    date: result,
    key: JSON.stringify([
      draft.payment.terms.value,
      clause,
      clause.kind === 'relative' && clause.anchor.kind === 'invoice-date'
        ? draft.issueDate.value
        : null,
    ]),
  }
}

export function invalidateDerivedDueDate(draft: InvoiceDraft): InvoiceDraft {
  const checked = invalidatePaymentAnchorReviews(draft)
  const derived = checked.payment.derivedDueDate
  if (!derived || netDueDateSuggestion(checked)?.key === derived.key) return checked
  const { derivedDueDate: _derived, ...payment } = checked.payment
  return {
    ...checked,
    payment,
    dueDate:
      checked.dueDate.extractionMethod !== 'user' &&
      checked.dueDate.value === derived.date
        ? { status: 'missing' }
        : checked.dueDate,
  }
}
