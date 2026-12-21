import { Plus, Trash2 } from 'lucide-react'
import {
  confirmRetainedVatCopy,
  retainedVatCopyConflict,
} from '@app/invoice-core'
import { Field, Section } from './invoice-editor-field'
import type { InvoiceDraft } from '@app/invoice-core'
import type {
  ApplyInvoiceUpdate,
  BindInvoiceField,
  UpdateInvoiceField,
} from './invoice-editor-types'
import { Button } from '@/components/ui/button'

export function InvoiceTotals({
  draft,
  bind,
  update,
  applyUpdate,
  chooseAlternative,
}: {
  draft: InvoiceDraft
  bind: BindInvoiceField
  update: UpdateInvoiceField
  applyUpdate: ApplyInvoiceUpdate
  chooseAlternative: (path: string, index: number) => void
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
  return (
    <>
      <section className="border-b border-stone-200 px-4 py-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Umsatzsteueraufschlüsselung</h2>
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
      <Section title="Summen" columns={1}>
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
