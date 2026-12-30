import {
  isLikelyContinuation,
  markAmbiguousContinuation,
  sourceFor,
  sourceValue,
} from './line-evidence'
import { hasSectionLabel } from './table-sections'
import { amountMinor } from './table-values'
import type { DocumentPage, DocumentTextItem } from '@app/pdf-core'
import type { ExtractionContext, ExtractionLine } from './context'
import type { ExtractedLine, ExtractedValue } from './line-items'

/** Require two aligned rows, or alignment with an established prior-page table. */
export function extractHeaderlessRows(
  page: DocumentPage,
  context: ExtractionContext,
  previous?: ExtractedValue<ExtractedLine>,
  region: ReadonlyArray<ExtractionLine> = context.lines.filter(
    (line) => line.page === page.number,
  ),
): Array<ExtractedValue<ExtractedLine>> {
  const allRows = region.filter((line) => line.page === page.number)
  const boundary = allRows.findIndex(hasSectionLabel)
  const rows = allRows.slice(0, boundary < 0 ? undefined : boundary)
  const money = rows.map((line) => ({
    line,
    items: line.items.filter(
      (item) =>
        /(?:€|\$|£|\b(?:EUR|USD|GBP|CHF)\b|[.,]\d{2})/i.test(item.text) &&
        amountMinor(item.text) !== null,
    ),
  }))
  const coordinate = (
    item: (typeof money)[number]['items'][number],
    edge: 'left' | 'right',
  ) =>
    item.boundingBox
      ? item.boundingBox.x + (edge === 'right' ? item.boundingBox.width : 0)
      : undefined
  const columns = (['right', 'left'] as const).flatMap((edge) =>
    money.flatMap((row) =>
      row.items.flatMap((item) => {
        const x = coordinate(item, edge)
        if (x === undefined) return []
        return [
          {
            edge,
            x,
            count: money.filter((candidate) =>
              candidate.items.some((value) => {
                const position = coordinate(value, edge)
                return position !== undefined && Math.abs(position - x) <= 18
              }),
            ).length,
          },
        ]
      }),
    ),
  )
  const priorPage = context.pages.find(
    (entry) => entry.number === previous?.page,
  )
  const priorDescription = priorPage?.textItems.find((item) =>
    previous?.fieldSources?.description?.sourceItemIds.includes(item.id),
  )?.boundingBox
  const priorAmount = priorPage?.textItems.find((item) =>
    previous?.fieldSources?.netAmountMinor?.sourceItemIds.includes(item.id),
  )?.boundingBox
  const column = columns
    .filter(
      (entry) =>
        entry.count >= 2 ||
        (priorDescription &&
          priorAmount &&
          Math.abs(
            entry.x -
              (priorAmount.x +
                (entry.edge === 'right' ? priorAmount.width : 0)),
          ) <= 18),
    )
    .sort((a, b) => b.count - a.count)[0]
  if (!column) return []
  const minimumRows = column.count >= 2 ? 2 : 1
  const candidates = money.flatMap(({ line, items }) => {
    const amounts = items.filter(
      (item) =>
        coordinate(item, column.edge) !== undefined &&
        Math.abs(coordinate(item, column.edge)! - column.x) <= 18,
    )
    if (!amounts.length) return []
    const moneyItem = amounts[0]!
    const competing = items.filter(
      (item) =>
        item !== moneyItem &&
        columns.some((other) => {
          const position = coordinate(item, other.edge)
          return (
            other.count >= minimumRows &&
            position !== undefined &&
            Math.abs(position - other.x) <= 18
          )
        }),
    )
    const descriptions = line.items.filter(
      (item) =>
        item.boundingBox &&
        moneyItem.boundingBox &&
        item.boundingBox.x < moneyItem.boundingBox.x - 45 &&
        !items.includes(item) &&
        /\p{L}/u.test(item.text),
    )
    const description = descriptions
      .map((item) => item.text.trim())
      .filter(Boolean)
      .join(' ')
    if (
      minimumRows === 1 &&
      (!priorDescription ||
        !descriptions[0]?.boundingBox ||
        Math.abs(descriptions[0].boundingBox.x - priorDescription.x) > 30)
    )
      return []
    return description
      ? [{ line, moneyItem, descriptions, description, competing }]
      : []
  })
  if (candidates.length < minimumRows) return []
  return candidates.map((row, index) => {
    let previousY = row.line.boundingBox?.y ?? 0
    const next = candidates[index + 1]
    const descriptionX = row.descriptions[0]?.boundingBox?.x ?? 0
    const continuation: Array<DocumentTextItem> = []
    for (const line of rows.slice(
      rows.indexOf(row.line) + 1,
      next ? rows.indexOf(next.line) : undefined,
    )) {
      const lineY = line.boundingBox?.y ?? Infinity
      if (
        previousY - lineY > 36 ||
        money.find((entry) => entry.line === line)?.items.length ||
        !line.items.every(
          (item) =>
            item.boundingBox &&
            Math.abs(item.boundingBox.x - descriptionX) <= 30 &&
            /\p{L}/u.test(item.text),
        )
      )
        break
      continuation.push(...line.items)
      previousY = lineY
    }
    const descriptionItems = [...row.descriptions, ...continuation]
    const description = descriptionItems
      .map((item) => item.text.trim())
      .filter(Boolean)
      .join(' ')
    const extracted = sourceValue(
      {
        description,
        ...(row.competing.length
          ? { hasAmbiguousCells: true }
          : { netAmountMinor: amountMinor(row.moneyItem.text)! }),
      },
      page,
      [...row.line.items, ...continuation],
      'low',
    )
    extracted.fieldSources = {
      description: sourceFor(page.number, descriptionItems),
      ...(row.competing.length
        ? {}
        : { netAmountMinor: sourceFor(page.number, [row.moneyItem]) }),
    }
    if (row.competing.length)
      extracted.alternateLocations = [
        sourceFor(page.number, [row.moneyItem, ...row.competing]),
      ]
    return extracted
  })
}

/** Continue a headerless table only when the page geometry matches its preceding table. */
export function attachHeaderlessContinuation(
  previous: ExtractedValue<ExtractedLine> | undefined,
  current: Array<ExtractedValue<ExtractedLine>>,
  page: DocumentPage,
  context: ExtractionContext,
): void {
  const first = current[0]
  const oldDescription = previous?.fieldSources?.description
  const newDescription = first?.fieldSources?.description
  const oldAmount = previous?.fieldSources?.netAmountMinor
  const newAmount = first?.fieldSources?.netAmountMinor
  if (
    !previous ||
    !first ||
    !oldDescription ||
    !newDescription ||
    !oldAmount ||
    !newAmount ||
    previous.page === page.number
  )
    return
  const box = (source: typeof oldDescription) =>
    context.pages
      .find((entry) => entry.number === source.page)
      ?.textItems.find((item) => source.sourceItemIds.includes(item.id))
      ?.boundingBox
  const a = box(oldDescription),
    b = box(newDescription),
    c = box(oldAmount),
    d = box(newAmount)
  if (
    !a ||
    !b ||
    !c ||
    !d ||
    Math.abs(a.x - b.x) > 30 ||
    (Math.abs(c.x - d.x) > 18 && Math.abs(c.x + c.width - d.x - d.width) > 18)
  )
    return
  const rows = context.lines.filter((line) => line.page === page.number)
  const firstY = Math.max(
    ...rows
      .filter((line) =>
        line.items.some((item) => first.sourceItemIds.includes(item.id)),
      )
      .map((line) => line.boundingBox?.y ?? -Infinity),
  )
  const prefix = rows.filter(
    (line) =>
      line.boundingBox &&
      line.boundingBox.y > firstY &&
      line.boundingBox.y - firstY <= 45,
  )
  if (
    !prefix.length ||
    prefix.some(
      (line) =>
        hasSectionLabel(line) ||
        !line.items.every(
          (item) =>
            item.boundingBox &&
            Math.abs(item.boundingBox.x - b.x) <= 30 &&
            /\p{L}/u.test(item.text),
        ),
    )
  )
    return
  const source = sourceFor(
    page.number,
    prefix.flatMap((line) => line.items),
  )
  if (!isLikelyContinuation(previous.value.description, source.sourceText)) {
    markAmbiguousContinuation(previous, source)
    markAmbiguousContinuation(first, source)
    return
  }
  previous.value.description =
    `${previous.value.description} ${source.sourceText}`.trim()
  oldDescription.fragments = [...(oldDescription.fragments ?? []), source]
}
