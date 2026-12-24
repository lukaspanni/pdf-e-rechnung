import type { DocumentModel, DocumentTextItem } from '@app/pdf-core'

const paymentLabel =
  /^(?:zahlungsreferenz|zahlungs[-\s]*referenz|verwendungszweck|überweisungsreferenz|payment\s+reference|remittance\s+(?:reference|information))\b/i
const fallbackLabel =
  /^(?:kunden(?:bestell)?[-\s]*(?:nummer|nr\.?|id|referenz)|customer\s*(?:number|no\.?|id|reference)|bestell(?:ungs)?[-\s]*(?:nummer|nr\.?)|auftrags[-\s]*(?:nummer|nr\.?)|(?:purchase\s*)?order\s*(?:number|no\.?|#))(?=\s|[:#-]|$)/i
const genericLabel =
  /^(?:ihre\s+|your\s+)?(?:referenz|reference)(?:\s*(?:nummer|number|nr\.?|no\.?))?(?=\s|[:#-]|$)/i
const otherLabel =
  /^(?:rechnungs(?:nummer|datum)|invoice\s*(?:number|no\.?|date)|datum|date|iban|zahlungsbedingungen|payment\s*terms?)\b/i

function label(text: string) {
  const trimmed = text.trim()
  for (const [pattern, priority] of [
    [paymentLabel, 3],
    [fallbackLabel, 1],
    [genericLabel, 2],
  ] as const) {
    const match = trimmed.match(pattern)
    if (match) return { match: match[0], priority }
  }
  return undefined
}

/** Infer priority from actual printed context, not a model's confidence. */
export function referencePriority(text: string): number {
  return label(text)?.priority ?? 0
}

function identifier(text: string) {
  const value = text.trim().replace(/^[\s:#.-]+/, '')
  if (!/^(?=[A-Z0-9/_-]*\d)[A-Z0-9][A-Z0-9/_-]*$/i.test(value)) return undefined
  if (
    /^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})$/.test(value)
  )
    return undefined
  return value
}

function distance(labelItem: DocumentTextItem, valueItem: DocumentTextItem) {
  const a = labelItem.boundingBox
  const b = valueItem.boundingBox
  if (!a || !b || labelItem.id === valueItem.id) return undefined
  const vertical = Math.abs(a.y + a.height / 2 - b.y - b.height / 2)
  const tolerance = Math.max(4, Math.min(a.height, b.height) * 0.6)
  const gap = Math.max(0, b.x - a.x - a.width)
  if (vertical <= tolerance && b.x >= a.x && gap <= 90)
    return vertical * 2 + gap
  const below = a.y - b.y - b.height
  const overlap = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  if (
    b.y < a.y &&
    below >= -tolerance &&
    below <= 24 &&
    (overlap > 0 || Math.abs(a.x - b.x) <= 12)
  )
    return 40 + Math.max(0, below) * 2 + Math.abs(a.x - b.x)
  return undefined
}

/** Printed identifiers retain both label and value evidence; raw item order is irrelevant. */
export function extractPaymentReferences(document: DocumentModel) {
  const references = document.pages.flatMap((page) =>
    page.textItems.flatMap((item) => {
      const matched = label(item.text)
      if (!matched) return []
      const suffix = item.text
        .trim()
        .slice(matched.match.length)
        .replace(/^[\s:#.-]+/, '')
      const inline = identifier(suffix)
      if (inline)
        return [
          {
            value: inline,
            priority: matched.priority,
            page: page.number,
            item,
            sourceItemIds: [item.id],
          },
        ]
      if (suffix) return []
      const choices = page.textItems
        .flatMap((valueItem) => {
          const value = identifier(valueItem.text)
          const score = distance(item, valueItem)
          if (!value || score === undefined) return []
          const other = Math.min(
            ...page.textItems.flatMap((competitor) => {
              if (
                competitor.id === item.id ||
                !(
                  label(competitor.text) ||
                  otherLabel.test(competitor.text.trim())
                )
              )
                return []
              const competingDistance = distance(competitor, valueItem)
              return competingDistance === undefined ? [] : [competingDistance]
            }),
          )
          return other < score
            ? []
            : [{ value, valueItem, score, tied: other === score }]
        })
        .sort(
          (a, b) =>
            a.score - b.score || a.valueItem.id.localeCompare(b.valueItem.id),
        )
      const first = choices[0]
      if (!first) return []
      return choices
        .filter((choice) => choice.score === first.score)
        .map((choice) => ({
          value: choice.value,
          priority: matched.priority,
          page: page.number,
          item,
          sourceItemIds: [item.id, choice.valueItem.id],
        }))
    }),
  )
  return references.sort(
    (a, b) =>
      b.priority - a.priority ||
      a.page - b.page ||
      (b.item.boundingBox?.y ?? 0) - (a.item.boundingBox?.y ?? 0) ||
      (a.item.boundingBox?.x ?? 0) - (b.item.boundingBox?.x ?? 0) ||
      a.item.id.localeCompare(b.item.id) ||
      a.value.localeCompare(b.value),
  )
}
