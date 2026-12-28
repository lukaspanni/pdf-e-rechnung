import { useState } from 'react'
import {
  confirmPaymentReview,
  editDraftField,
  invalidateDerivedDueDate,
  netDueDateSuggestion,
  profileAccountReleaseIsCurrent,
  profileAssociationIsCurrent,
  releaseProfileAccount,
  selectedPaymentAnchor,
} from '@app/invoice-core'
import { Field, Section } from './invoice-editor-field'
import { editPaymentClause } from './invoice-editor-payment-edit'
import { PaymentClauses } from './invoice-editor-payment-clauses'
import type {
  InvoiceDraft,
  PayableSourceObservation,
  PaymentConditions,
  SellerProfile,
} from '@app/invoice-core'
import type {
  ApplyInvoiceUpdate,
  BindInvoiceField,
  GetBulkConfirmationControl,
  SelectInvoiceField,
  UpdateInvoiceField,
} from './invoice-editor-types'
import { Button } from '@/components/ui/button'

type PayableSuggestion =
  | { kind: 'gross'; key: 'gross'; amountMinor: number }
  | {
      kind: 'observation'
      key: string
      amountMinor: number
      observation: PayableSourceObservation
    }

function payableSuggestions(draft: InvoiceDraft): Array<PayableSuggestion> {
  const gross = draft.grossTotalMinor.value
  return [
    ...(gross !== undefined && Number.isSafeInteger(gross) && gross >= 0
      ? [{ kind: 'gross' as const, key: 'gross' as const, amountMinor: gross }]
      : []),
    ...(draft.payment.payableObservations ?? []).flatMap(
      (observation, index) =>
        !observation.ambiguous &&
        Number.isSafeInteger(observation.amountMinor) &&
        observation.amountMinor >= 0
          ? [
              {
                kind: 'observation' as const,
                key: `observation:${index}`,
                amountMinor: observation.amountMinor,
                observation,
              },
            ]
          : [],
    ),
  ]
}

function suggestionFingerprint(suggestion: PayableSuggestion): string {
  return JSON.stringify(suggestion)
}

function suggestionContextFingerprint(draft: InvoiceDraft): string {
  return JSON.stringify([
    draft.documentIdentity,
    draft.sourcePdfIdentity,
    draft.grossTotalMinor,
    draft.currency,
    draft.payment.payableObservations ?? [],
    draft.payment.latestPayableObservations ?? [],
    draft.payment.terms,
    draft.payment.conditions,
  ])
}

function suggestionCurrency(draft: InvoiceDraft): string | undefined {
  const currency = draft.currency.value
  if (!currency || !/^[A-Z]{3}$/.test(currency)) return undefined
  const supportedValuesOf = Intl.supportedValuesOf
  if (typeof supportedValuesOf !== 'function') return undefined
  return supportedValuesOf('currency').includes(currency) ? currency : undefined
}

function formatSuggestionAmount(
  amountMinor: number,
  currency: string | undefined,
): string {
  const amount = BigInt(amountMinor)
  const absolute = amount < 0n ? -amount : amount
  const whole = (amount < 0n ? -1n : 1n) * (absolute / 100n)
  const fraction = (absolute % 100n).toString().padStart(2, '0')
  const formatter = new Intl.NumberFormat('de-DE', {
    ...(currency
      ? { style: 'currency' as const, currency }
      : { style: 'decimal' as const }),
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return formatter
    .formatToParts(whole)
    .map((part) => (part.type === 'fraction' ? fraction : part.value))
    .join('')
}

export function InvoicePayment({
  draft,
  sellerProfile,
  bind,
  update,
  applyUpdate,
  chooseAlternative,
  selectField,
  completeReview,
  issueMessages,
  getBulkConfirmationControl,
}: {
  draft: InvoiceDraft
  sellerProfile: SellerProfile
  bind: BindInvoiceField
  update: UpdateInvoiceField
  applyUpdate: ApplyInvoiceUpdate
  chooseAlternative: (path: string, index: number) => void
  selectField: SelectInvoiceField
  completeReview: (path: string) => void
  issueMessages: Map<string, string>
  getBulkConfirmationControl: GetBulkConfirmationControl
}) {
  const [selectedSuggestionKey, setSelectedSuggestionKey] = useState('gross')
  const netSuggestion = netDueDateSuggestion(draft)
  const suggestions = payableSuggestions(draft)
  const currency = suggestionCurrency(draft)
  const selectedSuggestion =
    suggestions.find(({ key }) => key === selectedSuggestionKey) ??
    suggestions.find(({ kind }) => kind === 'gross')
  const hasPayableValue = draft.payment.printedPayable?.value !== undefined
  const adoptSuggestion = () => {
    if (!selectedSuggestion) return
    const fingerprint = suggestionFingerprint(selectedSuggestion)
    const contextFingerprint = suggestionContextFingerprint(draft)
    applyUpdate((current) => {
      if (current.payment.printedPayable?.value !== undefined) return current
      if (suggestionContextFingerprint(current) !== contextFingerprint)
        return current
      const currentSuggestion = payableSuggestions(current).find(
        ({ key }) => key === selectedSuggestion.key,
      )
      if (
        !currentSuggestion ||
        suggestionFingerprint(currentSuggestion) !== fingerprint
      )
        return current
      return {
        ...current,
        payment: {
          ...current.payment,
          printedPayable: editDraftField(
            current.payment.printedPayable ?? { status: 'missing' },
            currentSuggestion.amountMinor,
          ),
        },
      }
    })
  }
  const changeAnchor = (
    kind: 'discount' | 'net',
    anchor: Extract<
      NonNullable<PaymentConditions['net']>,
      { kind: 'relative' }
    >['anchor'],
    useInvoiceDate = false,
  ) =>
    applyUpdate((current) => {
      const next = structuredClone(current)
      const conditions = next.payment.conditions
      const selected = useInvoiceDate
        ? selectedPaymentAnchor(anchor.kind, current.issueDate)
        : anchor
      if (
        kind === 'discount' &&
        conditions?.discount?.value?.kind === 'relative'
      )
        conditions.discount = {
          ...conditions.discount,
          value: { ...conditions.discount.value, anchor: selected },
          status: 'uncertain',
        }
      if (kind === 'net' && conditions?.net?.value?.kind === 'relative')
        conditions.net = {
          ...conditions.net,
          value: { ...conditions.net.value, anchor: selected },
          status: 'uncertain',
        }
      return invalidateDerivedDueDate(next)
    })
  const changeClauseValue = (
    kind: 'discount' | 'net',
    part: 'days' | 'date' | 'percent',
    raw: string,
  ) =>
    applyUpdate((current) => {
      const next = structuredClone(current)
      const conditions = next.payment.conditions
      if (kind === 'discount' && conditions?.discount?.value)
        conditions.discount = editPaymentClause(conditions.discount, part, raw)
      if (kind === 'net' && conditions?.net?.value)
        conditions.net = editPaymentClause(conditions.net, part, raw)
      return invalidateDerivedDueDate(next)
    })
  const accountIban = draft.payment.iban.value?.replace(/\s/g, '').toUpperCase()
  const bic = draft.payment.bic
  // Keep this check aligned with profileBicMismatch in invoice-core.
  const profileBicMismatch = Boolean(
    bic?.origin === 'settings-profile' &&
    bic.value &&
    (bic.profileValue === undefined ||
      bic.value.replace(/\s/g, '').toUpperCase() ===
        bic.profileValue.replace(/\s/g, '').toUpperCase()) &&
    bic.profileAccountIban &&
    accountIban !== bic.profileAccountIban.replace(/\s/g, '').toUpperCase(),
  )
  const needsBicPairing = Boolean(
    bic?.origin === 'settings-profile' &&
    bic.value &&
    bic.profileAccountIban &&
    accountIban !== bic.profileAccountIban &&
    accountIban !== bic.profileAccountReleaseIban,
  )
  return (
    <Section
      title="Zahlung"
      bulkConfirm={getBulkConfirmationControl('payment')}
    >
      <div className="sm:col-span-2">
        <Field
          label="Unbedingter Zahlbetrag laut PDF"
          {...bind(
            'payment.printedPayable',
            draft.payment.printedPayable ?? { status: 'missing' },
          )}
          onChange={(v) => update('payment.printedPayable', v, true)}
          numeric
        />
        {suggestions.length > 0 && (
          <div className="mt-2 grid gap-2">
            <label
              htmlFor="invoice-payment-payable-suggestion"
              className="text-xs font-medium text-stone-700"
            >
              Zahlbetrag-Vorschlag
            </label>
            <select
              id="invoice-payment-payable-suggestion"
              name="invoice-payment-payable-suggestion"
              aria-label="Zahlbetrag-Vorschlag"
              className="h-8 w-full min-w-0 rounded-md border border-stone-300 bg-white px-2 text-sm text-stone-900"
              value={selectedSuggestion?.key ?? ''}
              onChange={(event) =>
                setSelectedSuggestionKey(event.currentTarget.value)
              }
            >
              {!selectedSuggestion && (
                <option value="">Kein Vorschlag ausgewählt</option>
              )}
              {suggestions.map((suggestion) => (
                <option key={suggestion.key} value={suggestion.key}>
                  {suggestion.kind === 'gross'
                    ? `Bruttosumme · ${formatSuggestionAmount(suggestion.amountMinor, currency)}`
                    : `PDF-Hinweis · Seite ${suggestion.observation.source.page} · ${formatSuggestionAmount(suggestion.amountMinor, currency)}`}
                </option>
              ))}
            </select>
            {selectedSuggestion?.kind === 'gross' ? (
              <p className="text-xs text-stone-700">
                Unbestätigter Vorschlag aus Bruttosumme; nicht separat in der
                PDF geprüft.
              </p>
            ) : selectedSuggestion?.kind === 'observation' ? (
              <p className="text-xs text-stone-700">
                Unbestätigter PDF-Hinweis; Fundstelle unten anzeigen.
              </p>
            ) : null}
            {hasPayableValue ? (
              <p className="text-xs text-stone-700">
                Ein vorhandener Zahlbetrag bleibt unverändert; Vorschläge
                überschreiben ihn nicht.
              </p>
            ) : (
              <Button
                id="invoice-payment-payable-suggestion-adopt"
                name="invoice-payment-payable-suggestion-adopt"
                type="button"
                size="sm"
                variant="outline"
                className="w-fit"
                disabled={!selectedSuggestion}
                onClick={adoptSuggestion}
              >
                Vorschlag übernehmen
              </Button>
            )}
          </div>
        )}
        <p className="text-xs text-stone-700">
          Unbedingten Zahlbetrag prüfen; Skonto ist bedingt. Anzahlungen und
          Rundungsabweichungen werden nicht unterstützt.
        </p>
        {Boolean(draft.payment.payableObservations?.length) && (
          <ul className="mt-2 text-xs text-stone-700">
            {draft.payment.payableObservations?.map((observation, index) => (
              <li key={index}>
                <button
                  type="button"
                  className="underline"
                  onClick={() =>
                    selectField('payment.printedPayable', {
                      ...(Number.isSafeInteger(observation.amountMinor) &&
                      observation.amountMinor >= 0
                        ? { value: observation.amountMinor }
                        : {}),
                      status: 'extracted',
                      source: observation.source,
                    })
                  }
                >
                  {observation.ambiguous
                    ? 'Mehrdeutiger Hinweis · '
                    : 'PDF-Hinweis · '}
                  Seite {observation.source.page}:{' '}
                  {observation.source.sourceText}
                </button>
              </li>
            ))}
          </ul>
        )}
        <Button
          id="invoice-payment-review-confirm"
          name="invoice-payment-review-confirm"
          type="button"
          size="sm"
          variant="outline"
          className="mt-2 h-auto max-w-full whitespace-normal py-1 text-left"
          disabled={draft.payment.printedPayable?.value === undefined}
          onClick={() => applyUpdate(confirmPaymentReview)}
        >
          Brutto, Währung, Zahlbetrag und Zahlungsdaten mit aktueller PDF
          verglichen
        </Button>
      </div>
      {Boolean(
        draft.grossTotalMinor.value && draft.grossTotalMinor.value > 0,
      ) &&
        !draft.dueDate.value &&
        !draft.payment.terms.value && (
          <div className="text-xs text-amber-800 sm:col-span-2">
            Bei positivem Zahlbetrag eine tatsächlich vereinbarte Fälligkeit
            oder Zahlungsbedingung angeben (BR-CO-25).
          </div>
        )}
      {profileBicMismatch ? (
        <div className="text-xs font-normal text-amber-800 sm:col-span-2">
          Die BIC aus den Einstellungen gehört nicht zur aktuellen IBAN. Bitte
          die BIC ändern oder entfernen, bevor die Kontodaten bestätigt werden.
        </div>
      ) : (
        (([draft.payment.iban, draft.payment.bic].some(
          (field) =>
            field?.origin === 'settings-profile' &&
            (!field.profileAccountReleased ||
              !profileAccountReleaseIsCurrent(draft)) &&
            field.status !== 'profile-suggested' &&
            field.value,
        ) &&
          !profileAssociationIsCurrent(draft)) ||
          needsBicPairing) && (
          <div className="text-xs font-normal text-amber-800 sm:col-span-2">
            Die Kontozuordnung ist nicht mehr gültig. Kontodaten prüfen und
            ausdrücklich manuell übernehmen.
            <Button
              id="invoice-account-manual"
              name="invoice-account-manual"
              type="button"
              size="sm"
              variant="outline"
              className="mt-2"
              onClick={() =>
                applyUpdate((current) =>
                  releaseProfileAccount(current, sellerProfile),
                )
              }
            >
              Kontodaten als zusammengehörig manuell bestätigen
            </Button>
          </div>
        )
      )}
      <Field
        label="IBAN"
        {...bind('payment.iban', draft.payment.iban)}
        onChange={(v) => update('payment.iban', v)}
      />
      <Field
        label="BIC"
        {...bind('payment.bic', draft.payment.bic ?? { status: 'missing' })}
        onChange={(v) => update('payment.bic', v)}
      />
      <Field
        label="Verwendungszweck"
        {...bind('payment.reference', draft.payment.reference)}
        onChange={(v) => update('payment.reference', v)}
      />
      <Field
        label="Zahlungsbedingungen"
        {...bind('payment.terms', draft.payment.terms)}
        onChange={(v) => update('payment.terms', v)}
        onChooseAlternative={(index) =>
          chooseAlternative('payment.terms', index)
        }
        multiline
      />
      <div className="grid gap-3 sm:col-span-2">
        <PaymentClauses
          draft={draft}
          issueMessages={issueMessages}
          selectField={selectField}
          changeClauseValue={changeClauseValue}
          changeAnchor={changeAnchor}
          completeReview={completeReview}
        />
      </div>
      {(
        [
          ['discountAmountMinor', 'Skontobetrag'],
          ['discountedPayableAmountMinor', 'Zahlbetrag mit Skonto'],
          ['netPayableAmountMinor', 'Zahlbetrag ohne Skonto'],
        ] as const
      ).map(([key, label]) => {
        const field = draft.payment.conditions?.[key]
        if (!field) return null
        const path = `payment.conditions.${key}`
        return (
          <div key={key}>
            <Field
              label={label}
              {...bind(path, field)}
              onChange={(v) => update(path, v, true)}
              numeric
            />
          </div>
        )
      })}
      {netSuggestion && (
        <div className="text-xs text-stone-700 sm:col-span-2">
          Vorschlag Nettofälligkeit: {netSuggestion.date}{' '}
          {draft.payment.conditions?.net?.value?.kind === 'absolute'
            ? '(Datum aus den Zahlungsbedingungen)'
            : '(Beginn + Kalendertage)'}
          .
          {draft.dueDate.value && draft.dueDate.value !== netSuggestion.date
            ? ' Abweichende Fälligkeit: Bitte manuell prüfen oder leeren.'
            : !draft.dueDate.value && (
                <Button
                  id="invoice-net-due-suggestion"
                  name="invoice-net-due-suggestion"
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    applyUpdate((current) => {
                      const suggestion = netDueDateSuggestion(current)
                      if (!suggestion || current.dueDate.value) return current
                      return {
                        ...current,
                        dueDate: {
                          value: suggestion.date,
                          status: 'uncertain',
                          extractionMethod: 'deterministic',
                        },
                        payment: {
                          ...current.payment,
                          derivedDueDate: suggestion,
                        },
                      }
                    })
                  }
                >
                  Vorschlag übernehmen und prüfen
                </Button>
              )}
        </div>
      )}
    </Section>
  )
}
