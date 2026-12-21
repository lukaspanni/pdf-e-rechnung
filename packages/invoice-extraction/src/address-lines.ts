import type { BoundingBox, DocumentPage, DocumentTextItem } from '@app/pdf-core'

export type AddressLine = {
  text: string
  items: Array<DocumentTextItem>
  box: BoundingBox
}

type MeasuredItem = { item: DocumentTextItem; box: BoundingBox }

export function unionAddressBoxes(
  boxes: ReadonlyArray<BoundingBox>,
): BoundingBox {
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  const right = Math.max(...boxes.map((box) => box.x + box.width))
  const top = Math.max(...boxes.map((box) => box.y + box.height))
  return { x, y, width: right - x, height: top - y }
}

/** Split visual rows at column gaps; never synthesize PDF text items. */
export function addressLines(page: DocumentPage): Array<AddressLine> {
  const items = page.textItems
    .flatMap((item): Array<MeasuredItem> => {
      const box = item.boundingBox
      return box && item.text.trim() ? [{ item, box }] : []
    })
    .sort(
      (a, b) =>
        b.box.y - a.box.y ||
        a.box.x - b.box.x ||
        a.item.id.localeCompare(b.item.id),
    )
  const rows: Array<Array<MeasuredItem>> = []
  for (const item of items) {
    const row = rows.find((other) => {
      const first = other[0]
      return first !== undefined && Math.abs(first.box.y - item.box.y) <= 3
    })
    if (row) row.push(item)
    else rows.push([item])
  }
  return rows.flatMap((row) => {
    const chunks: Array<Array<MeasuredItem>> = []
    let activeChunk: Array<MeasuredItem> = []
    for (const item of row.sort((a, b) => a.box.x - b.box.x)) {
      const previous = activeChunk.at(-1)
      const gap = previous
        ? item.box.x - (previous.box.x + previous.box.width)
        : Infinity
      if (previous && gap >= -2 && gap <= 18) activeChunk.push(item)
      else {
        activeChunk = [item]
        chunks.push(activeChunk)
      }
    }
    return chunks.map((chunk) => ({
      text: chunk.map(({ item }) => item.text.trim()).join(' '),
      items: chunk.map(({ item }) => item),
      box: unionAddressBoxes(chunk.map(({ box }) => box)),
    }))
  })
}

export const streetPattern =
  /^\p{L}[\p{L}\p{M}.'’-]*(?:\s+\p{L}[\p{L}\p{M}.'’-]*)*\s+\d+[a-z]?(?:\s*[-/]\s*\d+[a-z]?)?$/iu
export const postalCityPattern =
  /^\d{4,6}\s+\p{L}[\p{L}\p{M}.'’-]*(?:\s+\p{L}[\p{L}\p{M}.'’-]*){0,3}$/u
export const cityPattern =
  /^\p{L}[\p{L}\p{M}.'’-]*(?:\s+\p{L}[\p{L}\p{M}.'’-]*){0,3}$/u
export const headingPattern =
  /^(?:seller|sender|absender|supplier|vendor|verkäufer|lieferant|rechnungssteller|buyer|bill\s*to|rechnungsempfänger)\s*:?$/i
const metadataPattern =
  /^(?:customer|kunde|kunden[-\s]*(?:nummer|nr\.?|referenz|id)|customer\s*(?:id|no\.?|number|reference)|reference|referenz|invoice|rechnung|datum|date)(?:\s*[:#-]|\s*$|\s+\d)/i
const prosePattern =
  /\b(?:vielen dank|bitte|überweisen|zahlbar|rechnungssumme|thank you|please|payment)\b/i

export function plausibleName(text: string): boolean {
  return (
    text.length >= 3 &&
    text.length <= 70 &&
    !/\d|[:•|]/.test(text) &&
    !headingPattern.test(text) &&
    !metadataPattern.test(text) &&
    !prosePattern.test(text) &&
    /^[\p{L}\p{M}&.,'’()\-\s]+$/u.test(text) &&
    text.split(/\s+/).length <= 7
  )
}

export function plausibleContinuation(text: string): boolean {
  return (
    text.length <= 55 &&
    !headingPattern.test(text) &&
    !metadataPattern.test(text) &&
    !prosePattern.test(text) &&
    !postalCityPattern.test(text) &&
    /^(?:gebäude|haus|etage|stock|building|floor|suite|c\/o|attn|z\.?\s*hd\.?)[\p{L}\p{M}\d.,/'’()\-\s]*$/iu.test(
      text,
    )
  )
}

/** The closest line in a narrow column, with no jumping over intervening text. */
export function adjacentLine(
  lines: ReadonlyArray<AddressLine>,
  line: AddressLine,
  direction: 'above' | 'below',
): AddressLine | undefined {
  const alignment = (other: AddressLine) =>
    Math.min(
      Math.abs(other.box.x - line.box.x),
      Math.abs(other.box.x - line.box.x) <= 80
        ? Math.abs(
            other.box.x + other.box.width - (line.box.x + line.box.width),
          )
        : Infinity,
    )
  return lines
    .filter((other) => {
      const distance =
        direction === 'above'
          ? other.box.y - line.box.y
          : line.box.y - other.box.y
      return distance > 3 && distance <= 24 && alignment(other) <= 20
    })
    .sort(
      (a, b) =>
        Math.abs(a.box.y - line.box.y) - Math.abs(b.box.y - line.box.y) ||
        alignment(a) - alignment(b) ||
        a.box.x - b.box.x,
    )[0]
}
