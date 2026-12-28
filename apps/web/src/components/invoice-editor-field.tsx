import { AlertCircle, CheckCircle2, Circle, Info } from 'lucide-react'
import { formatMoney } from '@app/invoice-core'
import { UnitCodeControl } from './unit-code-control'
import type { DraftField, ExtractionStatus } from '@app/invoice-core'
import type { BulkConfirmSection } from './invoice-editor-bulk-confirm'
import type { BulkConfirmationControl } from './invoice-editor-types'
import { fieldNeedsReview } from '@/lib/review'
import { Button } from '@/components/ui/button'
import { DecimalInput } from '@/components/decimal-input'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'

type FieldControl = {
  kind: 'unit-code'
}

type FieldProps = {
  path: string
  label: string
  field: DraftField<string | number>
  onChange: (value: string) => void
  onConfirm?: () => void
  onChooseAlternative?: (index: number) => void
  onSelect: (path: string, field: DraftField<string | number>) => void
  selected: boolean
  invalid: boolean
  numeric?: boolean
  decimal?: boolean
  multiline?: boolean
  inline?: boolean
  percentage?: boolean
  compact?: boolean
  issue?: string | undefined
  control?: FieldControl
}

export const fieldId = (path: string) => `invoice-${path.replaceAll('.', '-')}`

const statusLabels: Record<ExtractionStatus, string> = {
  extracted: 'erkannt',
  uncertain: 'prüfen',
  'profile-suggested': 'prüfen',
  'user-confirmed': 'bestätigt',
  'user-edited': 'bearbeitet',
  missing: 'nicht erkannt',
}

const statusDescriptions: Record<ExtractionStatus, string> = {
  extracted: 'erkannt, aber noch nicht bestätigt',
  uncertain: 'unsicher und zu prüfen',
  'profile-suggested': 'vorgeschlagen und zu prüfen',
  'user-confirmed': 'bestätigt',
  'user-edited': 'manuell bearbeitet',
  missing: 'nicht erkannt',
}

export function Field({
  path,
  label,
  field,
  onChange,
  onConfirm,
  onChooseAlternative,
  onSelect,
  selected,
  invalid,
  numeric,
  decimal,
  multiline,
  inline,
  percentage,
  compact,
  issue,
  control,
}: FieldProps) {
  const id = fieldId(path)
  const value =
    field.value === undefined
      ? ''
      : numeric
        ? formatMinorInput(field.value)
        : percentage
          ? trimDecimal(Number(field.value) / 100)
          : String(field.value)
  const decimalInput = numeric || decimal || percentage
  const common = {
    id,
    name: id,
    value,
    onFocus: () => onSelect(path, field),
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => onChange(event.target.value),
    'aria-label': label,
    'aria-invalid': invalid || undefined,
    'aria-describedby': issue ? `${id}-issue` : undefined,
  }
  const needsReview = fieldNeedsReview(path, field)
  const confirmText = field.competingEvidence
    ? 'Aktuellen Wert trotz PDF bestätigen'
    : 'Bestätigen'
  const confirmContext = path.startsWith('seller.')
    ? 'Rechnungssteller'
    : path.startsWith('buyer.')
      ? 'Rechnungsempfänger'
      : path.startsWith('lines.')
        ? 'Rechnungspositionen'
        : path.startsWith('vatBreakdown.')
          ? 'Umsatzsteueraufschlüsselung'
          : undefined
  const className = `${multiline ? 'min-h-16 ' : ''}${compact ? 'max-w-72 ' : ''}bg-white ${
    selected ? 'ring-2 ring-stone-600' : ''
  } ${needsReview ? 'border-amber-600' : ''}`
  const confidence = field.confidence
    ? ({ high: 'hoch', medium: 'mittel', low: 'niedrig' } as const)[
        field.confidence
      ]
    : undefined
  const method =
    field.extractionMethod === 'user'
      ? 'Manuell korrigiert'
      : field.extractionMethod === 'semantic'
        ? 'Semantisch erkannt'
        : field.extractionMethod === 'deterministic'
          ? 'Deterministisch erkannt'
          : undefined
  const sourcePage =
    field.source &&
    `Seite ${field.source.page}${field.source.sourceText ? ` · ${field.source.sourceText}` : ''}`
  const details = [
    method,
    confidence && `Sicherheit: ${confidence}`,
    field.source?.provenance?.description === 'contextual-net'
      ? 'Einordnung anhand der Steuerzeilen und des Endbetrags'
      : field.source?.provenance?.description === 'single-row-tax-total'
        ? 'Gesamtsteuer aus einer gedruckten Steuerzeile vorgeschlagen; Netto und Brutto stimmen überein'
        : undefined,
    sourcePage,
  ]
    .filter(Boolean)
    .join(' · ')
  const shortDetails = [
    method === 'Manuell korrigiert'
      ? 'Korrigiert'
      : method === 'Semantisch erkannt'
        ? 'Semantisch'
        : method
          ? 'Erkannt'
          : undefined,
    confidence === 'hoch'
      ? 'Sicher'
      : confidence === 'niedrig'
        ? 'Unsicher'
        : undefined,
  ]
    .filter(Boolean)
    .join(' · ')
  const settingsOrigin =
    field.origin === 'settings-default' || field.origin === 'settings-profile'
  const originLabel = settingsOrigin
    ? field.origin === 'settings-default' && path === 'issueDate'
      ? 'Lokales Datum'
      : 'Einstellungen'
    : undefined
  const provenanceDetails =
    field.origin === 'settings-default'
      ? `Ursprünglicher Vorschlag: ${path === 'issueDate' ? 'lokales Datum bei Erkennung' : 'Standardwert aus Einstellungen'}; nicht aus PDF übernommen. Status: ${statusDescriptions[field.status]}.`
      : field.origin === 'settings-profile'
        ? `Vorschlag aus Einstellungen zum Rechnungsstellerprofil; nicht aus PDF übernommen. Status: ${statusDescriptions[field.status]}.`
        : undefined
  const tooltipDetails = [provenanceDetails, details]
    .filter(Boolean)
    .join(' · ')
  const statusIcon = needsReview ? (
    <AlertCircle className="size-3.5 text-amber-700" aria-hidden="true" />
  ) : field.status === 'missing' ? (
    <Circle className="size-3.5 text-stone-400" aria-hidden="true" />
  ) : (
    <CheckCircle2 className="size-3.5 text-green-700" aria-hidden="true" />
  )
  return (
    <div
      data-invoice-field=""
      className={`grid min-w-0 self-start gap-1 text-xs font-medium text-stone-700 ${inline ? 'grid-cols-[minmax(8rem,0.9fr)_minmax(0,1.5fr)] items-center gap-x-3' : ''}`}
    >
      <label htmlFor={id}>{label}</label>
      <span className="grid min-w-0 gap-1">
        {control?.kind === 'unit-code' ? (
          <UnitCodeControl
            id={id}
            name={id}
            label={label}
            value={value}
            onChange={onChange}
            onFocus={() => onSelect(path, field)}
            invalid={invalid}
            describedBy={issue ? `${id}-issue` : undefined}
            selected={selected}
            needsReview={needsReview}
          />
        ) : multiline ? (
          <Textarea {...common} className={className} />
        ) : decimalInput ? (
          <DecimalInput
            {...common}
            inputMode="decimal"
            step={numeric ? '0.01' : decimal ? 'any' : undefined}
            className={className}
          />
        ) : (
          <Input
            {...common}
            type={/(?:Date|dueDate)$/.test(path) ? 'date' : 'text'}
            className={className}
          />
        )}
        {field.alternatives && field.alternatives.length > 0 && (
          <select
            id={`${id}-alternatives`}
            name={`${id}-alternatives`}
            aria-label={`${label} – weitere erkannte ${numeric ? 'Beträge' : 'Werte'}`}
            className="h-8 w-full max-w-72 min-w-0 rounded-md border border-stone-300 bg-white px-2 text-xs font-normal text-stone-700"
            value=""
            onChange={(event) =>
              onChooseAlternative?.(Number(event.currentTarget.value))
            }
          >
            <option value="">Anderen erkannten Wert übernehmen …</option>
            {field.alternatives.map((alternative, index) => (
              <option key={`${alternative.value}-${index}`} value={index}>
                {numeric
                  ? formatMoney(Number(alternative.value))
                  : String(alternative.value)}
                {alternative.label ? ` · ${alternative.label}` : ''}
              </option>
            ))}
          </select>
        )}
        <span className="flex min-h-7 items-center justify-between gap-2 font-normal text-stone-500">
          <span className="flex min-w-0 items-center gap-1">
            {statusIcon}
            {field.status === 'missing' && !settingsOrigin && (
              <span>Nicht erkannt</span>
            )}
            {originLabel && (
              <span>
                {originLabel} · {statusLabels[field.status]}
              </span>
            )}
            {tooltipDetails && (
              <span className="inline-flex items-center gap-1">
                {shortDetails && <span>{shortDetails}</span>}
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        id={`${id}-details`}
                        name={`${id}-details`}
                        type="button"
                        className="text-stone-500 hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-stone-600"
                        aria-label={`Details zu ${label}: ${tooltipDetails}`}
                        onClick={(event) => event.preventDefault()}
                      >
                        <Info className="size-3.5" aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{tooltipDetails}</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </span>
            )}
          </span>
          {needsReview && (
            <Button
              id={`${id}-confirm`}
              name={`${id}-confirm`}
              type="button"
              aria-label={`${confirmText}: ${label}${confirmContext ? ` (${confirmContext})` : ''}`}
              size="xs"
              variant="outline"
              className="shrink-0"
              onClick={(event) => {
                event.preventDefault()
                onConfirm?.()
              }}
            >
              {confirmText}
            </Button>
          )}
        </span>
        {field.competingEvidence &&
          [
            ...(field.competingEvidenceHistory ?? []),
            field.competingEvidence,
          ].map((evidence, index) => (
            <span className="font-normal text-amber-800" key={index}>
              Neue PDF-Angabe: {String(evidence.value)}
              {evidence.source && (
                <button
                  id={`${id}-new-evidence-${index}`}
                  name={`${id}-new-evidence-${index}`}
                  type="button"
                  className="ml-2 underline"
                  onClick={() => {
                    if (evidence.source)
                      onSelect(path, { ...field, source: evidence.source })
                  }}
                >
                  PDF-Stelle anzeigen
                </button>
              )}
            </span>
          ))}
        {issue && (
          <span className="font-normal text-red-700" id={`${id}-issue`}>
            {issue}
          </span>
        )}
      </span>
    </div>
  )
}

export function trimDecimal(value: number) {
  return new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 }).format(
    value,
  )
}

function formatMinorInput(value: string | number): string {
  const minor = Number(value)
  if (!Number.isSafeInteger(minor)) return String(value)
  const amount = BigInt(minor)
  const absolute = amount < 0n ? -amount : amount
  return `${amount < 0n ? '-' : ''}${absolute / 100n}.${(absolute % 100n)
    .toString()
    .padStart(2, '0')}`
}

export function Section({
  title,
  children,
  columns = 2,
  bulkConfirm,
}: {
  title: string
  children: React.ReactNode
  columns?: 1 | 2
  bulkConfirm?: BulkConfirmationControl
}) {
  return (
    <section className="border-b border-stone-200 px-4 py-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-900">{title}</h2>
        {bulkConfirm && <BulkConfirmButton title={title} {...bulkConfirm} />}
      </div>
      <div
        className={`grid gap-3 ${columns === 2 ? 'sm:grid-cols-2' : 'grid-cols-1'}`}
      >
        {children}
      </div>
    </section>
  )
}

export function BulkConfirmButton({
  title,
  section,
  lineIndex,
  eligibleCount,
  onConfirm,
}: {
  title: string
  section: BulkConfirmSection
  lineIndex?: number
  eligibleCount: number
  onConfirm: () => void
}) {
  if (eligibleCount < 1) return null

  const text =
    eligibleCount === 1
      ? '1 prüfbares Feld bestätigen'
      : `${eligibleCount} prüfbare Felder bestätigen`
  const id =
    section === 'lines' && lineIndex !== undefined
      ? `invoice-lines-${lineIndex}-bulk-confirm`
      : `invoice-${section}-bulk-confirm`
  return (
    <Button
      id={id}
      name={id}
      type="button"
      size="sm"
      variant="outline"
      aria-label={`Prüfbare Felder in ${title} bestätigen: ${eligibleCount}`}
      onClick={onConfirm}
    >
      {text}
    </Button>
  )
}
