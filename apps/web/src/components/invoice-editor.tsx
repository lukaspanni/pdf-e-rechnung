import { useEffect, useRef, useState } from 'react'
import {
  invalidateExportReviews,
  paymentAnchorIssue,
  reviewedInvoiceDate,
  validateInvoiceDraft,
} from '@app/invoice-core'
import { Field, Section } from './invoice-editor-field'
import { useInvoiceBulkConfirmation } from './invoice-editor-bulk-confirm-state'
import { invoiceEditorTransitions } from './invoice-editor-transitions'
import { remapInvoiceLinePath } from './invoice-editor-path'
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
import type { RecipientDirectoryProps } from './recipient-directory'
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
  recipientDirectory?: RecipientDirectoryProps
}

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
  recipientDirectory,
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
  const { update, confirm, copyInvoiceDate, chooseAlternative } =
    invoiceEditorTransitions({ draft, applyUpdate, viewerController })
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
          recipientDirectory,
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
