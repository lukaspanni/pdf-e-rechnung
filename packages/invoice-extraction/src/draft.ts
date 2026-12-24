import {
  createInvoiceDraft,
  matchOccurrence,
  reconcileVatOccurrences,
  refreshPaymentConditions,
  tombstoneDisposition,
} from '@app/invoice-core'
import { reconcileSummary } from './summary-reconciliation'
import type { DraftField, InvoiceDraft } from '@app/invoice-core'
import type { ExtractedLine } from './line-items'
import type {
  ExtractedAmount,
  ExtractedValue,
  ExtractionRunResult,
  InvoiceExtractionCandidates,
} from './contracts'

function field<T>(item?: ExtractedValue<T>): DraftField<T> {
  return item
    ? {
        value: item.value,
        extractedValue: item.value,
        originalExtractedValue: item.value,
        extractionMethod: 'deterministic',
        confidence: item.certainty,
        status: item.certainty === 'high' ? 'extracted' : 'uncertain',
        source: {
          page: item.page,
          sourceText: item.sourceText,
          sourceItemIds: item.sourceItemIds,
          ...(item.textSegments ? { textSegments: item.textSegments } : {}),
          ...(item.boundingBox ? { boundingBox: item.boundingBox } : {}),
          ...(item.label ? { label: item.label } : {}),
          ...(item.provenance ? { provenance: item.provenance } : {}),
          ...(item.alternateLocations?.length
            ? { fragments: item.alternateLocations }
            : {}),
        },
      }
    : { status: 'missing' }
}

/** Keep other readings available to the reviewer with their own PDF evidence. */
function fieldWithAlternatives<T>(
  items: ReadonlyArray<ExtractedValue<T>>,
): DraftField<T> {
  const [selected, ...others] = items
  const result = field(selected)
  if (others.length)
    result.alternatives = others.map((item) => {
      const source = field(item).source
      return {
        value: item.value,
        ...(item.label ? { label: item.label } : {}),
        ...(source ? { source } : {}),
      }
    })
  return result
}

function amountField(
  candidates: Array<ExtractedValue<ExtractedAmount>>,
): DraftField<number> {
  const [selected, ...alternatives] = candidates
  if (!selected) return { status: 'missing' }
  const result = field({ ...selected, value: selected.value.minor })
  result.alternatives = alternatives.map((item) => ({
    value: item.value.minor,
    label: [item.label, item.sourceText].filter(Boolean).join(' · '),
    source: {
      page: item.page,
      sourceText: item.sourceText,
      sourceItemIds: item.sourceItemIds,
      ...(item.boundingBox ? { boundingBox: item.boundingBox } : {}),
      ...(item.label ? { label: item.label } : {}),
      ...(item.provenance ? { provenance: item.provenance } : {}),
      ...(item.alternateLocations?.length
        ? { fragments: item.alternateLocations }
        : {}),
    },
  }))
  return result
}

function applyAddress(
  target: InvoiceDraft['seller'] | InvoiceDraft['buyer'],
  blocks: ReadonlyArray<ExtractedValue<Array<string>>>,
) {
  const [first, ...others] = blocks
  const block =
    first && blocks.length > 1
      ? { ...first, certainty: 'low' as const }
      : first
  if (!block) return
  const parts = (item: ExtractedValue<Array<string>>) => {
    const [name, ...address] = item.value
    const city = address.at(-1)?.match(/^(\d{4,6})\s+(.+)/)
    return {
      name,
      street: address.slice(0, -1).join(', '),
      postalCode: city?.[1],
      city: city?.[2],
      countryCode: item.addressCountryCode,
    }
  }
  const selected = parts(block)
  for (const key of [
    'name',
    'street',
    'postalCode',
    'city',
    'countryCode',
  ] as const) {
    const value = selected[key]
    if (!value) continue
    const alternatives = others.flatMap((item) => {
      const alternative = parts(item)[key]
      return alternative && alternative !== value
        ? [{ ...item, value: alternative }]
        : []
    })
    target[key] = fieldWithAlternatives([
      {
        ...block,
        value,
        ...(key === 'countryCode' && block.certainty === 'high'
          ? { certainty: 'medium' as const }
          : {}),
      },
      ...alternatives,
    ])
  }
}

/** Maps configured extraction evidence into an intentionally incomplete review draft. */
export function mapExtractionResultToDraft(
  result: ExtractionRunResult | InvoiceExtractionCandidates,
  previous?: InvoiceDraft,
  sameDocument = false,
): InvoiceDraft {
  const candidates = reconcileSummary(
    'candidates' in result ? result.candidates : result,
  ).candidates
  const draft = createInvoiceDraft()
  draft.number = field(candidates.invoiceNumbers[0])
  draft.issueDate = fieldWithAlternatives(candidates.dates)
  draft.deliveryDate = field(candidates.deliveryDates[0])
  draft.dueDate = field(candidates.dueDates[0])
  draft.currency = field(candidates.currencies[0])
  draft.netTotalMinor = amountField(candidates.netTotals)
  draft.taxTotalMinor = amountField(candidates.taxTotals)
  draft.grossTotalMinor = amountField(candidates.grossTotals)
  // A printed identifier establishes its syntax, not the account owner.
  const accountField = (item?: ExtractedValue<string>) =>
    field(item?.certainty === 'high' ? { ...item, certainty: 'medium' } : item)
  draft.payment.iban = accountField(candidates.ibans[0])
  draft.payment.bic = accountField(candidates.bics?.[0])
  draft.payment.terms = field(candidates.paymentTerms[0])
  const vatId = candidates.vatIds[0]
  draft.seller.vatId = field(
    vatId?.certainty === 'high' &&
      !/\b(?:seller|supplier|vendor|verkäufer|lieferant|rechnungssteller)\b/i.test(
        vatId.label ?? '',
      )
      ? { ...vatId, certainty: 'medium' }
      : vatId,
  )
  applyAddress(draft.seller, candidates.sellerBlocks)
  applyAddress(draft.buyer, candidates.buyerBlocks)
  const lineField = <T>(
    line: ExtractedValue<ExtractedLine>,
    key: keyof ExtractedLine,
    value: T | undefined,
  ): DraftField<T> => {
    if (value === undefined) {
      const source = line.fieldSources?.[key]
      return source ? { status: 'missing', source } : { status: 'missing' }
    }
    const mapped = field({ ...line, value })
    if (line.fieldSources) {
      const source = line.fieldSources[key]
      if (source) mapped.source = source
      else delete mapped.source
    }
    return mapped
  }
  draft.lines = candidates.lines.map((line) => ({
    ...(line.value.hasAmbiguousCells ? { reconciliationRequired: true } : {}),
    occurrence: {
      page: line.page,
      sourceItemIds: [...line.sourceItemIds],
      ...(line.value.position ? { position: line.value.position } : {}),
      ...(line.tableContext ? { tableContext: line.tableContext } : {}),
      ...(line.value.articleId ? { articleId: line.value.articleId } : {}),
      ...(line.fieldSources?.articleId
        ? { articleIdSource: line.fieldSources.articleId }
        : {}),
      ...(line.alternateLocations
        ? { alternateLocations: line.alternateLocations }
        : {}),
    },
    description: lineField(
      line,
      'description',
      line.value.description || undefined,
    ),
    quantity: lineField(line, 'quantity', line.value.quantity),
    unitCode: lineField(line, 'unitCode', line.value.unitCode),
    unitPriceMinor: lineField(
      line,
      'unitPriceMinor',
      line.value.unitPriceMinor,
    ),
    ...(line.value.hasPriceBasis
      ? {
          priceBasisQuantity: lineField(
            line,
            'priceBasisQuantity',
            line.value.priceBasisQuantity,
          ),
        }
      : {}),
    netAmountMinor: lineField(
      line,
      'netAmountMinor',
      line.value.netAmountMinor,
    ),
    vatRateBasisPoints: lineField(
      line,
      'vatRateBasisPoints',
      line.value.vatRateBasisPoints,
    ),
  }))
  draft.vatBreakdown = candidates.vatRows
    .filter(
      ({ value: row }) =>
        !sameDocument || !previous?.removedVatRates?.includes(row.rate.value),
    )
    .map(({ value: row }) => ({
      rateBasisPoints: field(row.rate),
      taxableAmountMinor: row.base
        ? field({ ...row.base, value: row.base.value.minor })
        : { status: 'missing' },
      taxAmountMinor: row.tax
        ? field({ ...row.tax, value: row.tax.value.minor })
        : { status: 'missing' },
    }))
  if (previous) {
    const tombstones = sameDocument ? [...(previous.removedLineKeys ?? [])] : []
    const extractedLines = draft.lines
    draft.lines = extractedLines.flatMap((line) => {
      const occurrence = line.occurrence
      if (!occurrence) return [line]
      const disposition = tombstoneDisposition(
        line,
        extractedLines,
        sameDocument ? (previous.removedLineSources ?? []) : [],
        sameDocument ? (previous.removedLineContexts ?? []) : [],
      )
      if (disposition === 'removed') return []
      if (disposition === 'ambiguous')
        return [{ ...line, reconciliationRequired: true }]
      const source = JSON.stringify([occurrence.page, occurrence.sourceItemIds])
      const key = JSON.stringify([
        source,
        line.description.extractedValue ?? line.description.value,
      ])
      const index =
        extractedLines.filter(
          (item) =>
            item.occurrence &&
            JSON.stringify([
              JSON.stringify([
                item.occurrence.page,
                item.occurrence.sourceItemIds,
              ]),
              item.description.extractedValue ?? item.description.value,
            ]) === key,
        ).length === 1
          ? tombstones.indexOf(key)
          : -1
      if (index >= 0) {
        tombstones.splice(index, 1)
        return []
      }
      return [line]
    })
    const preserveUserFields = (
      current: unknown,
      old: unknown,
      isLineField = false,
    ): unknown => {
      if (
        !current ||
        !old ||
        typeof current !== 'object' ||
        typeof old !== 'object'
      )
        return current
      if (
        sameDocument &&
        'status' in old &&
        old.status === 'profile-suggested' &&
        'status' in current &&
        current.status === 'missing' &&
        (!('value' in current) || current.value === undefined)
      )
        return old
      if (
        'status' in old &&
        ['user-edited', 'user-confirmed'].includes(String(old.status))
      ) {
        if (!isLineField) return old
        if (
          'status' in current &&
          current.status === 'missing' &&
          ('extractedValue' in old || 'source' in old)
        )
          return { ...old, latestEvidenceMissing: true }
        if (
          'value' in current &&
          current.value !== undefined &&
          'status' in current &&
          (current.status === 'extracted' || current.status === 'uncertain')
        ) {
          const evidence = {
            value: current.value,
            ...('source' in current && current.source
              ? { source: current.source }
              : {}),
          }
          const oldValue = 'value' in old ? old.value : undefined
          const oldExtracted =
            'extractedValue' in old ? old.extractedValue : undefined
          return {
            ...old,
            ...('source' in current && current.source
              ? { source: current.source }
              : {}),
            pdfEvidence: evidence,
            ...(current.value !== oldValue && current.value !== oldExtracted
              ? { competingEvidence: evidence }
              : {}),
          }
        }
        return old
      }
      if ('status' in current || 'status' in old) return current
      if (Array.isArray(current) && Array.isArray(old)) {
        if (current === draft.vatBreakdown && old === previous.vatBreakdown) {
          if (!sameDocument) return current
          return reconcileVatOccurrences(
            draft.vatBreakdown,
            previous.vatBreakdown,
            (next, prior) =>
              preserveUserFields(
                next,
                prior,
                true,
              ) as InvoiceDraft['vatBreakdown'][number],
          )
        }
        if (current === draft.lines && old === previous.lines) {
          const used = new Set<number>()
          const reconciled = draft.lines.flatMap((line) => {
            const index = sameDocument
              ? matchOccurrence({
                  line,
                  candidates: previous.lines,
                  peers: draft.lines,
                })
              : undefined
            const match =
              index === undefined ? undefined : previous.lines[index]
            if (!match || index === undefined) return [line]
            used.add(index)
            const merged = preserveUserFields(
              line,
              match,
              true,
            ) as InvoiceDraft['lines'][number]
            if (!line.priceBasisQuantity && match.priceBasisQuantity)
              merged.priceBasisQuantity = preserveUserFields(
                { status: 'missing' },
                match.priceBasisQuantity,
                true,
              ) as DraftField<number>
            return [merged]
          })
          previous.lines.forEach((line, index) => {
            if (used.has(index)) return
            const fields = [
              line.description,
              line.quantity,
              line.unitCode,
              line.unitPriceMinor,
              line.netAmountMinor,
              line.vatRateBasisPoints,
              line.priceBasisQuantity,
            ]
            const edited = fields.some(
              (item) =>
                item?.status === 'user-edited' ||
                item?.status === 'user-confirmed',
            )
            if (!line.occurrence && !line.description.source)
              reconciled.push(line)
            else if (edited)
              reconciled.push({ ...line, reconciliationRequired: true })
          })
          return reconciled
        }
        return current.map((item, index) =>
          old[index] === undefined
            ? item
            : preserveUserFields(item, old[index], isLineField),
        )
      }
      if (Array.isArray(current) || Array.isArray(old)) return current
      for (const key of Object.keys(current)) {
        if (key in old) {
          const nextValue = (current as Record<string, unknown>)[key]
          const previousValue = (old as Record<string, unknown>)[key]
          if (
            key === 'issueDate' &&
            nextValue &&
            previousValue &&
            typeof nextValue === 'object' &&
            typeof previousValue === 'object' &&
            'value' in nextValue &&
            'status' in previousValue &&
            (previousValue.status === 'user-edited' ||
              previousValue.status === 'user-confirmed') &&
            (('value' in previousValue &&
              nextValue.value === previousValue.value) ||
              ('extractedValue' in previousValue &&
                nextValue.value === previousValue.extractedValue))
          ) {
            ;(current as Record<string, unknown>)[key] = previousValue
            continue
          }
          ;(current as Record<string, unknown>)[key] = preserveUserFields(
            nextValue,
            previousValue,
            isLineField ||
              [
                'issueDate',
                'terms',
                'netTotalMinor',
                'taxTotalMinor',
                'grossTotalMinor',
              ].includes(key),
          )
        }
      }
      return current
    }
    const reconciled = preserveUserFields(draft, previous) as InvoiceDraft
    if (sameDocument && previous.removedLineKeys)
      reconciled.removedLineKeys = previous.removedLineKeys
    if (sameDocument && previous.removedLineSources)
      reconciled.removedLineSources = previous.removedLineSources
    if (sameDocument && previous.removedLineContexts)
      reconciled.removedLineContexts = previous.removedLineContexts
    if (sameDocument && previous.removedVatRates)
      reconciled.removedVatRates = previous.removedVatRates
    if (sameDocument && previous.profileAssociation)
      reconciled.profileAssociation = previous.profileAssociation
    if (sameDocument && previous.profileSellerRelease)
      reconciled.profileSellerRelease = previous.profileSellerRelease
    if (sameDocument && previous.profileAccountRelease)
      reconciled.profileAccountRelease = previous.profileAccountRelease
    if (sameDocument && previous.profileSuggestionRevision)
      reconciled.profileSuggestionRevision = previous.profileSuggestionRevision
    if (sameDocument && previous.payment.derivedDueDate)
      reconciled.payment.derivedDueDate = previous.payment.derivedDueDate
    return refreshPaymentConditions(reconciled, previous)
  }
  return refreshPaymentConditions(draft)
}
