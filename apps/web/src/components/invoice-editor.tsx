import { useEffect, useRef, useState } from 'react'
import {
  confirmDraftField,
  editDraftField,
  invalidateDerivedDueDate,
  invalidateExportReviews,
  parsePaymentConditions,
  paymentAnchorIssue,
  refreshPaymentConditions,
  reviewedInvoiceDate,
  synchronizePaymentInvoiceDate,
  validateInvoiceDraft,
} from '@app/invoice-core'
import { Field, Section } from './invoice-editor-field'
import { useInvoiceBulkConfirmation } from './invoice-editor-bulk-confirm-state'
import { money } from './invoice-editor-numbers'
import { draftFieldLocation, remapInvoiceLinePath } from './invoice-editor-path'
import { InvoiceReview, reviewFieldFingerprint } from './invoice-editor-review'
import { InvoiceParties } from './invoice-editor-parties'
import { InvoiceLines } from './invoice-editor-lines'
import { InvoiceTotals } from './invoice-editor-totals'
import { InvoicePayment } from './invoice-editor-payment'
import type {
  CompletedReview,
  InvoiceExportAlert,
} from './invoice-editor-review'
import type {
  SellerProfileSaveOutcome,
  SellerProfileSaveRequest,
} from './invoice-editor-parties'
import type { PdfViewerController } from '@/lib/pdf-source'
import type { DraftField, InvoiceDraft, SellerProfile } from '@app/invoice-core'
import { Button } from '@/components/ui/button'
import { buildReviewQueue } from '@/lib/review'

type Props = {
  draft: InvoiceDraft
  onChange: (draft: InvoiceDraft) => void
  onUpdate?: (update: (draft: InvoiceDraft) => InvoiceDraft) => void
  sellerProfile?: SellerProfile
  exportAlert?: InvoiceExportAlert | null
  onSaveSellerProfile?: (
    request: SellerProfileSaveRequest,
  ) => SellerProfileSaveOutcome | Promise<SellerProfileSaveOutcome>
  viewerController?: PdfViewerController | null
  canGenerate?: boolean
  generating?: boolean
  onGenerate?: () => void
}

const text = (value: string) => value
const emptyDate = (value: string | undefined) =>
  value === undefined || value === ''

export function InvoiceEditor({
  draft,
  onChange,
  onUpdate,
  sellerProfile = {},
  exportAlert,
  onSaveSellerProfile,
  viewerController,
  canGenerate = false,
  generating = false,
  onGenerate,
}: Props) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [completedReviews, setCompletedReviews] = useState<
    Map<string, CompletedReview>
  >(() => new Map())
  const previousLines = useRef(draft.lines)
  useEffect(() => {
    const previous = previousLines.current
    previousLines.current = draft.lines
    if (previous === draft.lines) return
    setSelectedPath((path) =>
      path ? remapInvoiceLinePath(path, previous, draft.lines) : null,
    )
    setCompletedReviews((completed) => {
      const next = new Map<string, CompletedReview>()
      for (const issue of completed.values()) {
        const path = remapInvoiceLinePath(issue.path, previous, draft.lines)
        if (path) next.set(path, { ...issue, path })
      }
      return next
    })
  }, [draft.lines])
  const applyUpdate = (change: (current: InvoiceDraft) => InvoiceDraft) => {
    if (onUpdate)
      onUpdate((current) => invalidateExportReviews(change(current)))
    else onChange(invalidateExportReviews(change(draft)))
  }
  const update = (
    path: string,
    value: string,
    numeric = false,
    percentage = false,
  ) => {
    const trimmed = value.trim()
    const decimalValue = trimmed ? Number(value.replace(',', '.')) : undefined
    const monetaryValue = numeric ? money(value) : undefined
    if (numeric && trimmed && monetaryValue === undefined) return
    if (
      !numeric &&
      (percentage ||
        /(?:quantity|priceBasisQuantity|vatRateBasisPoints)$/i.test(path)) &&
      trimmed &&
      (decimalValue === undefined || !Number.isFinite(decimalValue))
    )
      return
    const parsed = numeric
      ? monetaryValue
      : percentage
        ? decimalValue === undefined || !Number.isFinite(decimalValue)
          ? undefined
          : Math.round(decimalValue * 100)
        : /(?:quantity|priceBasisQuantity|vatRateBasisPoints)$/i.test(path)
          ? decimalValue !== undefined && Number.isFinite(decimalValue)
            ? decimalValue
            : undefined
          : text(value)
    applyUpdate((current) => {
      const next = structuredClone(current)
      const location = draftFieldLocation(next, path)
      if (!location) return current
      const { target, key } = location
      target[key] = editDraftField(
        (target[key] as
          DraftField<string | number | undefined> | undefined) ?? {
          status: 'missing',
        },
        parsed,
      )
      if (path === 'dueDate') delete next.payment.derivedDueDate
      if (path === 'payment.terms' && current.payment.terms.value !== parsed)
        return refreshPaymentConditions(next, current)
      if (parsed === undefined && next.payment.conditions) {
        const amountKey = path.slice('payment.conditions.'.length)
        if (
          path.startsWith('payment.conditions.') &&
          (amountKey === 'discountAmountMinor' ||
            amountKey === 'discountedPayableAmountMinor' ||
            amountKey === 'netPayableAmountMinor') &&
          parsePaymentConditions(next.payment.terms.value ?? '')?.[
            amountKey
          ] === undefined
        ) {
          delete next.payment.conditions[amountKey]
          if (!Object.keys(next.payment.conditions).length)
            delete next.payment.conditions
        }
      }
      return invalidateDerivedDueDate(
        path === 'issueDate'
          ? synchronizePaymentInvoiceDate(next, current)
          : next,
      )
    })
  }
  const confirm = (path: string) => {
    applyUpdate((current) => {
      const clause =
        path === 'payment.conditions.discount'
          ? current.payment.conditions?.discount?.value
          : path === 'payment.conditions.net'
            ? current.payment.conditions?.net?.value
            : undefined
      if (paymentAnchorIssue(clause, reviewedInvoiceDate(current.issueDate)))
        return current
      const next = structuredClone(current)
      const location = draftFieldLocation(next, path)
      if (!location || !location.target[location.key]) return current
      const { target, key } = location
      target[key] = confirmDraftField(target[key] as DraftField<unknown>)
      return path === 'issueDate'
        ? invalidateDerivedDueDate(synchronizePaymentInvoiceDate(next, current))
        : next
    })
  }
  const copyInvoiceDate = (target: 'deliveryDate' | 'dueDate') =>
    applyUpdate((current) => {
      if (!emptyDate(current[target].value)) return current
      const issueDate = reviewedInvoiceDate(current.issueDate)
      if (!issueDate) return current
      const next = structuredClone(current)
      next[target] = editDraftField(next[target], issueDate)
      if (target === 'dueDate') delete next.payment.derivedDueDate
      return next
    })
  const invoiceDateReviewed = Boolean(reviewedInvoiceDate(draft.issueDate))
  const dateCopyAvailability = (target: 'deliveryDate' | 'dueDate') => {
    const reasons = [
      !invoiceDateReviewed &&
        'Rechnungsdatum muss gültig, bestätigt und ohne PDF-Widerspruch sein.',
      !emptyDate(draft[target].value) &&
        'Feld zuerst leeren; vorhandene Werte werden nicht überschrieben.',
    ].filter(Boolean)
    return {
      canCopy: reasons.length === 0,
      reason: reasons.join(' '),
    }
  }
  const completeReview = (path: string) => {
    const clause =
      path === 'payment.conditions.discount'
        ? draft.payment.conditions?.discount?.value
        : path === 'payment.conditions.net'
          ? draft.payment.conditions?.net?.value
          : undefined
    if (paymentAnchorIssue(clause, reviewedInvoiceDate(draft.issueDate))) return
    const issue = reviewQueue.find((item) => item.path === path)
    if (issue) {
      setCompletedReviews((current) =>
        new Map(current).set(path, {
          ...issue,
          fingerprint: reviewFieldFingerprint(draft, path),
        }),
      )
    }
    confirm(path)
  }
  const chooseAlternative = (path: string, index: number) => {
    const location = draftFieldLocation(draft, path)
    if (!location) return
    const { target, key } = location
    const field = target[key] as DraftField<string | number> | undefined
    const alternative = field?.alternatives?.[index]
    if (!alternative) return
    if (alternative.source) {
      viewerController?.highlightSources([alternative.source])
      viewerController?.scrollToSource(alternative.source)
    }
    applyUpdate((current) => {
      const next = structuredClone(current)
      const nextLocation = draftFieldLocation(next, path)
      if (!nextLocation || !nextLocation.target[nextLocation.key])
        return current
      const nextTarget = nextLocation.target
      const currentField = nextTarget[key] as DraftField<string | number>
      nextTarget[key] = editDraftField(
        {
          ...currentField,
          ...(alternative.source ? { source: alternative.source } : {}),
          extractedValue: alternative.value,
        },
        alternative.value,
      )
      return path === 'payment.terms'
        ? refreshPaymentConditions(next, current)
        : path === 'issueDate'
          ? invalidateDerivedDueDate(
              synchronizePaymentInvoiceDate(next, current),
            )
          : next
    })
  }
  const issues = validateInvoiceDraft(draft)
  const reviewQueue = buildReviewQueue(draft)
  const getBulkConfirmationControl = useInvoiceBulkConfirmation({
    draft,
    reviewQueue,
    validationIssues: issues,
    applyUpdate,
    setCompletedReviews,
  })
  const reviewItems = [
    ...reviewQueue,
    ...[...completedReviews.values()].filter(
      (item) => !reviewQueue.some((current) => current.path === item.path),
    ),
  ]
  const invalidPaths = new Set(
    issues
      .filter((issue) => issue.severity === 'error')
      .map((issue) => issue.path),
  )
  const issueMessages = new Map(
    issues
      .filter((issue) => issue.severity === 'error')
      .map((issue) => [issue.path, issue.message]),
  )
  const selectField = (path: string, field: DraftField<unknown>) => {
    setSelectedPath(path)
    if (!field.source) {
      viewerController?.clearHighlights()
      return
    }
    viewerController?.highlightSources([
      field.source,
      ...(field.source.fragments ?? []),
    ])
    viewerController?.scrollToSource(field.source)
  }
  const bind = (path: string, field: DraftField<string | number>) => ({
    path,
    field,
    onSelect: selectField,
    selected: selectedPath === path,
    invalid: invalidPaths.has(path),
    issue: issueMessages.get(path),
    onConfirm: () => completeReview(path),
  })
  const deliveryDateCopy = dateCopyAvailability('deliveryDate')
  const dueDateCopy = dateCopyAvailability('dueDate')

  return (
    <aside
      aria-label="Rechnungsdaten"
      className="h-full min-w-0 overflow-y-auto bg-stone-50"
    >
      <InvoiceReview
        {...{
          draft,
          reviewQueue,
          reviewItems,
          completedReviews,
          selectedPath,
          exportAlert: exportAlert ?? null,
          canGenerate,
          generating,
          onGenerate,
        }}
      />
      <Section
        title="Allgemein"
        bulkConfirm={getBulkConfirmationControl('general')}
      >
        <Field
          label="Rechnungsnummer"
          {...bind('number', draft.number)}
          onChange={(v) => update('number', v)}
        />
        <Field
          label="Rechnungsdatum"
          {...bind('issueDate', draft.issueDate)}
          onChange={(v) => update('issueDate', v)}
        />
        <div className="grid gap-2">
          <Field
            label="Liefer-/Leistungsdatum"
            {...bind('deliveryDate', draft.deliveryDate)}
            onChange={(v) => update('deliveryDate', v)}
          />
          <Button
            id="invoice-deliveryDate-copy-issue-date"
            name="invoice-deliveryDate-copy-issue-date"
            type="button"
            size="sm"
            variant="outline"
            aria-label="Rechnungsdatum übernehmen für Liefer-/Leistungsdatum"
            aria-disabled={!deliveryDateCopy.canCopy}
            aria-describedby={
              deliveryDateCopy.reason
                ? 'invoice-deliveryDate-copy-issue-date-hint'
                : undefined
            }
            className="justify-self-start whitespace-normal text-left aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            onClick={() => {
              if (deliveryDateCopy.canCopy) copyInvoiceDate('deliveryDate')
            }}
          >
            Rechnungsdatum übernehmen
          </Button>
          {deliveryDateCopy.reason && (
            <p
              id="invoice-deliveryDate-copy-issue-date-hint"
              className="text-xs font-normal text-stone-700"
            >
              {deliveryDateCopy.reason}
            </p>
          )}
        </div>
        <div className="grid gap-2">
          <Field
            label="Fällig am"
            {...bind('dueDate', draft.dueDate)}
            onChange={(v) => update('dueDate', v)}
          />
          <Button
            id="invoice-dueDate-copy-issue-date"
            name="invoice-dueDate-copy-issue-date"
            type="button"
            size="sm"
            variant="outline"
            aria-label="Rechnungsdatum übernehmen für Fällig am"
            aria-disabled={!dueDateCopy.canCopy}
            aria-describedby={
              dueDateCopy.reason
                ? 'invoice-dueDate-copy-issue-date-hint'
                : undefined
            }
            className="justify-self-start whitespace-normal text-left aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            onClick={() => {
              if (dueDateCopy.canCopy) copyInvoiceDate('dueDate')
            }}
          >
            Rechnungsdatum übernehmen
          </Button>
          {dueDateCopy.reason && (
            <p
              id="invoice-dueDate-copy-issue-date-hint"
              className="text-xs font-normal text-stone-700"
            >
              {dueDateCopy.reason}
            </p>
          )}
        </div>
        <Field
          label="Währung"
          {...bind('currency', draft.currency)}
          onChange={(v) => update('currency', v)}
        />
      </Section>
      <InvoiceParties
        {...{
          draft,
          sellerProfile,
          bind,
          update,
          applyUpdate,
          chooseAlternative,
          getBulkConfirmationControl,
          ...(onSaveSellerProfile ? { onSaveSellerProfile } : {}),
        }}
      />
      <InvoiceLines
        {...{
          draft,
          bind,
          update,
          applyUpdate,
          viewerController,
          getBulkConfirmationControl,
        }}
      />
      <InvoiceTotals
        {...{
          draft,
          bind,
          update,
          applyUpdate,
          chooseAlternative,
          getBulkConfirmationControl,
        }}
      />
      <InvoicePayment
        {...{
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
        }}
      />
    </aside>
  )
}
