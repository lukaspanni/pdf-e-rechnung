import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Square,
} from 'lucide-react'
import { fieldId } from './invoice-editor-field'
import { focusReviewTarget } from './invoice-editor-focus'
import { draftFieldLocation } from './invoice-editor-path'
import type { InvoiceDraft } from '@app/invoice-core'
import type { ReviewIssue } from '@/lib/review'
import { Button } from '@/components/ui/button'

export type CompletedReview = ReviewIssue & { fingerprint: string }

export function reviewFieldFingerprint(
  draft: InvoiceDraft,
  path: string,
): string {
  const location = draftFieldLocation(draft, path)
  const value = location?.target[location.key]
  return value === undefined ? '' : JSON.stringify(value)
}

export function InvoiceReview({
  draft,
  reviewQueue,
  reviewItems,
  completedReviews,
  selectedPath,
  canGenerate,
  generating,
  onGenerate,
  onGenerateWithoutPdfa,
}: {
  draft: InvoiceDraft
  reviewQueue: Array<ReviewIssue>
  reviewItems: Array<ReviewIssue>
  completedReviews: Map<string, CompletedReview>
  selectedPath: string | null
  canGenerate: boolean
  generating: boolean
  onGenerate?: (() => void) | undefined
  onGenerateWithoutPdfa?: (() => void) | undefined
}) {
  const reviewTarget = (path: string) => {
    if (path === 'global') return 'Allgemeine Prüfung'
    if (path.startsWith('duplicatePageProposals.'))
      return 'Mögliche Seitenkopie'
    const parts = path.split('.')
    const lineIndex = parts[0] === 'lines' ? Number(parts[1]) + 1 : undefined
    const segment = parts.at(-1) ?? path
    const labels: Record<string, string> = {
      number: 'Rechnungsnummer',
      issueDate: 'Rechnungsdatum',
      deliveryDate: 'Leistungsdatum',
      dueDate: 'Fälligkeit',
      name: 'Name',
      street: 'Straße',
      postalCode: 'PLZ',
      city: 'Ort',
      countryCode: 'Land',
      vatId: 'USt-IdNr.',
      quantity: 'Menge',
      unitCode: 'Einheit',
      description: 'Bezeichnung',
      unitPriceMinor: 'Einzelpreis',
      priceBasisQuantity: 'Preiseinheit',
      netAmountMinor: 'Positionssumme',
      vatRateBasisPoints: 'Umsatzsteuersatz',
      rateBasisPoints: 'Umsatzsteuersatz',
      taxableAmountMinor: 'Nettobetrag',
      taxAmountMinor: 'Steuerbetrag',
      zeroVatCategory: 'Umsatzsteuerkategorie für 0 %',
      zeroVatExemptionReason:
        'Grund für Steuerbefreiung bzw. Steuerschuldnerschaft',
      netTotalMinor: 'Nettosumme',
      taxTotalMinor: 'Umsatzsteuer gesamt',
      grossTotalMinor: 'Bruttosumme',
      iban: 'IBAN',
      bic: 'BIC',
      reference: 'Verwendungszweck',
      terms: 'Zahlungsbedingungen',
      discount: 'Skontofrist',
      net: 'Nettofälligkeit',
      discountAmountMinor: 'Skontobetrag',
      discountedPayableAmountMinor: 'Zahlbetrag mit Skonto',
      netPayableAmountMinor: 'Zahlbetrag ohne Skonto',
      printedPayable: 'Unbedingter Zahlbetrag laut PDF',
      currency: 'Währung',
    }
    const fieldLabel = labels[segment] ?? segment
    if (lineIndex !== undefined) return `Position ${lineIndex} · ${fieldLabel}`
    if (parts[0] === 'seller') return `Rechnungssteller · ${fieldLabel}`
    if (parts[0] === 'buyer') return `Rechnungsempfänger · ${fieldLabel}`
    if (parts[0] === 'payment') return `Zahlung · ${fieldLabel}`
    if (parts[0] === 'vatBreakdown')
      return `Steueraufschlüsselung · ${fieldLabel}`
    return fieldLabel
  }
  const moveReview = (offset: number) => {
    if (!reviewQueue.length) return
    const current = reviewQueue.findIndex(
      (issue) => issue.path === selectedPath,
    )
    const index =
      current < 0
        ? offset > 0
          ? 0
          : reviewQueue.length - 1
        : (current + offset + reviewQueue.length) % reviewQueue.length
    focusReview(reviewQueue[index]!.path)
  }
  const focusReview = (path: string) => {
    const duplicate = /^duplicatePageProposals\.(\d+)$/.exec(path)
    if (duplicate) {
      const proposal = draft.duplicatePageProposals?.[Number(duplicate[1])]
      if (proposal) {
        const target = document.getElementById(
          `invoice-copy-${proposal.originalPage}-${proposal.copyPage}-collapse`,
        )
        if (target instanceof HTMLElement) focusReviewTarget(target)
      }
      return
    }
    const id =
      path === 'global'
        ? 'invoice-review-global'
        : path === 'lines'
          ? 'invoice-line-add'
          : path === 'vatBreakdown'
            ? 'invoice-vat-add'
            : /^vatBreakdown\.\d+$/.test(path)
              ? fieldId(`${path}.rateBasisPoints`)
              : /^lines\.\d+$/.test(path)
                ? fieldId(`${path}.description`)
                : path === 'payment'
                  ? fieldId('payment.iban')
                  : fieldId(path)
    const target = document.getElementById(id)
    if (target instanceof HTMLElement) focusReviewTarget(target)
  }
  return (
    <>
      <div
        id="invoice-review-global"
        tabIndex={-1}
        className="sticky top-0 z-20 border-b border-stone-300 bg-stone-50"
      >
        <div className="px-4 py-3">
          <p className="text-sm font-semibold">Rechnungsdaten</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Button
              id="invoice-review-previous"
              name="invoice-review-previous"
              type="button"
              size="sm"
              variant="outline"
              disabled={!reviewQueue.length}
              onClick={() => moveReview(-1)}
            >
              <ChevronLeft /> Vorheriger Prüfpunkt
            </Button>
            <Button
              id="invoice-review-next"
              name="invoice-review-next"
              type="button"
              size="sm"
              variant="outline"
              disabled={!reviewQueue.length}
              onClick={() => moveReview(1)}
            >
              Nächster Prüfpunkt <ChevronRight />
            </Button>
            <span className="ml-auto text-xs text-stone-600">
              {reviewQueue.length
                ? `${reviewQueue.length} noch zu prüfen`
                : canGenerate
                  ? '0 noch zu prüfen'
                  : 'Export derzeit nicht möglich'}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap justify-end gap-2 border-t border-stone-200 pt-2">
            {onGenerateWithoutPdfa && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!canGenerate || generating}
                onClick={onGenerateWithoutPdfa}
              >
                Ohne PDF/A-Prüfung …
              </Button>
            )}
            <Button
              id="invoice-generate-zugferd"
              name="invoice-generate-zugferd"
              type="button"
              size="sm"
              disabled={!canGenerate || generating}
              onClick={onGenerate}
            >
              <Download />
              {generating
                ? 'Rechnung wird erstellt …'
                : 'ZUGFeRD herunterladen'}
            </Button>
          </div>
        </div>
      </div>
      {reviewItems.length > 0 && (
        <section
          aria-label="Prüfcheckliste"
          className="border-b border-stone-300 bg-white px-4 py-2"
        >
          <h2 className="text-sm font-semibold">Prüfpunkte</h2>
          <ul className="mt-1 max-h-24 space-y-0.5 overflow-y-auto pr-1">
            {reviewItems.map((issue) => {
              const priorReview = completedReviews.get(issue.path)
              const activeIssue = reviewQueue.find(
                (current) => current.path === issue.path,
              )
              const completed = Boolean(
                priorReview &&
                (!activeIssue ||
                  (!issue.path.startsWith('payment.conditions.') &&
                    issue.path !== 'payment.terms' &&
                    issue.path !== 'dueDate' &&
                    activeIssue.message === priorReview.message &&
                    reviewFieldFingerprint(draft, issue.path) ===
                      priorReview.fingerprint)),
              )
              return (
                <li key={issue.path}>
                  <button
                    id={`review-${fieldId(issue.path)}`}
                    name={`review-${fieldId(issue.path)}`}
                    type="button"
                    className="flex w-full items-start gap-2 py-1 text-left text-xs text-stone-700 hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-stone-600"
                    aria-label={`${reviewTarget(issue.path)}: ${issue.message}${completed ? ', erledigt' : ''}`}
                    onClick={() => focusReview(issue.path)}
                  >
                    {completed ? (
                      <Check
                        className="mt-0.5 size-3.5 shrink-0 text-green-700"
                        aria-hidden="true"
                      />
                    ) : (
                      <Square
                        className="mt-0.5 size-3.5 shrink-0 text-amber-700"
                        aria-hidden="true"
                      />
                    )}
                    <span
                      className={`min-w-0 ${completed ? 'text-stone-500 line-through' : ''}`}
                    >
                      <span className="font-medium">
                        {reviewTarget(issue.path)}
                      </span>
                      <span
                        className={`ml-2 ${completed ? '' : issue.severity === 'error' ? 'text-red-700' : 'text-stone-500'}`}
                      >
                        {completed
                          ? 'Erledigt'
                          : issue.severity === 'error'
                            ? issue.message
                            : 'Prüfen'}
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </>
  )
}
