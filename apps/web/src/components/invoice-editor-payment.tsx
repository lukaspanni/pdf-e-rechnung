import {
  confirmPaymentReview,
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
  const netSuggestion = netDueDateSuggestion(draft)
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
        <p className="text-xs text-stone-700">
          Den tatsächlich ohne Bedingungen fälligen Betrag separat eingeben;
          Skontobeträge sind bedingt. Anzahlungen und Rundungsabweichungen
          werden nicht unterstützt.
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
                      value: observation.amountMinor,
                      status: 'extracted',
                      source: observation.source,
                    })
                  }
                >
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
