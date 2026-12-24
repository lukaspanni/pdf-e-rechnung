import { z } from 'zod'
import type { DraftField, InvoiceDraft } from './index'
import type { PaymentConditions } from './payment-conditions'

type Clause = NonNullable<
  PaymentConditions['discount'] | PaymentConditions['net']
>
type RelativeAnchor = Extract<
  NonNullable<PaymentConditions['net']>,
  { kind: 'relative' }
>['anchor']

/** A selected invoice-date anchor may use only an explicitly reviewed date. */
export function reviewedInvoiceDate(
  field: DraftField<string>,
): string | undefined {
  return (field.status === 'user-confirmed' ||
    field.status === 'user-edited') &&
    !field.competingEvidence &&
    z.iso.date().safeParse(field.value).success
    ? field.value
    : undefined
}

export function selectedPaymentAnchor(
  kind: RelativeAnchor['kind'],
  issueDate: DraftField<string>,
): RelativeAnchor {
  const date =
    kind === 'invoice-date' ? reviewedInvoiceDate(issueDate) : undefined
  return kind === 'unknown' ? { kind } : { kind, ...(date ? { date } : {}) }
}

/** Unknown is an explicit, valid decision; a known event requires its date. */
export function paymentAnchorIssue(
  clause: Clause | undefined,
  issueDate: string | undefined,
): string | undefined {
  if (!clause || clause.kind === 'absolute' || clause.anchor.kind === 'unknown')
    return undefined
  if (clause.anchor.kind === 'invoice-date' && !issueDate)
    return 'Rechnungsdatum zuerst gültig eingeben und bestätigen.'
  if (
    !clause.anchor.date ||
    !z.iso.date().safeParse(clause.anchor.date).success
  )
    return clause.anchor.kind === 'invoice-date'
      ? 'Bestätigtes Rechnungsdatum als Beginn übernehmen.'
      : 'Gültiges Datum des Beginns angeben oder Beginn „Unbekannt“ wählen.'
  if (clause.anchor.kind === 'invoice-date' && clause.anchor.date !== issueDate)
    return 'Beginn stimmt nicht mit dem bestätigten Rechnungsdatum überein.'
  return undefined
}

/** Refresh only an already selected invoice-date anchor, never an unknown one. */
export function synchronizePaymentInvoiceDate(
  draft: InvoiceDraft,
  previous: InvoiceDraft,
): InvoiceDraft {
  const date = reviewedInvoiceDate(draft.issueDate)
  const previousDate = reviewedInvoiceDate(previous.issueDate)
  if (
    !date ||
    (date === previousDate &&
      draft.issueDate.value === previous.issueDate.value)
  )
    return draft
  const conditions = draft.payment.conditions
  if (!conditions) return draft
  const update = <T extends Clause>(
    field: DraftField<T> | undefined,
  ): DraftField<T> | undefined => {
    const value = field?.value
    if (
      !field ||
      !value ||
      value.kind !== 'relative' ||
      value.anchor.kind !== 'invoice-date' ||
      (value.anchor.date && value.anchor.date !== previous.issueDate.value)
    )
      return field
    return {
      ...field,
      value: { ...value, anchor: { kind: 'invoice-date', date } },
      status: 'uncertain',
    }
  }
  const discount = update(conditions.discount)
  const net = update(conditions.net)
  return {
    ...draft,
    payment: {
      ...draft.payment,
      conditions: {
        ...conditions,
        ...(discount ? { discount } : {}),
        ...(net ? { net } : {}),
      },
    },
  }
}

/** Stale or incomplete selected anchors cannot retain a completed review. */
export function invalidatePaymentAnchorReviews(
  draft: InvoiceDraft,
): InvoiceDraft {
  const conditions = draft.payment.conditions
  if (!conditions) return draft
  const date = reviewedInvoiceDate(draft.issueDate)
  const update = <T extends Clause>(
    field: DraftField<T> | undefined,
  ): DraftField<T> | undefined =>
    field &&
    (field.status === 'user-confirmed' || field.status === 'user-edited') &&
    paymentAnchorIssue(field.value, date)
      ? { ...field, status: 'uncertain' }
      : field
  const discount = update(conditions.discount)
  const net = update(conditions.net)
  if (discount === conditions.discount && net === conditions.net) return draft
  return {
    ...draft,
    payment: {
      ...draft.payment,
      conditions: {
        ...conditions,
        ...(discount ? { discount } : {}),
        ...(net ? { net } : {}),
      },
    },
  }
}
