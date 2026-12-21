import type { FieldSource } from '@app/invoice-core'
import type { DocumentTextItem } from '@app/pdf-core'
import type { ExtractedValue } from './contracts'

export type Span = { start: number; end: number }
export type Row = {
  page: number
  text: string
  spans: Array<Span & { item: DocumentTextItem }>
}

/** An unrecognized indication cannot establish a complete summary. */
export function hasUnresolvedSummaryEvidence(
  rows: ReadonlyArray<Row>,
  candidates: ReadonlyArray<ExtractedValue<unknown>>,
  isIndication: (text: string) => boolean,
): boolean {
  return rows.some(
    (row) =>
      isIndication(row.text.trim()) &&
      !candidates.some(
        (candidate) =>
          candidate.page === row.page &&
          candidate.sourceItemIds.some((id) =>
            row.spans.some((span) => span.item.id === id),
          ),
      ),
  )
}

export const candidateLocation = (
  item: ExtractedValue<unknown>,
): FieldSource => ({
  page: item.page,
  sourceText: item.sourceText,
  sourceItemIds: item.sourceItemIds,
  ...(item.textSegments ? { textSegments: item.textSegments } : {}),
  ...(item.boundingBox ? { boundingBox: item.boundingBox } : {}),
  ...(item.label ? { label: item.label } : {}),
  ...(item.provenance ? { provenance: item.provenance } : {}),
})

export function evidence<T>(
  row: Row,
  value: T,
  parts: ReadonlyArray<Span>,
  label: string,
): ExtractedValue<T> {
  const selected = row.spans.filter((span) =>
    parts.some((part) => span.start < part.end && span.end > part.start),
  )
  const boxes = selected.flatMap(({ item }) =>
    item.boundingBox ? [item.boundingBox] : [],
  )
  const left = Math.min(...boxes.map((box) => box.x))
  const bottom = Math.min(...boxes.map((box) => box.y))
  const right = Math.max(...boxes.map((box) => box.x + box.width))
  const top = Math.max(...boxes.map((box) => box.y + box.height))
  return {
    value,
    page: row.page,
    certainty: boxes.length === selected.length ? 'high' : 'medium',
    sourceText: selected.map(({ item }) => item.text).join(' '),
    sourceItemIds: selected.map(({ item }) => item.id),
    label,
    ...(boxes.length
      ? {
          boundingBox: {
            x: left,
            y: bottom,
            width: right - left,
            height: top - bottom,
          },
        }
      : {}),
  }
}

/** Separate glyph items form one label only when their boxes are adjacent. */
export function connectedLabel(row: Row, label: Span): boolean {
  const spans = row.spans.filter(
    (span) => span.start < label.end && span.end > label.start,
  )
  return spans.every((span, index) => {
    if (index === 0) return true
    const previous = spans[index - 1]!.item.boundingBox
    const current = span.item.boundingBox
    if (!previous || !current) return false
    const gap = current.x - (previous.x + previous.width)
    return gap <= Math.max(16, previous.height * 1.5, current.height * 1.5)
  })
}

/** Use item geometry only when the two spans really occupy different items. */
export function horizontalGap(
  row: Row,
  first: Span,
  second: Span,
): number | undefined {
  const boxes = (part: Span) =>
    row.spans
      .filter((span) => span.start < part.end && span.end > part.start)
      .flatMap(({ item }) => (item.boundingBox ? [item.boundingBox] : []))
  const a = boxes(first)
  const b = boxes(second)
  if (!a.length || !b.length) return undefined
  return Math.min(
    ...a.flatMap((left) =>
      b.map((right) =>
        Math.max(
          0,
          left.x - right.x - right.width,
          right.x - left.x - left.width,
        ),
      ),
    ),
  )
}

export function labelX(row: Row, pattern: RegExp): number | undefined {
  const match = pattern.exec(row.text.trimStart())
  if (!match) return undefined
  const start = row.text.length - row.text.trimStart().length + match.index
  return row.spans.find((span) => span.start <= start && span.end > start)?.item
    .boundingBox?.x
}

/** Horizontal extent of the original items containing a matched label. */
export function labelBounds(row: Row, pattern: RegExp) {
  const text = row.text.trimStart()
  const match = pattern.exec(text)
  if (!match) return undefined
  const start = row.text.length - text.length + match.index
  const end = start + match[0].length
  const boxes = row.spans
    .filter((span) => span.start < end && span.end > start)
    .flatMap(({ item }) => (item.boundingBox ? [item.boundingBox] : []))
  if (!boxes.length) return undefined
  return {
    left: Math.min(...boxes.map((box) => box.x)),
    right: Math.max(...boxes.map((box) => box.x + box.width)),
  }
}
