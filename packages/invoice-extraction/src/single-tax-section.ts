import { parseAmount } from './document-fields'
import type { FieldSource } from '@app/invoice-core'
import type { DocumentTextItem } from '@app/pdf-core'
import type { ExtractionContext, ExtractionLine } from './context'
import type {
  ExtractedAmount,
  ExtractedValue,
  ExtractedVatRow,
} from './contracts'

const moneyCell =
  /^(?:(?:EUR|USD|GBP|CHF|€|\$|£)\s*)?(\d+(?:[.,]\d+)*)(?:\s*(?:EUR|USD|GBP|CHF|€|\$|£))?$/i

function source(item: ExtractedValue<ExtractedAmount>): FieldSource {
  return {
    page: item.page,
    sourceText: item.sourceText,
    sourceItemIds: item.sourceItemIds,
    ...(item.boundingBox ? { boundingBox: item.boundingBox } : {}),
    ...(item.label ? { label: item.label } : {}),
    provenance: item.provenance ?? {
      source: 'pdf-text',
      pluginId: 'labelled-totals',
    },
  }
}

/** A separately printed number, not a percentage or a number within the label. */
function amountCell(
  line: ExtractionLine,
  value: ExtractedValue<ExtractedAmount>,
): DocumentTextItem | undefined {
  const cells = line.items.filter((item) => {
    if (!value.sourceItemIds.includes(item.id) || !item.boundingBox)
      return false
    const match = moneyCell.exec(item.text.trim())
    return (
      match?.[1] !== undefined && parseAmount(match[1]) === value.value.minor
    )
  })
  if (
    cells.length !== 1 ||
    !value.sourceItemIds.some((id) => id !== cells[0]!.id)
  )
    return undefined
  return cells[0]
}

/** Records structural evidence only; arithmetic and document role are reconciled later. */
export function attachSingleTaxSections(input: {
  context: ExtractionContext
  netTotals: Array<ExtractedValue<ExtractedAmount>>
  grossTotals: Array<ExtractedValue<ExtractedAmount>>
  vatRows: Array<ExtractedValue<ExtractedVatRow>>
  unresolvedTaxEvidence: boolean
}): Array<ExtractedValue<ExtractedVatRow>> {
  const { context, netTotals, grossTotals, vatRows, unresolvedTaxEvidence } =
    input
  return vatRows.map((vat) => {
    if (
      unresolvedTaxEvidence ||
      vat.value.kind !== 'partial' ||
      vat.value.base ||
      !vat.value.tax ||
      vat.certainty !== 'high' ||
      vat.value.rate.certainty !== 'high' ||
      vat.value.tax.certainty !== 'high'
    )
      return vat
    const pageNets = netTotals.filter(
      (item) => item.page === vat.page && item.certainty === 'high',
    )
    const pageGross = grossTotals.filter(
      (item) => item.page === vat.page && item.certainty === 'high',
    )
    if (
      pageNets.length !== 1 ||
      pageGross.length !== 1 ||
      vatRows.filter((item) => item.page === vat.page).length !== 1
    )
      return vat
    const page = context.pages.find((item) => item.number === vat.page)
    if (
      page?.textItems.some(
        (item) =>
          !item.boundingBox &&
          /\b(?:mwst|ust|vat|tax|umsatzsteuer|mehrwertsteuer)\b|\d\s*%/i.test(
            item.text,
          ),
      )
    )
      return vat
    const lines = context.lines.filter(
      (line) => line.page === vat.page && line.text.trim(),
    )
    const findLine = (item: ExtractedValue<unknown>) =>
      lines.findIndex(
        (line) =>
          item.sourceItemIds.length > 0 &&
          item.sourceItemIds.every((id) =>
            line.items.some((part) => part.id === id),
          ),
      )
    const net = pageNets[0]!
    const gross = pageGross[0]!
    const ni = findLine(net)
    const ti = findLine(vat.value.tax)
    const gi = findLine(gross)
    if (ni < 0 || ti !== ni + 1 || gi !== ti + 1) return vat
    const n = lines[ni]!
    const t = lines[ti]!
    const g = lines[gi]!
    const covered = (line: ExtractionLine, ids: ReadonlyArray<string>) =>
      line.items.every((item) => !item.text.trim() || ids.includes(item.id))
    if (
      !covered(n, net.sourceItemIds) ||
      !covered(t, [
        ...vat.value.rate.sourceItemIds,
        ...vat.value.tax.sourceItemIds,
      ]) ||
      !covered(g, gross.sourceItemIds)
    )
      return vat
    if (
      !n.boundingBox ||
      !t.boundingBox ||
      !g.boundingBox ||
      n.boundingBox.y <= t.boundingBox.y ||
      t.boundingBox.y <= g.boundingBox.y ||
      n.boundingBox.y - t.boundingBox.y > 35 ||
      t.boundingBox.y - g.boundingBox.y > 35
    )
      return vat
    const cells = [
      amountCell(n, net),
      amountCell(t, vat.value.tax),
      amountCell(g, gross),
    ]
    if (cells.some((item) => !item?.boundingBox)) return vat
    const labelBounds = (
      line: ExtractionLine,
      value: ExtractedValue<ExtractedAmount>,
      amount: DocumentTextItem | undefined,
    ) => {
      const boxes = line.items.flatMap((item) =>
        value.sourceItemIds.includes(item.id) &&
        item.id !== amount?.id &&
        !/^(?:EUR|USD|GBP|CHF|€|\$|£)$/i.test(item.text.trim()) &&
        item.boundingBox
          ? [item.boundingBox]
          : [],
      )
      return boxes.length
        ? {
            left: Math.min(...boxes.map((box) => box.x)),
            right: Math.max(...boxes.map((box) => box.x + box.width)),
          }
        : undefined
    }
    const labels = [
      labelBounds(n, net, cells[0]),
      labelBounds(t, vat.value.tax, cells[1]),
      labelBounds(g, gross, cells[2]),
    ]
    const taxLabel = labels[1]
    if (
      !taxLabel ||
      labels.some(
        (label) =>
          !label ||
          Math.max(0, label.left - taxLabel.right, taxLabel.left - label.right) >
            100,
      )
    )
      return vat
    const rightEdges = cells.flatMap((item) =>
      item?.boundingBox ? [item.boundingBox.x + item.boundingBox.width] : [],
    )
    if (
      rightEdges.length !== 3 ||
      Math.max(...rightEdges) - Math.min(...rightEdges) > 20
    )
      return vat
    return {
      ...vat,
      value: {
        ...vat.value,
        singleTaxSection: { net: source(net), gross: source(gross) },
      },
    }
  })
}
