import type { DraftField } from '@app/invoice-core'
import type { ExtractedValue } from './contracts'

export function field<T>(item?: ExtractedValue<T>): DraftField<T> {
  return item
    ? {
        value: item.value,
        extractedValue: item.value,
        originalExtractedValue: item.value,
        extractionMethod: 'deterministic',
        confidence: item.certainty,
        status: item.certainty === 'high' ? 'extracted' : 'uncertain',
        source: {
          page: item.page,
          sourceText: item.sourceText,
          sourceItemIds: item.sourceItemIds,
          ...(item.textSegments ? { textSegments: item.textSegments } : {}),
          ...(item.boundingBox ? { boundingBox: item.boundingBox } : {}),
          ...(item.label ? { label: item.label } : {}),
          ...(item.provenance ? { provenance: item.provenance } : {}),
          ...(item.alternateLocations?.length
            ? { fragments: item.alternateLocations }
            : {}),
        },
      }
    : { status: 'missing' }
}

/** Keep other readings available to the reviewer with their own PDF evidence. */
export function fieldWithAlternatives<T>(
  items: ReadonlyArray<ExtractedValue<T>>,
): DraftField<T> {
  const [selected, ...others] = items
  const result = field(selected)
  if (others.length)
    result.alternatives = others.map((item) => {
      const source = field(item).source
      return {
        value: item.value,
        ...(item.label ? { label: item.label } : {}),
        ...(source ? { source } : {}),
      }
    })
  return result
}
