import type { BoundingBox, DocumentPage, DocumentTextItem } from '@app/pdf-core'
import type { ExtractedValue } from './contracts'

export function evidence<T>(
  value: T,
  page: DocumentPage,
  item: DocumentTextItem,
): ExtractedValue<T> {
  return {
    value,
    certainty: 'medium',
    page: page.number,
    sourceText: item.text,
    sourceItemIds: [item.id],
    ...(item.boundingBox ? { boundingBox: item.boundingBox } : {}),
  }
}

// PDF boxes use bottom-left coordinates. Pair only a right-hand value on the
// same row or a value immediately below the label in the same column.
export function association(
  label: BoundingBox | undefined,
  value: BoundingBox | undefined,
): number | undefined {
  if (!label || !value) return undefined
  const labelCenter = label.y + label.height / 2
  const valueCenter = value.y + value.height / 2
  const rowTolerance = Math.max(4, Math.min(label.height, value.height) * 0.6)
  const vertical = Math.abs(labelCenter - valueCenter)
  const horizontalGap = Math.max(0, value.x - (label.x + label.width))
  if (vertical <= rowTolerance && value.x >= label.x && horizontalGap <= 90)
    return vertical * 2 + horizontalGap
  const verticalGap = label.y - (value.y + value.height)
  const overlap =
    Math.min(label.x + label.width, value.x + value.width) -
    Math.max(label.x, value.x)
  if (
    valueCenter < labelCenter &&
    verticalGap >= -rowTolerance &&
    verticalGap <= 24 &&
    (overlap > 0 || Math.abs(label.x - value.x) <= 12)
  )
    return 40 + Math.max(0, verticalGap) * 2 + Math.abs(label.x - value.x)
  return undefined
}
