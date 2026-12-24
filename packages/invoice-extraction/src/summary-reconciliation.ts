import {
  hasSingleRowTotalEvidence,
  proposeSingleTax,
} from './single-tax-proposal'
import { candidateLocation as location } from './summary-evidence'
import type {
  ExtractedAmount,
  ExtractedValue,
  ExtractedVatRow,
  ExtractionDiagnostic,
  InvoiceExtractionCandidates,
} from './contracts'

const uncertain = <T>(item: ExtractedValue<T>): ExtractedValue<T> => ({
  ...item,
  certainty: item.certainty === 'high' ? 'medium' : item.certainty,
})
function withLocation<T>(
  first: ExtractedValue<T>,
  other: ExtractedValue<T>,
): ExtractedValue<T> {
  return {
    ...first,
    alternateLocations: [
      ...(first.alternateLocations ?? []),
      location(other),
      ...(other.alternateLocations ?? []),
    ],
  }
}
function rowKey(row: ExtractedVatRow) {
  return JSON.stringify([
    row.rate.value,
    row.base?.value ?? null,
    row.tax?.value ?? null,
  ])
}
function sameRows(input: InvoiceExtractionCandidates) {
  const rows = input.vatRows
  const pageValues = <T>(items: Array<ExtractedValue<T>>, page: number) =>
    items
      .flatMap((item) =>
        [
          item.page,
          ...(item.alternateLocations ?? []).map((fragment) => fragment.page),
        ].includes(page)
          ? [JSON.stringify(item.value)]
          : [],
      )
      .sort()
  const signature = (page: number) => {
    const net = pageValues(input.netTotals, page)
    const gross = pageValues(input.grossTotals, page)
    if (!net.length || !gross.length) return undefined
    return JSON.stringify([
      net,
      gross,
      pageValues(input.taxTotals, page),
      rows
        .filter((row) => row.page === page)
        .map((row) => rowKey(row.value))
        .sort(),
    ])
  }
  const result: Array<ExtractedValue<ExtractedVatRow>> = []
  for (const row of rows) {
    const key = rowKey(row.value)
    const samePage = rows.filter(
      (other) => other.page === row.page && rowKey(other.value) === key,
    )
    const existing = result.find(
      (other) => rowKey(other.value) === key && other.page !== row.page,
    )
    if (
      !existing ||
      !row.pageCopy ||
      row.pageCopy.originalPage !== existing.page ||
      row.pageCopy.decision === 'kept' ||
      !signature(row.page) ||
      signature(row.page) !== signature(existing.page) ||
      samePage.length !== 1 ||
      rows.filter(
        (other) => other.page === existing.page && rowKey(other.value) === key,
      ).length !== 1
    ) {
      result.push(row)
      continue
    }
    const value = existing.value
    const duplicate = row.value
    const rate = withLocation(value.rate, duplicate.rate)
    let merged: ExtractedVatRow
    if (value.kind === 'complete' && duplicate.kind === 'complete') {
      merged = {
        kind: 'complete',
        rate,
        base: withLocation(value.base, duplicate.base),
        tax: withLocation(value.tax, duplicate.tax),
      }
    } else if (
      value.kind === 'partial' &&
      duplicate.kind === 'partial' &&
      !value.base &&
      !duplicate.base &&
      value.tax &&
      duplicate.tax &&
      value.singleTaxSection &&
      duplicate.singleTaxSection
    ) {
      // Only a bounded, independently corroborated section can support a
      // partial row as one observation across proven full-page copies.
      merged = {
        kind: 'partial',
        rate,
        base: null,
        tax: withLocation(value.tax, duplicate.tax),
        singleTaxSection: value.singleTaxSection,
      }
    } else {
      result.push(row)
      continue
    }
    result[result.indexOf(existing)] = {
      ...withLocation(existing, row),
      value: merged,
    }
  }
  return result
}
function downgrade(
  row: ExtractedValue<ExtractedVatRow>,
): ExtractedValue<ExtractedVatRow> {
  const { rate, base, tax } = row.value
  const value: ExtractedVatRow =
    base && tax
      ? {
          kind: 'complete',
          rate: uncertain(rate),
          base: uncertain(base),
          tax: uncertain(tax),
        }
      : {
          kind: 'partial',
          rate: uncertain(rate),
          base: base ? uncertain(base) : null,
          tax: tax ? uncertain(tax) : null,
        }
  return { ...uncertain(row), value }
}
function sum(values: Array<number>): number | undefined {
  if (values.some((value) => !Number.isSafeInteger(value) || value < 0))
    return undefined
  const total = values.reduce((result, value) => result + BigInt(value), 0n)
  return total <= BigInt(Number.MAX_SAFE_INTEGER) && total >= 0n
    ? Number(total)
    : undefined
}

/** Reconciliation never manufactures an invoice role or repairs a PDF value. */
export function reconcileSummary(input: InvoiceExtractionCandidates): {
  candidates: InvoiceExtractionCandidates
  diagnostics: Array<ExtractionDiagnostic>
} {
  const diagnostics: Array<ExtractionDiagnostic> = []
  const problem = (code: string, message: string) =>
    diagnostics.push({ code, message, pluginId: 'totals-reconciliation' })
  let rows = sameRows(input)
  const rateCounts = new Map<number, number>()
  for (const row of rows)
    rateCounts.set(
      row.value.rate.value,
      (rateCounts.get(row.value.rate.value) ?? 0) + 1,
    )
  rows = rows.map((row) => {
    const { rate, base, tax } = row.value
    const mismatch =
      base &&
      tax &&
      ((base.value.currency &&
        tax.value.currency &&
        base.value.currency !== tax.value.currency) ||
        !Number.isSafeInteger(base.value.minor) ||
        base.value.minor < 0 ||
        !Number.isSafeInteger(rate.value) ||
        rate.value < 0 ||
        rate.value > 10000 ||
        !Number.isSafeInteger(tax.value.minor) ||
        tax.value.minor < 0 ||
        (BigInt(base.value.minor) * BigInt(rate.value) + 5000n) / 10000n !==
          BigInt(tax.value.minor))
    if (mismatch || (rateCounts.get(rate.value) ?? 0) > 1) {
      problem(
        'vat-row-conflict',
        'Umsatzsteuerzeile ist widersprüchlich oder nicht eindeutig zuordenbar.',
      )
      return downgrade(row)
    }
    return row
  })
  const totals = (items: Array<ExtractedValue<ExtractedAmount>>) =>
    items.length > 1 ? items.map(uncertain) : items
  let netTotals = totals(input.netTotals)
  let taxTotals = totals(
    input.taxTotals.filter(
      (item) =>
        item.provenance?.pluginId !== 'totals-reconciliation' ||
        !['sum-vat-rows', 'single-vat-row', 'single-row-tax-total'].includes(
          item.provenance.description ?? '',
        ),
    ),
  )
  let grossTotals = totals(input.grossTotals)
  if ([...rateCounts.values()].some((count) => count > 1)) {
    // Same-rate observations without proven page-copy identity are distinct
    // or ambiguous, even when their printed values happen to agree.
    netTotals = netTotals.map(uncertain)
    taxTotals = taxTotals.map(uncertain)
    grossTotals = grossTotals.map(uncertain)
  }
  if (netTotals.length > 1 || taxTotals.length > 1 || grossTotals.length > 1)
    problem(
      'total-ambiguous',
      'Mehrere Werte für eine Rechnungssumme müssen geprüft werden.',
    )

  const net = netTotals.length === 1 ? netTotals[0] : undefined
  const gross = grossTotals.length === 1 ? grossTotals[0] : undefined
  const knownCurrencies = new Set([
    ...input.currencies.map((item) => item.value),
    ...[
      net,
      gross,
      ...taxTotals,
      ...rows.flatMap((row) => [row.value.base, row.value.tax]),
    ].flatMap((item) => (item?.value.currency ? [item.value.currency] : [])),
  ])
  const coherentCurrency = knownCurrencies.size === 1
  if (knownCurrencies.size > 1) {
    netTotals = netTotals.map(uncertain)
    taxTotals = taxTotals.map(uncertain)
    grossTotals = grossTotals.map(uncertain)
    rows = rows.map(downgrade)
    problem('currency-conflict', 'Abweichende Währungen müssen geprüft werden.')
  }
  if (!taxTotals.length) {
    const proposed = proposeSingleTax({ rows, net, gross, coherentCurrency })
    if (proposed) taxTotals = [proposed]
  }
  let complete =
    rows.length > 0 &&
    rows.every(
      (row) =>
        row.value.kind === 'complete' &&
        row.certainty === 'high' &&
        row.value.rate.certainty === 'high' &&
        row.value.base.certainty === 'high' &&
        row.value.tax.certainty === 'high',
    )
  if (complete && coherentCurrency && !gross) {
    const totalBase = sum(
      rows.flatMap((row) =>
        row.value.base ? [row.value.base.value.minor] : [],
      ),
    )
    const totalTax = sum(
      rows.flatMap((row) => (row.value.tax ? [row.value.tax.value.minor] : [])),
    )
    const explicitTax = taxTotals.length === 1 ? taxTotals[0] : undefined
    // Missing groups can increase a sum, but cannot repair an overrun of a
    // non-negative explicit total. Do not infer a conflict in the other direction.
    const baseOverrun =
      net &&
      Number.isSafeInteger(net.value.minor) &&
      totalBase !== undefined &&
      totalBase > net.value.minor
    const taxOverrun =
      explicitTax &&
      Number.isSafeInteger(explicitTax.value.minor) &&
      totalTax !== undefined &&
      totalTax > explicitTax.value.minor
    if (baseOverrun || taxOverrun) {
      if (baseOverrun) netTotals = netTotals.map(uncertain)
      if (taxOverrun) taxTotals = taxTotals.map(uncertain)
      rows = rows.map(downgrade)
      complete = false
      problem(
        'vat-totals-conflict',
        'Umsatzsteueraufschlüsselung und Rechnungssummen stimmen nicht überein.',
      )
    }
  }
  if (
    !taxTotals.length &&
    complete &&
    rows.length === 1 &&
    coherentCurrency &&
    net &&
    gross &&
    net.certainty === 'high' &&
    gross.certainty === 'high' &&
    hasSingleRowTotalEvidence({ row: rows[0]!, net, gross })
  ) {
    const { rate, base, tax } = rows[0]!.value
    if (
      base &&
      tax &&
      base.value.minor === net.value.minor &&
      sum([net.value.minor, tax.value.minor]) === gross.value.minor
    ) {
      // One row can represent the document tax only when the explicit totals
      // corroborate it; its role remains a reviewer decision.
      taxTotals = [
        {
          ...uncertain(tax),
          alternateLocations: [
            ...(tax.alternateLocations ?? []),
            location(rate),
            ...(rate.alternateLocations ?? []),
            location(base),
            ...(base.alternateLocations ?? []),
            location(net),
            ...(net.alternateLocations ?? []),
            location(gross),
            ...(gross.alternateLocations ?? []),
            ...input.currencies.flatMap((item) => [
              location(item),
              ...(item.alternateLocations ?? []),
            ]),
          ],
          provenance: {
            source: 'generated',
            pluginId: 'totals-reconciliation',
            description: 'single-vat-row',
          },
        },
      ]
    }
  }
  if (complete && coherentCurrency && net && gross) {
    const bases = rows.flatMap((row) =>
      row.value.base ? [row.value.base.value.minor] : [],
    )
    const taxes = rows.flatMap((row) =>
      row.value.tax ? [row.value.tax.value.minor] : [],
    )
    const totalBase = sum(bases)
    const totalTax = sum(taxes)
    if (
      totalBase === net.value.minor &&
      totalTax !== undefined &&
      sum([totalBase, totalTax]) === gross.value.minor &&
      net.certainty === 'high' &&
      gross.certainty === 'high' &&
      rows.length > 1 &&
      !taxTotals.length
    ) {
      const inputs = rows.flatMap((row) => [
        row.value.rate,
        ...(row.value.base ? [row.value.base] : []),
        ...(row.value.tax ? [row.value.tax] : []),
      ])
      const first = rows[0]!.value.tax!
      taxTotals = [
        {
          value: { minor: totalTax, currency: [...knownCurrencies][0]! },
          certainty: 'medium',
          page: first.page,
          sourceText: 'Summe der Steuerbeträge',
          sourceItemIds: [],
          alternateLocations: inputs
            .flatMap((item) => [
              location(item),
              ...(item.alternateLocations ?? []),
            ])
            .concat(
              [net, gross, ...input.currencies].flatMap((item) => [
                location(item),
                ...(item.alternateLocations ?? []),
              ]),
            ),
          provenance: {
            source: 'generated',
            pluginId: 'totals-reconciliation',
            description: 'sum-vat-rows',
          },
          label: 'Summe der Steuerbeträge',
        },
      ]
    } else if (
      totalBase !== net.value.minor ||
      totalTax === undefined ||
      sum([totalBase, totalTax]) !== gross.value.minor
    ) {
      rows = rows.map(downgrade)
      netTotals = netTotals.map(uncertain)
      taxTotals = taxTotals.map(uncertain)
      grossTotals = grossTotals.map(uncertain)
      problem(
        'vat-totals-conflict',
        'Umsatzsteueraufschlüsselung und Rechnungssummen stimmen nicht überein.',
      )
    }
  }
  if (
    net &&
    gross &&
    taxTotals.length === 1 &&
    sum([net.value.minor, taxTotals[0]!.value.minor]) !== gross.value.minor
  ) {
    netTotals = netTotals.map(uncertain)
    taxTotals = taxTotals.map(uncertain)
    grossTotals = grossTotals.map(uncertain)
    problem('total-conflict', 'Netto, Steuer und Brutto stimmen nicht überein.')
  }
  return {
    candidates: { ...input, netTotals, taxTotals, grossTotals, vatRows: rows },
    diagnostics,
  }
}
