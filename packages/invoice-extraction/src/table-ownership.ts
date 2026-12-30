import { hasSectionLabel } from './table-sections'
import { extractHeaderlessRows } from './headerless-lines'
import type { ExtractionContext, ExtractionLine } from './context'
import type {
  ExtractedLine,
  ExtractedValue,
  LineItemExtractionOptions,
} from './line-items'

export type TableInterval = {
  page: number
  kind: 'unowned' | 'headed' | 'unknown'
  lines: Array<ExtractionLine>
}

/**
 * Partition a page in reading order. Once a section ends a table, subsequent
 * unheaded material is unknown: it may be a summary rather than positions.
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

export function extractUnownedPrefix(
  context: ExtractionContext,
  options: LineItemExtractionOptions,
  bestHeader: (line: ExtractionLine) => unknown,
  positionOwned: ReadonlySet<string>,
): Array<ExtractedValue<ExtractedLine>> {
  if (options.includeHeaderless === false) return []
  // On later pages a prefix may belong to an inherited table. Restrict the
  // new inference to single-page documents so copies cannot be extracted
  // asymmetrically while that ownership remains unknown.
  if (context.pages.length !== 1) return []
  const page = context.pages[0]
  if (!page) return []
  const intervals = tableIntervals(
    page.number,
    context.lines.filter((line) => line.page === page.number),
    (line) => Boolean(bestHeader(line)),
    positionOwned,
  )
  const prefix = intervals[0]
  if (prefix?.kind !== 'unowned' || intervals[1]?.kind !== 'headed') return []
  return extractHeaderlessRows(page, context, undefined, prefix.lines)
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
