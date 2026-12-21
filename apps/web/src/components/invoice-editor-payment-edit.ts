import { editDraftField } from '@app/invoice-core'
import { money } from './invoice-editor-numbers'
import type { DraftField, PaymentConditions } from '@app/invoice-core'

type Clause = NonNullable<PaymentConditions['net']>
type ClausePart = 'days' | 'date' | 'percent'

/** Preserve the original clause variant and its other evidence while marking an edit for review. */
export function editPaymentClause<T extends Clause>(
  field: DraftField<T>,
  part: ClausePart,
  raw: string,
): DraftField<T> {
  const value = field.value
  if (!value) return field
  let edited: T
  if (part === 'percent' && 'percentBasisPoints' in value) {
    edited = { ...value, percentBasisPoints: money(raw) ?? 0 }
  } else if (part === 'days' && value.kind === 'relative') {
    const number = Number(raw.replace(',', '.'))
    edited = { ...value, days: Number.isFinite(number) ? number : 0 }
  } else if (part === 'date' && value.kind === 'absolute') {
    edited = { ...value, date: raw }
  } else {
    return field
  }
  return { ...editDraftField(field, edited), status: 'uncertain' }
}
