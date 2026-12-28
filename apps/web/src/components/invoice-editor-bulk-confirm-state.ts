import { useEffect, useState } from 'react'
import {
  confirmDraftField,
  invalidateDerivedDueDate,
  invalidateExportReviews,
  lineOccurrence,
  synchronizePaymentInvoiceDate,
} from '@app/invoice-core'
import {
  bulkConfirmationCandidates,
  confirmBulkSection,
  createBulkConfirmationPlan,
  eligibleBulkConfirmationCount,
} from './invoice-editor-bulk-confirm'
import { remapInvoiceLinePath } from './invoice-editor-path'
import { reviewFieldFingerprint } from './invoice-editor-review'
import type { CompletedReview } from './invoice-editor-review'
import type {
  ApplyInvoiceUpdate,
  BulkConfirmationControl,
  GetBulkConfirmationControl,
} from './invoice-editor-types'
import type {
  BulkConfirmNonLineSection,
  BulkConfirmSection,
  BulkConfirmationPlan,
} from './invoice-editor-bulk-confirm'
import type { Dispatch, SetStateAction } from 'react'
import type { DraftValidationIssue, InvoiceDraft } from '@app/invoice-core'
import type { ReviewIssue } from '@/lib/review'

type PendingBulkReview = {
  sourceDraft: InvoiceDraft
  sourceLines: InvoiceDraft['lines']
  sourceLineFingerprints: Array<string>
  section: BulkConfirmSection
  path: string
  issue: ReviewIssue
  expectedFingerprint: string
  lineConfirmation: BulkLineConfirmation | null
}

type BulkLineConfirmation = {
  draftFingerprint: string
  lineFingerprints: Array<string>
  confirmedPaths: ReadonlyArray<string>
}

export function useInvoiceBulkConfirmation({
  draft,
  reviewQueue,
  validationIssues,
  applyUpdate,
  setCompletedReviews,
}: {
  draft: InvoiceDraft
  reviewQueue: ReadonlyArray<ReviewIssue>
  validationIssues: ReadonlyArray<DraftValidationIssue>
  applyUpdate: ApplyInvoiceUpdate
  setCompletedReviews: Dispatch<SetStateAction<Map<string, CompletedReview>>>
}) {
  const [pendingReviews, setPendingReviews] = useState<
    Array<PendingBulkReview>
  >([])

  useEffect(() => {
    const resolved = pendingReviews.filter(
      (pending) => pending.sourceDraft !== draft,
    )
    if (!resolved.length) return

    const completed = resolved.flatMap((pending) => {
      let path = remapInvoiceLinePath(
        pending.path,
        pending.sourceLines,
        draft.lines,
      )
      if (!path && pending.section === 'lines') {
        const index = /^lines\.(\d+)\./.exec(pending.path)?.[1]
        const fingerprint =
          index && pending.sourceLineFingerprints[Number(index)]
        const source = index && pending.sourceLines[Number(index)]
        const expectedLine =
          index && pending.lineConfirmation?.lineFingerprints[Number(index)]
        const unique =
          fingerprint &&
          source &&
          expectedLine &&
          !source.manualId &&
          !lineOccurrence(source) &&
          pending.sourceLineFingerprints.filter((item) => item === fingerprint)
            .length === 1 &&
          pending.lineConfirmation?.lineFingerprints.filter(
            (item) => item === expectedLine,
          ).length === 1
        if (
          unique &&
          pending.lineConfirmation?.confirmedPaths.includes(pending.path) &&
          pending.lineConfirmation.draftFingerprint === JSON.stringify(draft)
        )
          path = pending.path
      }
      if (
        !path ||
        (pending.section === 'lines' &&
          pending.sourceLines.some(
            (line, index) =>
              JSON.stringify(line) !== pending.sourceLineFingerprints[index],
          )) ||
        reviewFieldFingerprint(draft, path) !== pending.expectedFingerprint
      )
        return []
      return [
        {
          ...pending.issue,
          path,
          fingerprint: pending.expectedFingerprint,
        },
      ]
    })
    setPendingReviews((current) =>
      current.filter((item) => item.sourceDraft === draft),
    )
    if (completed.length)
      setCompletedReviews((current) => {
        const next = new Map(current)
        for (const issue of completed) next.set(issue.path, issue)
        return next
      })
  }, [draft, pendingReviews, setCompletedReviews])

  const confirmPlan = (plan: BulkConfirmationPlan) => {
    if (!plan.snapshots.length) return

    // Precompute evidence without mutating it during a replayable state update.
    // For unanchored lines, any other draft change prevents attribution.
    const expected =
      plan.section === 'lines' ? confirmBulkSection({ draft, plan }) : null
    const lineConfirmation: BulkLineConfirmation | null = expected
      ? {
          draftFingerprint: JSON.stringify(
            invalidateExportReviews(expected.draft),
          ),
          lineFingerprints: expected.draft.lines.map((line) =>
            JSON.stringify(line),
          ),
          confirmedPaths: expected.confirmedPaths,
        }
      : null
    const candidates =
      plan.section === 'lines'
        ? bulkConfirmationCandidates(draft, 'lines', plan.lineIndex)
        : bulkConfirmationCandidates(draft, plan.section)
    const pending = plan.snapshots.flatMap((snapshot) => {
      const candidate = candidates.find((item) => item.path === snapshot.path)
      const issue = reviewQueue.find((item) => item.path === snapshot.path)
      if (!candidate || !issue) return []
      return [
        {
          sourceDraft: draft,
          sourceLines: plan.sourceLines,
          sourceLineFingerprints: plan.sourceLineFingerprints,
          section: plan.section,
          path: snapshot.path,
          issue,
          expectedFingerprint: JSON.stringify(
            confirmDraftField(candidate.field),
          ),
          lineConfirmation,
        },
      ]
    })
    if (pending.length) setPendingReviews((current) => [...current, ...pending])

    applyUpdate((current) => {
      const result = confirmBulkSection({ draft: current, plan })
      if (!result.confirmedPaths.includes('issueDate')) return result.draft
      return invalidateDerivedDueDate(
        synchronizePaymentInvoiceDate(result.draft, current),
      )
    })
  }

  function getBulkConfirmationControl(
    section: 'lines',
    lineIndex: number,
  ): BulkConfirmationControl
  function getBulkConfirmationControl(
    section: BulkConfirmNonLineSection,
  ): BulkConfirmationControl
  function getBulkConfirmationControl(
    section: BulkConfirmSection,
    lineIndex?: number,
  ): BulkConfirmationControl {
    if (section === 'lines') {
      if (
        lineIndex === undefined ||
        !Number.isSafeInteger(lineIndex) ||
        lineIndex < 0 ||
        lineIndex >= draft.lines.length
      )
        return { section, eligibleCount: 0, onConfirm: () => {} }

      const target = {
        draft,
        section,
        lineIndex,
        validationIssues,
      }
      return {
        section,
        lineIndex,
        eligibleCount: eligibleBulkConfirmationCount(target),
        onConfirm: () => {
          const plan = createBulkConfirmationPlan(target)
          if (plan) confirmPlan(plan)
        },
      }
    }

    const target = {
      draft,
      section,
      validationIssues,
    }
    return {
      section,
      eligibleCount: eligibleBulkConfirmationCount(target),
      onConfirm: () => {
        const plan = createBulkConfirmationPlan(target)
        if (plan) confirmPlan(plan)
      },
    }
  }

  return getBulkConfirmationControl satisfies GetBulkConfirmationControl
}
