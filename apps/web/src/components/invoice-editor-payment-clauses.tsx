import { paymentAnchorIssue, reviewedInvoiceDate } from '@app/invoice-core'
import { fieldId, trimDecimal } from './invoice-editor-field'
import type {
  DraftField,
  InvoiceDraft,
  PaymentConditions,
} from '@app/invoice-core'
import type { SelectInvoiceField } from './invoice-editor-types'
import { fieldNeedsReview } from '@/lib/review'
import { Button } from '@/components/ui/button'
import { DecimalInput } from '@/components/decimal-input'
import { Input } from '@/components/ui/input'

type Anchor = Extract<
  NonNullable<PaymentConditions['net']>,
  { kind: 'relative' }
>['anchor']

const reviewed = (field: DraftField<unknown>) =>
  (field.status === 'user-confirmed' || field.status === 'user-edited') &&
  !field.competingEvidence

export function PaymentClauses({
  draft,
  issueMessages,
  selectField,
  changeClauseValue,
  changeAnchor,
  completeReview,
}: {
  draft: InvoiceDraft
  issueMessages: Map<string, string>
  selectField: SelectInvoiceField
  changeClauseValue: (
    kind: 'discount' | 'net',
    part: 'days' | 'date' | 'percent',
    raw: string,
  ) => void
  changeAnchor: (
    kind: 'discount' | 'net',
    anchor: Anchor,
    useInvoiceDate?: boolean,
  ) => void
  completeReview: (path: string) => void
}) {
  return (
    <>
      {(['discount', 'net'] as const).map((kind) => {
        const field = draft.payment.conditions?.[kind]
        if (!field?.value) return null
        const path = `payment.conditions.${kind}`
        const value = field.value
        const label = kind === 'discount' ? 'Skontofrist' : 'Nettofälligkeit'
        const anchorProblem = paymentAnchorIssue(
          value,
          reviewedInvoiceDate(draft.issueDate),
        )
        const nextNetStep =
          kind !== 'net' || value.kind !== 'relative'
            ? undefined
            : value.anchor.kind === 'unknown'
              ? 'anchor'
              : anchorProblem
                ? value.anchor.kind === 'invoice-date'
                  ? 'invoice-date'
                  : 'anchor-date'
                : !reviewed(draft.payment.terms)
                  ? 'terms'
                  : !reviewed(field)
                    ? 'clause'
                    : undefined
        const summary = `${value.kind === 'relative' ? `${value.days} Kalendertage` : `bis ${value.date}`}${'percentBasisPoints' in value ? ` · ${trimDecimal(value.percentBasisPoints / 100)} % Skonto` : ''}`
        return (
          <div key={path} className="grid min-w-0 gap-1 text-xs text-stone-700">
            <span className="font-medium">{label}</span>
            <button
              id={fieldId(path)}
              name={fieldId(path)}
              type="button"
              className="text-left underline"
              onFocus={() => selectField(path, field)}
              onClick={() => selectField(path, field)}
            >
              {summary}
            </button>
            {anchorProblem && (
              <span className="text-red-700">{anchorProblem}</span>
            )}
            {issueMessages.get(path) &&
              issueMessages.get(path) !== anchorProblem && (
                <span className="text-red-700">{issueMessages.get(path)}</span>
              )}
            {value.kind === 'relative' ? (
              <label className="grid min-w-0 gap-1">
                Kalendertage
                <DecimalInput
                  id={`${fieldId(path)}-days`}
                  name={`${fieldId(path)}-days`}
                  aria-label={`${label} Kalendertage`}
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  value={value.days}
                  onFocus={() => selectField(path, field)}
                  onChange={(event) =>
                    changeClauseValue(kind, 'days', event.currentTarget.value)
                  }
                />
              </label>
            ) : (
              <label className="grid min-w-0 gap-1">
                Datum
                <Input
                  id={`${fieldId(path)}-date`}
                  name={`${fieldId(path)}-date`}
                  aria-label={`${label} Datum`}
                  type="date"
                  value={value.date}
                  onFocus={() => selectField(path, field)}
                  onChange={(event) =>
                    changeClauseValue(kind, 'date', event.currentTarget.value)
                  }
                />
              </label>
            )}
            {'percentBasisPoints' in value && (
              <label className="grid min-w-0 gap-1">
                Skontosatz in Prozent
                <DecimalInput
                  id={`${fieldId(path)}-percent`}
                  name={`${fieldId(path)}-percent`}
                  aria-label="Skontosatz in Prozent"
                  inputMode="decimal"
                  min="0"
                  max="100"
                  step="0.01"
                  value={value.percentBasisPoints / 100}
                  onFocus={() => selectField(path, field)}
                  onChange={(event) =>
                    changeClauseValue(
                      kind,
                      'percent',
                      event.currentTarget.value,
                    )
                  }
                />
              </label>
            )}
            {value.kind === 'relative' && (
              <>
                <label
                  htmlFor={`${fieldId(path)}-anchor`}
                  className="grid min-w-0 gap-1"
                >
                  Beginn der {label}
                  <select
                    id={`${fieldId(path)}-anchor`}
                    name={`${fieldId(path)}-anchor`}
                    value={value.anchor.kind}
                    className="h-8 w-full min-w-0 rounded-md border border-stone-300 bg-white px-2"
                    onChange={(event) => {
                      const selected = event.currentTarget.value
                      if (
                        selected === 'unknown' ||
                        selected === 'invoice-date' ||
                        selected === 'receipt-date' ||
                        selected === 'other'
                      )
                        changeAnchor(kind, { kind: selected }, true)
                    }}
                  >
                    <option value="unknown">Unbekannt</option>
                    <option value="invoice-date">Rechnungsdatum</option>
                    <option value="receipt-date">Rechnungseingang</option>
                    <option value="other">Anderes Ereignis</option>
                  </select>
                </label>
                {nextNetStep === 'anchor' && (
                  <div className="grid gap-1 rounded-md border border-stone-200 bg-stone-50 p-2">
                    <span>
                      Fristbeginn nicht erkannt. Wählen Sie ausdrücklich, ab
                      welchem Datum gerechnet wird.
                    </span>
                    <Button
                      id={`${fieldId(path)}-choose-invoice-date`}
                      name={`${fieldId(path)}-choose-invoice-date`}
                      type="button"
                      size="sm"
                      variant="outline"
                      className="justify-self-start whitespace-normal text-left"
                      onClick={() =>
                        changeAnchor('net', { kind: 'invoice-date' }, true)
                      }
                    >
                      Rechnungsdatum als Fristbeginn wählen
                    </Button>
                  </div>
                )}
                {value.anchor.kind !== 'unknown' && (
                  <label className="grid min-w-0 gap-1">
                    Datum des Beginns
                    <Input
                      id={`${fieldId(path)}-anchor-date`}
                      name={`${fieldId(path)}-anchor-date`}
                      type="date"
                      aria-label={`${label} Beginn am`}
                      value={value.anchor.date ?? ''}
                      onChange={(event) => {
                        if (value.anchor.kind !== 'unknown')
                          changeAnchor(kind, {
                            kind: value.anchor.kind,
                            ...(event.currentTarget.value
                              ? { date: event.currentTarget.value }
                              : {}),
                          })
                      }}
                    />
                  </label>
                )}
                {value.anchor.kind === 'invoice-date' &&
                  !reviewedInvoiceDate(draft.issueDate) && (
                    <div className="grid gap-1">
                      <span>
                        Nächster Schritt: Rechnungsdatum unter „Allgemein“
                        prüfen und bestätigen.
                      </span>
                      <button
                        id={`${fieldId(path)}-review-issue-date`}
                        name={`${fieldId(path)}-review-issue-date`}
                        type="button"
                        className="text-left underline"
                        onClick={() =>
                          document.getElementById(fieldId('issueDate'))?.focus()
                        }
                      >
                        Zum Rechnungsdatum springen
                      </button>
                    </div>
                  )}
                {value.anchor.kind === 'invoice-date' &&
                  reviewedInvoiceDate(draft.issueDate) &&
                  value.anchor.date !==
                    reviewedInvoiceDate(draft.issueDate) && (
                    <Button
                      id={`${fieldId(path)}-use-issue-date`}
                      name={`${fieldId(path)}-use-issue-date`}
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        changeAnchor(kind, { kind: 'invoice-date' }, true)
                      }
                    >
                      Bestätigtes Rechnungsdatum übernehmen
                    </Button>
                  )}
                {kind === 'net' && value.anchor.kind !== 'unknown' && (
                  <span>Fristberechnung: Beginn + Kalendertage.</span>
                )}
                {nextNetStep === 'anchor-date' && (
                  <span>
                    Nächster Schritt: Datum des Fristbeginns eingeben.
                  </span>
                )}
                {nextNetStep === 'terms' && (
                  <span>
                    Nächster Schritt: Zahlungsbedingungen oben prüfen und
                    bestätigen.
                  </span>
                )}
                {nextNetStep === 'clause' && (
                  <span>
                    Nächster Schritt: Nettofälligkeit und Fristbeginn
                    bestätigen; danach wird der Fälligkeitstermin berechnet.
                  </span>
                )}
              </>
            )}
            {(fieldNeedsReview(path, field) || anchorProblem) && (
              <Button
                id={`${fieldId(path)}-confirm`}
                name={`${fieldId(path)}-confirm`}
                type="button"
                size="sm"
                variant="outline"
                disabled={Boolean(anchorProblem)}
                onClick={() => completeReview(path)}
              >
                {value.kind === 'absolute'
                  ? `${label} bestätigen`
                  : `${label} und Beginn bestätigen`}
              </Button>
            )}
          </div>
        )
      })}
    </>
  )
}
