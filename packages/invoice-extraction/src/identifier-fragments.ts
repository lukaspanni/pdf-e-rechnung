import type { DocumentTextItem } from '@app/pdf-core'
import type { ExtractionContext } from './context'
import type { ExtractedValue } from './contracts'

/** Join only a single, tightly spaced horizontal run on the same page. */
export function extractSplitIdentifiers(
  context: ExtractionContext,
  parse: (value: string) => string | null,
): Array<ExtractedValue<string>> {
  return context.lines.flatMap((line) => {
    const items = line.items.filter((item) => item.boundingBox)
    return items.flatMap((first, index) => {
      const start =
        /^(?:(?:IBAN|VAT\s*(?:ID|NO\.?|NUMBER)|UST\s*-?\s*ID(?:NR\.?)?)\s*[:#]?\s*)?([A-Z]{2}[A-Z0-9\s]{0,16})$/i.exec(
          first.text.trim(),
        )
      if (!start?.[1] || !first.boundingBox) return []
      const selected: Array<DocumentTextItem> = [first]
      let text = start[1].replace(/\s/g, '')
      if (parse(text)) return []
      let previous = first
      for (const next of items.slice(index + 1)) {
        const left = previous.boundingBox!
        const right = next.boundingBox!
        const gap = right.x - (left.x + left.width)
        if (gap < 0 || gap > 12 || Math.abs(right.y - left.y) > 3) break
        const fragment = next.text.trim()
        if (!/^[A-Z0-9]+(?:\s+[A-Z0-9]+)*$/i.test(fragment)) break
        text += fragment.replace(/\s/g, '')
        if (text.length > 34) break
        selected.push(next)
        previous = next
      }
      if (selected.length < 2) return []
      const value = parse(text)
      if (!value) return []
      const boxes = selected.map((item) => item.boundingBox!)
      const x = Math.min(...boxes.map((box) => box.x))
      const y = Math.min(...boxes.map((box) => box.y))
      return [
        {
          value,
          certainty: 'medium' as const,
          page: line.page,
          sourceText: selected.map((item) => item.text).join(' '),
          sourceItemIds: selected.map((item) => item.id),
          boundingBox: {
            x,
            y,
            width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
            height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
          },
        },
      ]
    })
  })
}
