import {
  invalidateExportReviews,
  mergePayableObservations,
  refreshPaymentConditions,
} from '@app/invoice-core'
import { createExtractionContext } from './context'
import { documentIdentity } from './document-identity'
import { extractPayableEvidence } from './payable-evidence'
import { extractDocumentCandidates } from './document-fields'
import { extractTableLines } from './line-items'
import { extractPaymentTerms } from './payment-terms'
import {
  emptyInvoiceCandidates,
  mergeEquivalentCandidates,
  rankCandidates,
} from './candidate-tools'
import { mapReconciledSummaryToDraft } from './draft'
import { proposePageCopies } from './page-copies'
import { extractSummaryCandidates } from './summary-fields'
import { reconcileSummary } from './summary-reconciliation'
import {
  createMockSemanticPlugin,
  createSemanticDocumentFromDraft,
  mergeSemanticResult,
  semanticExtractionResultSchema,
} from './semantic'
import type {
  ExtractedValue,
  ExtractionDiagnostic,
  ExtractionOptions,
  ExtractionRunResult,
  InvoiceExtractionCandidates,
} from './contracts'
import type { ExtractionContext } from './context'
import type { DocumentModel } from '@app/pdf-core'

const candidateFields: ReadonlyArray<
  Exclude<keyof InvoiceExtractionCandidates, 'bics'>
> = [
  'ibans',
  'vatIds',
  'dates',
  'deliveryDates',
  'currencies',
  'invoiceNumbers',
  'dueDates',
  'netTotals',
  'taxTotals',
  'grossTotals',
  'paymentTerms',
  'sellerBlocks',
  'buyerBlocks',
  'lines',
  'amounts',
  'taxRates',
  'vatRows',
]

/** Merge physical occurrences and rank alternatives before draft reconciliation. */
function normalizeCandidates(candidates: InvoiceExtractionCandidates): void {
  for (const field of candidateFields) {
    if (field === 'vatRows') continue
    if (field === 'lines') {
      candidates.lines = mergeEquivalentCandidates(
        field,
        candidates.lines,
        '',
      ) as typeof candidates.lines
      continue
    }
    const merged = mergeEquivalentCandidates(field, candidates[field], '')
    const ranked = rankCandidates(merged, undefined)
    if (field === 'paymentTerms')
      ranked.sort((a, b) => {
        if (typeof a.value !== 'string' || typeof b.value !== 'string') return 0
        if (
          a.page !== b.page ||
          !a.sourceItemIds.some((id) => b.sourceItemIds.includes(id))
        )
          return 0
        if (a.value.includes(b.value) && a.value !== b.value) return -1
        if (b.value.includes(a.value) && a.value !== b.value) return 1
        return 0
      })
    candidates[field] = ranked as never
  }
}

export async function runInvoiceExtraction(
  input: ExtractionContext | DocumentModel,
  options: ExtractionOptions = {},
): Promise<ExtractionRunResult> {
  // Establish identity before consulting any previous review state.
  const context = 'document' in input ? input : createExtractionContext(input)
  const identity = await documentIdentity(context.document)
  const existingDraft =
    identity && options.existingDraft?.documentIdentity === identity
      ? options.existingDraft
      : undefined
  const diagnostics: Array<ExtractionDiagnostic> = []
  const candidates = emptyInvoiceCandidates()
  const append = (
    fields: Partial<InvoiceExtractionCandidates>,
    pluginId: string,
  ) => {
    if (fields.bics?.length)
      (candidates.bics ??= []).push(
        ...fields.bics.map((item) => ({
          ...item,
          provenance: item.provenance ?? { source: 'pdf-text', pluginId },
        })),
      )
    for (const field of candidateFields) {
      const values = fields[field] as Array<ExtractedValue<unknown>> | undefined
      if (values?.length)
        (candidates[field] as Array<ExtractedValue<unknown>>).push(
          ...values.map((item) => ({
            ...item,
            provenance: item.provenance ?? { source: 'pdf-text', pluginId },
          })),
        )
    }
  }

  // Collect raw evidence and attach its producing plugin before merging.
  append(
    extractDocumentCandidates(
      context,
      options.invoiceNumberPatterns
        ? { invoiceNumberPatterns: options.invoiceNumberPatterns }
        : {},
    ),
    'document-fields',
  )
  const bics = mergeEquivalentCandidates('bics', candidates.bics ?? [], '')
  candidates.bics = rankCandidates(bics, undefined) as NonNullable<
    InvoiceExtractionCandidates['bics']
  >
  const { amounts, netTotals, grossTotals, taxRates, taxTotals, vatRows } =
    extractSummaryCandidates(context)
  append({ amounts, netTotals, grossTotals }, 'labelled-totals')
  append({ taxRates, taxTotals, vatRows }, 'vat')
  candidates.paymentTerms = extractPaymentTerms(context).map((item) => ({
    ...item,
    provenance: item.provenance ?? {
      source: 'pdf-text',
      pluginId: 'payment-terms',
    },
  }))
  candidates.lines = extractTableLines(context, options.lineItems).map(
    (item) => ({
      ...item,
      provenance: (item as ExtractedValue<unknown>).provenance ?? {
        source: 'pdf-text',
        pluginId: 'line-items',
      },
    }),
  )

  normalizeCandidates(candidates)

  // Page-copy evidence must exist before VAT rows are deduplicated. The
  // provisional draft supplies the line occurrences used for copy detection.
  // This provisional reconciliation never replaces the raw VAT candidates.
  const provisionalDraft = mapReconciledSummaryToDraft(
    reconcileSummary(candidates),
    existingDraft,
    Boolean(existingDraft?.documentIdentity === identity),
  )
  const copies = proposePageCopies(context, provisionalDraft, existingDraft)
  candidates.vatRows = candidates.vatRows.map((row) => {
    const copy = copies.find((proposal) => proposal.copyPage === row.page)
    return copy
      ? {
          ...row,
          pageCopy: {
            originalPage: copy.originalPage,
            decision: copy.decision,
          },
        }
      : row
  })

  // Reconcile summary evidence only after copy decisions have annotated VAT rows.
  const reconciled = reconcileSummary(candidates)
  Object.assign(candidates, reconciled.candidates)
  diagnostics.push(...reconciled.diagnostics)

  // Reviewer decisions take precedence over extraction once, before semantic enrichment.
  // Preserve the public mapper's reconciliation pass for draft mapping.
  // Its diagnostics were historically not emitted by that mapper.
  const mappingSummary = reconcileSummary(candidates)
  let draft = mapReconciledSummaryToDraft(
    mappingSummary,
    existingDraft,
    Boolean(existingDraft?.documentIdentity === identity),
  )
  if (identity) draft.documentIdentity = identity
  if (identity && context.document.sourcePdf && identity.startsWith('sha256:'))
    draft.sourcePdfIdentity = identity
  const knownSamePdf = Boolean(
    identity &&
    draft.sourcePdfIdentity &&
    existingDraft?.sourcePdfIdentity === identity,
  )
  const observations = extractPayableEvidence(context)
  draft.payment.latestPayableObservations = observations
  draft.payment.payableObservations = mergePayableObservations(
    knownSamePdf ? (existingDraft?.payment.payableObservations ?? []) : [],
    observations,
  )
  if (knownSamePdf && existingDraft) {
    if (existingDraft.payment.printedPayable)
      draft.payment.printedPayable = existingDraft.payment.printedPayable
    if (existingDraft.payment.reviewBinding)
      draft.payment.reviewBinding = existingDraft.payment.reviewBinding
    if (existingDraft.zeroVatReviewBinding)
      draft.zeroVatReviewBinding = existingDraft.zeroVatReviewBinding
  }
  for (const line of candidates.lines) {
    if (line.value.hasPriceBasis && line.value.unitPriceMinor === undefined)
      diagnostics.push({
        code: 'line-price-unresolved',
        message: 'Preis einer Position konnte nicht eindeutig erkannt werden.',
        pluginId: 'line-items',
      })
    if (line.value.hasAmbiguousCells)
      diagnostics.push({
        code: 'line-cells-ambiguous',
        message: 'Spaltenzuordnung einer Position muss geprüft werden.',
        pluginId: 'line-items',
      })
    if (line.value.hasPriceBasis && line.value.priceBasisQuantity === undefined)
      diagnostics.push({
        code: 'line-price-basis-unresolved',
        message:
          'Preiseinheit einer Position konnte nicht eindeutig erkannt werden.',
        pluginId: 'line-items',
      })
  }
  if (copies.length) draft.duplicatePageProposals = copies
  // The semantic plug-in receives both the reviewed draft and an independently
  // reconciled deterministic view; diagnostics remain on the run result.
  const sourceDocument = context.document
  const semanticDocument = createSemanticDocumentFromDraft(
    sourceDocument,
    mapReconciledSummaryToDraft(reconcileSummary(candidates)),
  )
  const semanticContext = {
    ...context,
    phase: 'semantic' as const,
    semantic: { document: semanticDocument, draft, sourceDocument },
  }
  try {
    const result = await createMockSemanticPlugin().run(semanticContext, {})
    if (result.semanticResult !== undefined) {
      const semantic = semanticExtractionResultSchema.parse(
        result.semanticResult,
      )
      draft = mergeSemanticResult(
        draft,
        semantic,
        semanticDocument,
        sourceDocument,
      )
    }
  } catch (error) {
    diagnostics.push({
      code: 'semantic-extraction-failed',
      message:
        error instanceof Error ? error.message : 'Semantic extraction failed.',
      pluginId: 'mock-semantic',
    })
  }
  // Bind reviews to the final, enriched state, never the provisional draft.
  draft = invalidateExportReviews(
    refreshPaymentConditions(draft, existingDraft),
  )
  return { candidates, diagnostics, draft }
}
