import { effectiveInvoiceLines, validateInvoiceDraft } from '@app/invoice-core'
import type {
  DraftField,
  DraftValidationIssue,
  InvoiceDraft,
} from '@app/invoice-core'

export type ReviewIssue = DraftValidationIssue & { priority: number }

export function fieldNeedsReview(
  path: string,
  field: DraftField<unknown>,
): boolean {
  return (
    Boolean(field.competingEvidence) ||
    Boolean(field.reviewRequired) ||
    (path.startsWith('lines.') &&
      /\.(?:quantity|unitCode|priceBasisQuantity)$/.test(path) &&
      Boolean(field.latestEvidenceMissing)) ||
    ((path.startsWith('vatBreakdown.') ||
      /^(?:net|tax|gross)TotalMinor$/.test(path)) &&
      Boolean(field.latestEvidenceMissing)) ||
    (path.startsWith('lines.') &&
      path.endsWith('.unitCode') &&
      field.status === 'missing' &&
      field.value !== undefined) ||
    field.status === 'uncertain' ||
    field.status === 'extracted' ||
    field.status === 'profile-suggested'
  )
}

function uncertainFields(value: unknown, path = ''): Array<ReviewIssue> {
  if (!value || typeof value !== 'object') return []
  if ('status' in value) {
    const field = value as DraftField<unknown>
    return fieldNeedsReview(path, field)
      ? [
          {
            path,
            message: field.latestEvidenceMissing
              ? 'PDF-Angabe fehlt bei erneuter Erkennung'
              : field.reviewRequired
                ? 'Angabe nach Änderung des Empfängers erneut prüfen'
                : field.competingEvidence
                  ? 'Neue PDF-Angabe muss geprüft werden'
                  : field.status === 'missing'
                    ? 'Vorgeschlagene Einheit muss geprüft werden'
                    : field.status === 'profile-suggested'
                      ? field.origin === 'settings-default'
                        ? path === 'issueDate'
                          ? 'Lokales Datum ist ein Vorschlag und muss geprüft werden'
                          : 'Standardvorschlag aus Einstellungen muss geprüft werden'
                        : 'Wert aus Einstellungen muss geprüft werden'
                      : field.status === 'extracted'
                        ? 'Erkannter Wert muss bestätigt oder bearbeitet werden'
                        : 'Erkannter Wert muss geprüft werden',
            severity: 'warning',
            priority: 1,
          },
        ]
      : []
  }
  return Object.entries(value).flatMap(([key, child]) =>
    uncertainFields(child, path ? `${path}.${key}` : key),
  )
}

export function buildReviewQueue(draft: InvoiceDraft): Array<ReviewIssue> {
  const visible = new Set(effectiveInvoiceLines(draft))
  const isVisible = (issue: ReviewIssue) => {
    const match = /^lines\.(\d+)\./.exec(issue.path)
    return !match || visible.has(draft.lines[Number(match[1])]!)
  }
  const issues = [
    ...validateInvoiceDraft(draft).map((issue) => ({
      ...issue,
      priority:
        issue.message === 'Pflichtangabe fehlt'
          ? 0
          : /summe|menge|umsatzsteuer/i.test(issue.message)
            ? 3
            : 2,
    })),
    ...uncertainFields(draft).filter(isVisible),
  ]
  const unique = new Map<string, ReviewIssue>()
  for (const issue of issues) {
    const existing = unique.get(issue.path)
    if (!existing || issue.priority < existing.priority)
      unique.set(issue.path, issue)
  }
  return [...unique.values()].sort((a, b) => a.priority - b.priority)
}
