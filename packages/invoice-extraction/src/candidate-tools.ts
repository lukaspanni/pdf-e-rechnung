import type {
  ExtractedValue,
  ExtractionFieldGroup,
  InvoiceExtractionCandidates,
} from './contracts'

export function mergeEquivalentCandidates(
  field: ExtractionFieldGroup,
  candidates: ReadonlyArray<ExtractedValue<unknown>>,
  pluginId: string,
  priority?: ReadonlyArray<string>,
): Array<ExtractedValue<unknown>> {
  const merged: Array<ExtractedValue<unknown>> = []
  const rank = new Map(priority?.map((id, index) => [id, index]) ?? [])
  for (const candidate of candidates) {
    const evidence = {
      source: candidate.provenance?.source ?? 'pdf-text',
      pluginId: candidate.provenance?.pluginId ?? pluginId,
      ...(candidate.provenance?.description
        ? { description: candidate.provenance.description }
        : {}),
    } as const
    const sameLine = (existing: ExtractedValue<unknown>) => {
      if (
        existing.page !== candidate.page ||
        !existing.sourceItemIds.length ||
        !candidate.sourceItemIds.length
      )
        return false
      if (
        !existing.value ||
        !candidate.value ||
        typeof existing.value !== 'object' ||
        typeof candidate.value !== 'object'
      )
        return false
      if (
        !('description' in existing.value) ||
        !('description' in candidate.value) ||
        existing.value.description !== candidate.value.description
      )
        return false
      if (
        'position' in existing.value &&
        'position' in candidate.value &&
        existing.value.position !== candidate.value.position
      )
        return false
      if (
        'articleId' in existing.value &&
        'articleId' in candidate.value &&
        existing.value.articleId !== candidate.value.articleId
      )
        return false
      const anchors = new Set(existing.sourceItemIds)
      const overlap = new Set(
        candidate.sourceItemIds.filter((id) => anchors.has(id)),
      ).size
      return (
        overlap /
          Math.max(anchors.size, new Set(candidate.sourceItemIds).size) >=
        0.8
      )
    }
    const index =
      field === 'sellerBlocks' || field === 'buyerBlocks'
        ? -1
        : field === 'lines'
          ? merged.findIndex(sameLine)
          : merged.findIndex(
              (existing) =>
                (!['netTotals', 'taxTotals', 'grossTotals'].includes(field) ||
                  existing.page !== candidate.page ||
                  JSON.stringify(existing.sourceItemIds) ===
                    JSON.stringify(candidate.sourceItemIds)) &&
                JSON.stringify(existing.value) ===
                  JSON.stringify(candidate.value),
            )
    if (index < 0) {
      merged.push({
        ...candidate,
        provenance: candidate.provenance ?? evidence,
      })
      continue
    }

    const existing = merged[index]!
    if (field === 'lines') {
      // Conflicting readings of a physical row must not silently discard either
      // interpretation. Keep both and require manual reconciliation.
      if (
        existing.value &&
        candidate.value &&
        typeof existing.value === 'object' &&
        typeof candidate.value === 'object' &&
        JSON.stringify(Object.entries(existing.value).sort()) !==
          JSON.stringify(Object.entries(candidate.value).sort())
      ) {
        merged[index] = {
          ...existing,
          value: { ...existing.value, hasAmbiguousCells: true },
        }
        merged.push({
          ...candidate,
          value: { ...candidate.value, hasAmbiguousCells: true },
          provenance: candidate.provenance ?? evidence,
        })
        continue
      }
      merged[index] = {
        ...existing,
        alternateLocations: [
          ...(existing.alternateLocations ?? []),
          {
            page: candidate.page,
            sourceText: candidate.sourceText,
            sourceItemIds: candidate.sourceItemIds,
            ...(candidate.boundingBox
              ? { boundingBox: candidate.boundingBox }
              : {}),
          },
          ...(candidate.alternateLocations ?? []),
        ],
      }
      continue
    }
    const alternateEvidence = [
      ...(existing.alternateEvidence ?? []),
      existing.provenance ?? { source: 'pdf-text' as const, pluginId },
      ...(candidate.alternateEvidence ?? []),
      evidence,
    ].filter(
      (item, itemIndex, all) =>
        all.findIndex(
          (other) =>
            other.pluginId === item.pluginId && other.source === item.source,
        ) === itemIndex,
    )
    const preferred =
      (rank.get(candidate.provenance?.pluginId ?? '') ?? Infinity) <
        (rank.get(existing.provenance?.pluginId ?? '') ?? Infinity) ||
      ((rank.get(candidate.provenance?.pluginId ?? '') ?? Infinity) ===
        (rank.get(existing.provenance?.pluginId ?? '') ?? Infinity) &&
        ((field !== 'dates' &&
          candidate.certainty === 'high' &&
          existing.certainty !== 'high') ||
          (candidate.labelDistance ?? Infinity) <
            (existing.labelDistance ?? Infinity)))
        ? candidate
        : existing
    const other = preferred === existing ? candidate : existing
    // A contextual subtotal's role depends on its surrounding VAT section.
    // A contradictory copy must not be hidden by an identical, balanced one.
    const conflictingContext =
      field === 'netTotals' &&
      [existing, candidate].some(
        (item) =>
          item.provenance?.description === 'contextual-net' &&
          item.certainty !== 'high',
      )
    merged[index] = {
      ...preferred,
      ...(conflictingContext && preferred.certainty === 'high'
        ? { certainty: 'medium' as const }
        : {}),
      alternateEvidence,
      alternateLocations: [
        ...(preferred.alternateLocations ?? []),
        ...(other.page !== preferred.page ||
        JSON.stringify(other.sourceItemIds) !==
          JSON.stringify(preferred.sourceItemIds)
          ? [
              {
                page: other.page,
                sourceText: other.sourceText,
                sourceItemIds: other.sourceItemIds,
                ...(other.boundingBox
                  ? { boundingBox: other.boundingBox }
                  : {}),
                ...(other.label ? { label: other.label } : {}),
                ...(other.provenance ? { provenance: other.provenance } : {}),
              },
            ]
          : []),
        ...(other.alternateLocations ?? []),
      ],
    }
  }
  return merged
}

export function rankCandidates(
  candidates: ReadonlyArray<ExtractedValue<unknown>>,
  priority: ReadonlyArray<string> | undefined,
): Array<ExtractedValue<unknown>> {
  const rank = new Map(priority?.map((id, index) => [id, index]) ?? [])
  return [...candidates].sort(
    (a, b) =>
      (rank.get(a.provenance?.pluginId ?? '') ?? Infinity) -
        (rank.get(b.provenance?.pluginId ?? '') ?? Infinity) ||
      Number(b.certainty === 'high') - Number(a.certainty === 'high') ||
      (a.labelDistance ?? Infinity) - (b.labelDistance ?? Infinity),
  )
}

export function emptyInvoiceCandidates(): InvoiceExtractionCandidates {
  return {
    ibans: [],
    bics: [],
    vatIds: [],
    dates: [],
    deliveryDates: [],
    amounts: [],
    taxRates: [],
    vatRows: [],
    currencies: [],
    invoiceNumbers: [],
    dueDates: [],
    netTotals: [],
    taxTotals: [],
    grossTotals: [],
    paymentTerms: [],
    sellerBlocks: [],
    buyerBlocks: [],
    lines: [],
  }
}
