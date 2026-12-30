import { hasSectionLabel } from './table-sections'
import type { ExtractionContext, ExtractionLine } from './context'
import type { ExtractedLine, ExtractedValue } from './line-items'

export type TableInterval = {
  page: number
  kind: 'unowned' | 'headed' | 'unknown'
  lines: Array<ExtractionLine>
}

/**
 * Characterize a page in reading order. "Unowned" means only that no known
 * table claims the lines; it does not establish that they are invoice items.
 * Once a section ends a table, subsequent unheaded material is unknown.
 */
export function tableIntervals(
  page: number,
  lines: ReadonlyArray<ExtractionLine>,
  isHeader: (line: ExtractionLine) => boolean,
  positionOwned: ReadonlySet<string>,
): Array<TableInterval> {
  const intervals: Array<TableInterval> = []
  let kind: TableInterval['kind'] = 'unowned'
  for (const line of lines) {
    if (line.page !== page) continue
    const positionLine = line.items.some((item) =>
      positionOwned.has(JSON.stringify([page, item.id])),
    )
    if (isHeader(line) || positionLine) kind = 'headed'
    else if (hasSectionLabel(line)) kind = 'unknown'
    const previous = intervals.at(-1)
    if (previous?.kind === kind) previous.lines.push(line)
    else intervals.push({ page, kind, lines: [line] })
  }
  return intervals
}

export function orderLines(
  context: ExtractionContext,
  lines: Array<ExtractedValue<ExtractedLine>>,
) {
  const pageOrder = new Map(
    context.pages.map((page, index) => [page.number, index]),
  )
  const itemsByPage = new Map(
    context.pages.map((page) => [
      page.number,
      new Map(page.textItems.map((item) => [item.id, item])),
    ]),
  )
  const y = (line: ExtractedValue<ExtractedLine>) =>
    Math.max(
      ...line.sourceItemIds.flatMap(
        (id) => itemsByPage.get(line.page)?.get(id)?.boundingBox?.y ?? [],
      ),
      -Infinity,
    )
  return lines.sort(
    (a, b) =>
      (pageOrder.get(a.page) ?? 0) - (pageOrder.get(b.page) ?? 0) ||
      y(b) - y(a),
  )
}
