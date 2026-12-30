import {
  confirmDraftField,
  editDraftField,
  invalidateDerivedDueDate,
  parsePaymentConditions,
  paymentAnchorIssue,
  refreshPaymentConditions,
  reviewedInvoiceDate,
  synchronizePaymentInvoiceDate,
} from '@app/invoice-core'
import { money } from './invoice-editor-numbers'
import { draftFieldLocation } from './invoice-editor-path'
import type { DraftField, InvoiceDraft } from '@app/invoice-core'
import type { PdfViewerController } from '@/lib/pdf-source'

const text = (value: string) => value
const emptyDate = (value: string | undefined) =>
  value === undefined || value === ''

export function invoiceEditorTransitions({
  draft,
  applyUpdate,
  viewerController,
}: {
  draft: InvoiceDraft
  applyUpdate: (change: (draft: InvoiceDraft) => InvoiceDraft) => void
  viewerController?: PdfViewerController | null | undefined
}) {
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
  return { update, confirm, copyInvoiceDate, chooseAlternative }
}
