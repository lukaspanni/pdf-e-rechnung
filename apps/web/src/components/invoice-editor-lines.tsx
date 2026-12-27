import { Plus, Trash2 } from 'lucide-react'
import {
  occurrenceContextKey,
  setDuplicatePageDecision,
} from '@app/invoice-core'
import { BulkConfirmButton, Field } from './invoice-editor-field'
import type { InvoiceDraft } from '@app/invoice-core'
import type { PdfViewerController } from '@/lib/pdf-source'
import type {
  ApplyInvoiceUpdate,
  BindInvoiceField,
  GetBulkConfirmationControl,
  UpdateInvoiceField,
} from './invoice-editor-types'
import {
  extractionLineKey,
  extractionLineSourceKey,
} from '@/lib/reconcile-extraction'
import { Button } from '@/components/ui/button'

export function InvoiceLines({
  draft,
  bind,
  update,
  applyUpdate,
  viewerController,
  getBulkConfirmationControl,
}: {
  draft: InvoiceDraft
  bind: BindInvoiceField
  update: UpdateInvoiceField
  applyUpdate: ApplyInvoiceUpdate
  viewerController?: PdfViewerController | null | undefined
  getBulkConfirmationControl: GetBulkConfirmationControl
}) {
  const addLine = () =>
    applyUpdate((current) => ({
      ...current,
      lines: [
        ...current.lines,
        {
          manualId: crypto.randomUUID(),
          description: { status: 'missing' },
          quantity: { status: 'missing' },
          unitCode: { status: 'missing' },
          unitPriceMinor: { status: 'missing' },
          netAmountMinor: { status: 'missing' },
          vatRateBasisPoints: { status: 'missing' },
        },
      ],
    }))
  const removeLine = (index: number) => {
    applyUpdate((current) => {
      const line = current.lines[index]
      const key = line && extractionLineKey(line)
      const source = line && extractionLineSourceKey(line)
      const contextKey = line && occurrenceContextKey(line)
      const uniqueSource =
        source &&
        current.lines.filter((item) => extractionLineSourceKey(item) === source)
          .length === 1
      return {
        ...current,
        lines: current.lines.filter((_, lineIndex) => lineIndex !== index),
        ...(key
          ? { removedLineKeys: [...(current.removedLineKeys ?? []), key] }
          : {}),
        ...(uniqueSource && source
          ? {
              removedLineSources: [
                ...(current.removedLineSources ?? []),
                source,
              ],
            }
          : {}),
        ...(uniqueSource &&
        source &&
        contextKey &&
        current.lines.filter(
          (item) => occurrenceContextKey(item) === contextKey,
        ).length === 1
          ? {
              removedLineContexts: [
                ...(current.removedLineContexts ?? []),
                { sourceKey: source, contextKey },
              ],
            }
          : {}),
      }
    })
  }
  return (
    <section className="border-b border-stone-200 px-4 py-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold">Rechnungspositionen</h2>
        <Button
          id="invoice-line-add"
          name="invoice-line-add"
          type="button"
          size="sm"
          variant="outline"
          onClick={addLine}
        >
          <Plus /> Position hinzufügen
        </Button>
      </div>
      {draft.duplicatePageProposals?.map((proposal) => (
        <div
          className="mb-3 border border-stone-300 bg-white p-3 text-xs"
          key={`${proposal.originalPage}-${proposal.copyPage}`}
        >
          <p>
            Mögliche Seitenkopie: Seite {proposal.copyPage} entspricht Seite{' '}
            {proposal.originalPage}. Positionen und Quellen bleiben erhalten.
          </p>
          <div className="mt-2 flex gap-2">
            <Button
              id={`invoice-copy-${proposal.originalPage}-${proposal.copyPage}-collapse`}
              name={`invoice-copy-${proposal.originalPage}-${proposal.copyPage}-collapse`}
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                applyUpdate((current) =>
                  setDuplicatePageDecision(
                    current,
                    proposal.originalPage,
                    proposal.copyPage,
                    'collapsed',
                  ),
                )
              }
            >
              Nur einmal übernehmen
            </Button>
            <Button
              id={`invoice-copy-${proposal.originalPage}-${proposal.copyPage}-keep`}
              name={`invoice-copy-${proposal.originalPage}-${proposal.copyPage}-keep`}
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                applyUpdate((current) =>
                  setDuplicatePageDecision(
                    current,
                    proposal.originalPage,
                    proposal.copyPage,
                    'kept',
                  ),
                )
              }
            >
              Beide übernehmen
            </Button>
            <span>
              {proposal.decision === 'pending'
                ? 'Prüfung erforderlich'
                : proposal.decision === 'collapsed'
                  ? 'Nur einmal'
                  : 'Beide'}
            </span>
          </div>
        </div>
      ))}
      <div className="space-y-3">
        {draft.lines.length === 0 ? (
          <p className="text-xs text-stone-600">
            Keine verlässlichen Rechnungspositionen erkannt.
          </p>
        ) : (
          draft.lines.map((line, index) =>
            draft.duplicatePageProposals?.some(
              (proposal) =>
                proposal.decision !== 'kept' &&
                proposal.copyPage === line.occurrence?.page,
            ) ? null : (
              <div
                className="grid grid-cols-2 gap-2 border-b border-stone-200 py-3"
                key={extractionLineSourceKey(line) ?? line.manualId ?? index}
              >
                <div className="col-span-2 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">Position {index + 1}</h3>
                  <BulkConfirmButton
                    title={`Position ${index + 1}`}
                    {...getBulkConfirmationControl('lines', index)}
                  />
                </div>
                {line.reconciliationRequired && (
                  <div className="col-span-2 text-xs text-amber-800">
                    Position oder Spaltenzuordnung ist nicht eindeutig. Bitte
                    die Position und ihre Werte prüfen.
                    <Button
                      id={`invoice-lines-${index}-reconcile`}
                      name={`invoice-lines-${index}-reconcile`}
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        applyUpdate((current) => ({
                          ...current,
                          lines: current.lines.map((item, i) =>
                            i === index
                              ? { ...item, reconciliationRequired: false }
                              : item,
                          ),
                        }))
                      }
                    >
                      Position und Werte geprüft
                    </Button>
                  </div>
                )}
                {line.occurrence?.alternateLocations?.map(
                  (source, sourceIndex) => (
                    <button
                      id={`invoice-lines-${index}-source-${sourceIndex}`}
                      name={`invoice-lines-${index}-source-${sourceIndex}`}
                      type="button"
                      className="col-span-2 text-left text-xs text-stone-700 underline"
                      key={`${source.page}-${source.sourceItemIds.join('-')}-${sourceIndex}`}
                      onClick={() => {
                        viewerController?.highlightSources([source])
                        viewerController?.scrollToSource(source)
                      }}
                    >
                      Weitere PDF-Stelle auf Seite {source.page} anzeigen
                    </button>
                  ),
                )}
                {line.occurrence?.articleId && (
                  <div className="col-span-2 text-xs text-stone-700">
                    Artikel-ID: {line.occurrence.articleId}
                    {line.occurrence.articleIdSource && (
                      <button
                        id={`invoice-lines-${index}-article-source`}
                        name={`invoice-lines-${index}-article-source`}
                        type="button"
                        className="ml-2 underline"
                        onClick={() => {
                          const source = line.occurrence?.articleIdSource
                          if (!source) return
                          viewerController?.highlightSources([source])
                          viewerController?.scrollToSource(source)
                        }}
                      >
                        Artikel-ID im PDF anzeigen
                      </button>
                    )}
                  </div>
                )}
                <Field
                  label={`Bezeichnung ${index + 1}`}
                  {...bind(`lines.${index}.description`, line.description)}
                  onChange={(v) => update(`lines.${index}.description`, v)}
                />
                <Field
                  label={`Menge ${index + 1}`}
                  {...bind(`lines.${index}.quantity`, line.quantity)}
                  onChange={(v) => update(`lines.${index}.quantity`, v)}
                  decimal
                />
                <Field
                  label={`Einheit ${index + 1}`}
                  {...bind(`lines.${index}.unitCode`, line.unitCode)}
                  onChange={(v) => update(`lines.${index}.unitCode`, v)}
                  control={{ kind: 'unit-code' }}
                />
                <Field
                  label={`Einzelpreis ${index + 1}`}
                  {...bind(
                    `lines.${index}.unitPriceMinor`,
                    line.unitPriceMinor,
                  )}
                  onChange={(v) =>
                    update(`lines.${index}.unitPriceMinor`, v, true)
                  }
                  numeric
                />
                {line.priceBasisQuantity && (
                  <Field
                    label={`Preiseinheit ${index + 1}`}
                    {...bind(
                      `lines.${index}.priceBasisQuantity`,
                      line.priceBasisQuantity,
                    )}
                    onChange={(v) =>
                      update(`lines.${index}.priceBasisQuantity`, v)
                    }
                    decimal
                  />
                )}
                {!line.priceBasisQuantity && (
                  <Button
                    id={`invoice-lines-${index}-basis-add`}
                    name={`invoice-lines-${index}-basis-add`}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      applyUpdate((current) => ({
                        ...current,
                        lines: current.lines.map((item, i) =>
                          i === index
                            ? {
                                ...item,
                                priceBasisQuantity: { status: 'missing' },
                              }
                            : item,
                        ),
                      }))
                    }
                  >
                    Preiseinheit angeben
                  </Button>
                )}
                <Field
                  label={`Positionssumme ${index + 1}`}
                  {...bind(
                    `lines.${index}.netAmountMinor`,
                    line.netAmountMinor,
                  )}
                  onChange={(v) =>
                    update(`lines.${index}.netAmountMinor`, v, true)
                  }
                  numeric
                />
                <Field
                  label={`Umsatzsteuersatz ${index + 1}`}
                  {...bind(
                    `lines.${index}.vatRateBasisPoints`,
                    line.vatRateBasisPoints,
                  )}
                  onChange={(v) =>
                    update(`lines.${index}.vatRateBasisPoints`, v, false, true)
                  }
                  percentage
                />
                <Button
                  id={`invoice-lines-${index}-remove`}
                  name={`invoice-lines-${index}-remove`}
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="col-span-2 mt-1 justify-self-end text-red-700"
                  onClick={() => removeLine(index)}
                >
                  <Trash2 /> Entfernen
                </Button>
              </div>
            ),
          )
        )}
      </div>
    </section>
  )
}
