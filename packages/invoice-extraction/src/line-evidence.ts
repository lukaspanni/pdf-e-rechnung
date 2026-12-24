import type { FieldSource } from '@app/invoice-core'
import type { DocumentPage, DocumentTextItem } from '@app/pdf-core'
import type {
  ExtractedLine,
  ExtractedValue,
  ExtractionCertainty,
} from './line-items'

export function sourceFor(
  page: number,
  items: ReadonlyArray<DocumentTextItem>,
): FieldSource {
  return {
    page,
    sourceText: items
      .map((item) => item.text.trim())
      .filter(Boolean)
      .join(' '),
    sourceItemIds: items.map((item) => item.id),
  }
}

/** A page-leading line without an anchor can belong to either neighbouring row. */
export function isLikelyContinuation(previous: string, text: string): boolean {
  const prior = previous.trim()
  const opens = (prior.match(/\(/g) ?? []).length
  const closes = (prior.match(/\)/g) ?? []).length
  return Boolean(text.trim()) && (/[-–(,/:]$/.test(prior) || opens > closes)
}

export function markAmbiguousContinuation(
  line: ExtractedValue<ExtractedLine>,
  source: FieldSource,
): void {
  line.value.hasAmbiguousCells = true
  line.alternateLocations = [...(line.alternateLocations ?? []), source]
}

export function sourceValue(
  value: ExtractedLine,
  page: DocumentPage,
  items: Array<DocumentTextItem>,
  certainty: ExtractionCertainty = 'medium',
): ExtractedValue<ExtractedLine> {
  const boxes = items.flatMap((item) =>
    item.boundingBox ? [item.boundingBox] : [],
  )
  const boundingBox = boxes.length
    ? {
        x: Math.min(...boxes.map((box) => box.x)),
        y: Math.min(...boxes.map((box) => box.y)),
        width:
          Math.max(...boxes.map((box) => box.x + box.width)) -
          Math.min(...boxes.map((box) => box.x)),
        height:
          Math.max(...boxes.map((box) => box.y + box.height)) -
          Math.min(...boxes.map((box) => box.y)),
      }
    : undefined
  return {
    value,
    certainty,
    page: page.number,
    sourceText: items.map((item) => item.text).join(' '),
    sourceItemIds: items.map((item) => item.id),
    ...(boundingBox ? { boundingBox } : {}),
  }
}
