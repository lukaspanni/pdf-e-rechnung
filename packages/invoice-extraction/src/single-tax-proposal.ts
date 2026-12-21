import { candidateLocation } from './summary-evidence'
import type { FieldSource } from '@app/invoice-core'
import type {
  ExtractedAmount,
  ExtractedValue,
  ExtractedVatRow,
} from './contracts'

function includesSource<T>(
  candidate: ExtractedValue<T>,
  source: FieldSource,
): boolean {
  return [
    candidateLocation(candidate),
    ...(candidate.alternateLocations ?? []),
  ].some(
    (item) =>
      item.page === source.page &&
      JSON.stringify(item.sourceItemIds) ===
        JSON.stringify(source.sourceItemIds),
  )
}

function includesOnlyRowPages(
  candidate: ExtractedValue<unknown>,
  row: ExtractedValue<ExtractedVatRow>,
): boolean {
  const pages = new Set([
    row.page,
    ...(row.alternateLocations ?? []).map((item) => item.page),
  ])
  return (
    pages.has(candidate.page) &&
    (candidate.alternateLocations ?? []).every((item) => pages.has(item.page))
  )
}

/** A total observation on an unrelated page is not evidence for this row. */
export function hasSingleRowTotalEvidence(input: {
  row: ExtractedValue<ExtractedVatRow>
  net: ExtractedValue<ExtractedAmount>
  gross: ExtractedValue<ExtractedAmount>
}): boolean {
  const { row, net, gross } = input
  const fields = [row, row.value.rate, row.value.base, row.value.tax, net, gross]
  const tax = row.value.tax
  if (tax && tax.sourceItemIds.length > 1) {
    const edges = [net, tax, gross].flatMap((field) =>
      field.boundingBox
        ? [field.boundingBox.x + field.boundingBox.width]
        : [],
    )
    // A separate tax amount must belong to the same summary column, not just
    // balance a pair of totals while sitting in an unrelated column.
    if (edges.length !== 3 || Math.max(...edges) - Math.min(...edges) > 40)
      return false
  }
  return fields.every(
    (field) =>
      field &&
      field.certainty === 'high' &&
      field.provenance?.source === 'pdf-text' &&
      field.sourceItemIds.length > 0 &&
      includesOnlyRowPages(field, row),
  )
}

/** Proposes a printed tax amount, not the unprinted taxable base. */
export function proposeSingleTax(input: {
  rows: ReadonlyArray<ExtractedValue<ExtractedVatRow>>
  net: ExtractedValue<ExtractedAmount> | undefined
  gross: ExtractedValue<ExtractedAmount> | undefined
  coherentCurrency: boolean
}): ExtractedValue<ExtractedAmount> | undefined {
  const { rows, net, gross, coherentCurrency } = input
  const row = rows.length === 1 ? rows[0] : undefined
  if (
    !coherentCurrency ||
    !net ||
    !gross ||
    net.certainty !== 'high' ||
    gross.certainty !== 'high' ||
    net.provenance?.source !== 'pdf-text' ||
    gross.provenance?.source !== 'pdf-text' ||
    row?.provenance?.source !== 'pdf-text' ||
    row.certainty !== 'high' ||
    row.value.kind !== 'partial' ||
    row.value.base ||
    !row.value.tax ||
    !row.value.singleTaxSection ||
    row.value.rate.certainty !== 'high' ||
    row.value.tax.certainty !== 'high' ||
    row.value.rate.provenance?.source !== 'pdf-text' ||
    row.value.tax.provenance?.source !== 'pdf-text' ||
    !includesSource(net, row.value.singleTaxSection.net) ||
    !includesSource(gross, row.value.singleTaxSection.gross) ||
    !includesOnlyRowPages(net, row) ||
    !includesOnlyRowPages(gross, row) ||
    !net.value.currency ||
    net.value.currency !== gross.value.currency ||
    net.value.currency !== row.value.tax.value.currency ||
    !Number.isSafeInteger(net.value.minor) ||
    net.value.minor < 0 ||
    !Number.isSafeInteger(gross.value.minor) ||
    gross.value.minor < 0 ||
    !Number.isSafeInteger(row.value.tax.value.minor) ||
    row.value.tax.value.minor < 0 ||
    !Number.isSafeInteger(row.value.rate.value) ||
    row.value.rate.value < 0 ||
    row.value.rate.value > 10000 ||
    BigInt(net.value.minor) + BigInt(row.value.tax.value.minor) !==
      BigInt(gross.value.minor) ||
    (BigInt(net.value.minor) * BigInt(row.value.rate.value) + 5000n) /
      10000n !==
      BigInt(row.value.tax.value.minor)
  )
    return undefined

  const tax = row.value.tax
  return {
    ...tax,
    certainty: 'medium',
    alternateLocations: [
      ...(tax.alternateLocations ?? []),
      candidateLocation(row.value.rate),
      ...(row.value.rate.alternateLocations ?? []),
      candidateLocation(net),
      ...(net.alternateLocations ?? []),
      candidateLocation(gross),
      ...(gross.alternateLocations ?? []),
    ],
    provenance: {
      source: 'generated',
      pluginId: 'totals-reconciliation',
      description: 'single-row-tax-total',
    },
  }
}
