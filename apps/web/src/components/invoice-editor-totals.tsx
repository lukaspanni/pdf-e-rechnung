import { Plus, Trash2 } from 'lucide-react'
import {
  confirmDraftField,
  confirmRetainedVatCopy,
  confirmZeroVatReview,
  editDraftField,
  retainedVatCopyConflict,
} from '@app/invoice-core'
import {
  BulkConfirmButton,
  Field,
  Section,
  fieldId,
} from './invoice-editor-field'
import type { InvoiceDraft } from '@app/invoice-core'
import type {
  ApplyInvoiceUpdate,
  BindInvoiceField,
  GetBulkConfirmationControl,
  UpdateInvoiceField,
} from './invoice-editor-types'
import { Button } from '@/components/ui/button'

export function InvoiceTotals({
  draft,
  bind,
  update,
  applyUpdate,
  chooseAlternative,
  getBulkConfirmationControl,
}: {
  draft: InvoiceDraft
  bind: BindInvoiceField
  update: UpdateInvoiceField
  applyUpdate: ApplyInvoiceUpdate
  chooseAlternative: (path: string, index: number) => void
  getBulkConfirmationControl: GetBulkConfirmationControl
}) {
  const addVat = () =>
    applyUpdate((current) => ({
      ...current,
      vatBreakdown: [
        ...current.vatBreakdown,
        {
          rateBasisPoints: { value: 1900, status: 'missing' },
          taxableAmountMinor: { value: 0, status: 'missing' },
          taxAmountMinor: { value: 0, status: 'missing' },
        },
      ],
    }))
  const hasZeroVat =
    draft.lines.some((line) => line.vatRateBasisPoints.value === 0) ||
    draft.vatBreakdown.some((vat) => vat.rateBasisPoints.value === 0)
  const zeroCategory = draft.zeroVatCategory?.value
  return (
    <>
      <section className="border-b border-stone-200 px-4 py-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Umsatzsteueraufschlüsselung</h2>
          <div className="flex flex-wrap items-center gap-2">
            <BulkConfirmButton
              title="Umsatzsteueraufschlüsselung"
              {...getBulkConfirmationControl('vatBreakdown')}
            />
            <Button
              id="invoice-vat-add"
              name="invoice-vat-add"
              type="button"
              size="sm"
              variant="outline"
              onClick={addVat}
            >
              <Plus /> Umsatzsteuer hinzufügen
            </Button>
          </div>
        </div>
        {hasZeroVat && (
          <div className="mb-3 grid gap-2 text-xs text-stone-700">
            <label htmlFor={fieldId('zeroVatCategory')} className="font-medium">
              Umsatzsteuerkategorie für alle 0-%-Positionen
            </label>
            <select
              id={fieldId('zeroVatCategory')}
              name={fieldId('zeroVatCategory')}
              className="h-8 w-full max-w-72 rounded-md border border-stone-300 bg-white px-2"
              value={zeroCategory ?? ''}
              onChange={(event) => {
                const category = event.currentTarget.value
                if (category !== 'Z' && category !== 'E' && category !== 'AE')
                  return
                applyUpdate((current) => ({
                  ...current,
                  zeroVatCategory: editDraftField(
                    current.zeroVatCategory ?? { status: 'missing' },
                    category,
                  ),
                  ...(current.zeroVatExemptionReason?.value &&
                  !current.zeroVatReasonCategory?.value
                    ? {
                        zeroVatReasonCategory: editDraftField(
                          current.zeroVatReasonCategory ?? {
                            status: 'missing',
                          },
                          current.zeroVatCategory?.value ?? category,
                        ),
                      }
                    : {}),
                }))
              }}
            >
              <option value="">Bitte auswählen …</option>
              <option value="Z">0 % – Nullsteuersatz</option>
              <option value="E">Steuerbefreit</option>
              <option value="AE">
                Steuerschuldnerschaft des Empfängers (Reverse Charge)
              </option>
            </select>
            {draft.zeroVatCategory?.value !== undefined &&
              draft.zeroVatCategory.status !== 'user-edited' &&
              draft.zeroVatCategory.status !== 'user-confirmed' && (
                <Button
                  id="invoice-zero-vat-category-confirm"
                  name="invoice-zero-vat-category-confirm"
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    applyUpdate((current) =>
                      current.zeroVatCategory &&
                      current.zeroVatCategory.value === zeroCategory
                        ? {
                            ...current,
                            zeroVatCategory: confirmDraftField(
                              current.zeroVatCategory,
                            ),
                          }
                        : current,
                    )
                  }
                >
                  Kategorie bestätigen
                </Button>
              )}
            <p>
              Die Auswahl gilt für alle 0-%-Positionen und deren Steuergruppe.
              Unterschiedliche Kategorien bei 0 % können nicht zusammen erfasst
              werden.
            </p>
            {(zeroCategory === 'E' || zeroCategory === 'AE') && (
              <>
                <Field
                  label="Grund für Steuerbefreiung bzw. Steuerschuldnerschaft"
                  {...bind(
                    'zeroVatExemptionReason',
                    draft.zeroVatExemptionReason ?? { status: 'missing' },
                  )}
                  onChange={(value) =>
                    applyUpdate((current) => ({
                      ...current,
                      zeroVatExemptionReason: editDraftField(
                        current.zeroVatExemptionReason ?? { status: 'missing' },
                        value,
                      ),
                      zeroVatReasonCategory: editDraftField(
                        current.zeroVatReasonCategory ?? { status: 'missing' },
                        current.zeroVatCategory?.value ?? 'Z',
                      ),
                    }))
                  }
                />
                {draft.zeroVatExemptionReason?.value &&
                  draft.zeroVatReasonCategory?.value &&
                  draft.zeroVatReasonCategory.value !== zeroCategory && (
                    <Button
                      id="invoice-zero-vat-reason-confirm"
                      name="invoice-zero-vat-reason-confirm"
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        applyUpdate((current) =>
                          current.zeroVatCategory?.value !== zeroCategory
                            ? current
                            : {
                                ...current,
                                zeroVatReasonCategory: editDraftField(
                                  current.zeroVatReasonCategory ?? {
                                    status: 'missing',
                                  },
                                  zeroCategory,
                                ),
                              },
                        )
                      }
                    >
                      Grund für diese Kategorie übernehmen
                    </Button>
                  )}
              </>
            )}
            {zeroCategory === 'AE' && (
              <Field
                label="Umsatzsteuer-ID des Empfängers"
                {...bind(
                  'buyer.vatId',
                  draft.buyer.vatId ?? { status: 'missing' },
                )}
                onChange={(value) => update('buyer.vatId', value)}
              />
            )}
            <Button
              id="invoice-zero-vat-review-confirm"
              name="invoice-zero-vat-review-confirm"
              type="button"
              size="sm"
              variant="outline"
              disabled={!zeroCategory}
              onClick={() => applyUpdate(confirmZeroVatReview)}
            >
              Kategorie, Grund und 0-%-Positionen mit der PDF geprüft
            </Button>
            <p>Die Bestätigung ersetzt keine steuerrechtliche Prüfung.</p>
          </div>
        )}
        {draft.vatBreakdown.map((vat, index) => (
          <div
            className="mb-3 grid grid-cols-2 gap-2 border-b border-stone-200 pb-3"
            key={index}
          >
            {vat.reconciliationRequired && (
              <div className="col-span-2 text-xs text-amber-800">
                Umsatzsteuergruppe ist nicht eindeutig zugeordnet. Bitte Gruppe
                und Werte prüfen.
                <Button
                  id={`invoice-vat-${index}-reconcile`}
                  name={`invoice-vat-${index}-reconcile`}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    applyUpdate((current) => ({
                      ...current,
                      vatBreakdown: current.vatBreakdown.map((item, i) =>
                        i === index
                          ? { ...item, reconciliationRequired: false }
                          : item,
                      ),
                    }))
                  }
                >
                  Gruppe und Werte geprüft
                </Button>
              </div>
            )}
            {retainedVatCopyConflict(draft, vat) && (
              <div className="col-span-2 text-xs text-amber-800">
                Umsatzsteuergruppe für beide Seiten und ihre Werte prüfen.
                <Button
                  id={`invoice-vat-${index}-copy-review`}
                  name={`invoice-vat-${index}-copy-review`}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    applyUpdate((current) => ({
                      ...current,
                      vatBreakdown: current.vatBreakdown.map((item, i) =>
                        i === index
                          ? confirmRetainedVatCopy(current, item)
                          : item,
                      ),
                    }))
                  }
                >
                  Umsatzsteuer für beide Seiten geprüft
                </Button>
              </div>
            )}
            <Field
              label={`Umsatzsteuersatz ${index + 1}`}
              {...bind(
                `vatBreakdown.${index}.rateBasisPoints`,
                vat.rateBasisPoints,
              )}
              onChange={(v) =>
                update(`vatBreakdown.${index}.rateBasisPoints`, v, false, true)
              }
              percentage
            />
            <Field
              label={`Nettobetrag ${index + 1}`}
              {...bind(
                `vatBreakdown.${index}.taxableAmountMinor`,
                vat.taxableAmountMinor,
              )}
              onChange={(v) =>
                update(`vatBreakdown.${index}.taxableAmountMinor`, v, true)
              }
              numeric
            />
            <Field
              label={`Umsatzsteuerbetrag ${index + 1}`}
              {...bind(
                `vatBreakdown.${index}.taxAmountMinor`,
                vat.taxAmountMinor,
              )}
              onChange={(v) =>
                update(`vatBreakdown.${index}.taxAmountMinor`, v, true)
              }
              numeric
            />
            <Button
              id={`invoice-vat-${index}-remove`}
              name={`invoice-vat-${index}-remove`}
              type="button"
              size="sm"
              variant="ghost"
              className="col-span-2 mt-1 justify-self-end text-red-700"
              onClick={() =>
                applyUpdate((current) => {
                  const removedVat = current.vatBreakdown[index]
                  const rate =
                    removedVat?.rateBasisPoints.extractedValue ??
                    removedVat?.rateBasisPoints.value
                  const sameRateCount = current.vatBreakdown.filter(
                    (group) =>
                      (group.rateBasisPoints.extractedValue ??
                        group.rateBasisPoints.value) === rate,
                  ).length
                  return {
                    ...current,
                    vatBreakdown: current.vatBreakdown.filter(
                      (_, vatIndex) => vatIndex !== index,
                    ),
                    ...(rate === undefined || sameRateCount !== 1
                      ? {}
                      : {
                          removedVatRates: [
                            ...(current.removedVatRates ?? []),
                            rate,
                          ],
                        }),
                  }
                })
              }
            >
              <Trash2 /> Entfernen
            </Button>
          </div>
        ))}
      </section>
      <Section
        title="Summen"
        columns={1}
        bulkConfirm={getBulkConfirmationControl('totals')}
      >
        <Field
          label="Nettosumme"
          {...bind('netTotalMinor', draft.netTotalMinor)}
          onChange={(v) => update('netTotalMinor', v, true)}
          onChooseAlternative={(index) =>
            chooseAlternative('netTotalMinor', index)
          }
          compact
          numeric
        />
        <Field
          label="Umsatzsteuer gesamt"
          {...bind('taxTotalMinor', draft.taxTotalMinor)}
          onChange={(v) => update('taxTotalMinor', v, true)}
          onChooseAlternative={(index) =>
            chooseAlternative('taxTotalMinor', index)
          }
          compact
          numeric
        />
        <Field
          label="Bruttosumme"
          {...bind('grossTotalMinor', draft.grossTotalMinor)}
          onChange={(v) => update('grossTotalMinor', v, true)}
          onChooseAlternative={(index) =>
            chooseAlternative('grossTotalMinor', index)
          }
          compact
          numeric
        />
      </Section>
    </>
  )
}
