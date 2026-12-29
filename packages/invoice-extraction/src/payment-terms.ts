import { createExtractionContext } from './context'
import type {
  DocumentModel,
  DocumentPage,
  DocumentTextItem,
} from '@app/pdf-core'
import type { ExtractionContext } from './context'
import type { ExtractedValue } from './contracts'

const labelPattern = /\b(?:payment\s*terms?|zahlungs(?:bedingungen|ziel))\b/i
const prosePattern =
  /\b(?:(?:zahlbar\s+)?innerhalb\s+(?:von\s+)?\d{1,3}\s+(?:kalender)?tagen(?:\s+ohne\s+abzug)?|(?:payable\s+)?within\s+\d{1,3}\s+(?:calendar\s+)?days?(?:\s+without\s+deduction)?)\b/gi

const discount = /\bskonto\b/i
const netCondition = /\b(?:netto|ohne\s+abzug|zahlbar|fällig|due|payable)\b/i
const period = /\b\d{1,3}\s+(?:kalender)?tage[n]?\b/i
const absolute =
  /\b(?:bis(?:\s+zum)?|fällig\s+am|zahlbar\s+am|due\s+(?:by|on)|payable\s+by)\s+(?:\d{1,2}\s*[./]\s*\d{1,2}\s*[./]\s*\d{4}|\d{4}\s*-\s*\d{2}\s*-\s*\d{2})\b/i
const hasDeadline = (text: string) => period.test(text) || absolute.test(text)
const unrelatedDateContext =
  /\b(?:liefer(?:ung|datum|termin)|leistungs(?:datum|zeitraum|termin)|bestell(?:ung|datum|termin)|order\s*(?:date|delivery)|delivery|service\s*(?:date|period))\b/i
const standaloneNet =
  /^(?:\d{1,3}\s+(?:kalender)?tage[n]?\s+netto|net(?:to)?\s+\d{1,3}(?:\s+days?)?)[.!]?$/i

function paymentRows(context: ExtractionContext) {
  return context.lines.flatMap((line) => {
    const groups: Array<Array<DocumentTextItem>> = []
    for (const item of line.items) {
      const previous = groups.at(-1)?.at(-1)?.boundingBox
      const gap =
        previous && item.boundingBox
          ? item.boundingBox.x - (previous.x + previous.width)
          : Infinity
      const groupText =
        groups
          .at(-1)
          ?.map((part) => part.text)
          .join(' ') ?? ''
      if (
        gap <= 180 ||
        (gap <= 260 &&
          period.test(groupText) &&
          /^(?:\d[\d., ]*\s*(?:EUR|€)?|EUR|€)$/i.test(item.text.trim()))
      )
        groups.at(-1)?.push(item)
      else groups.push([item])
    }
    return groups.map((items) => ({
      page: line.page,
      items,
      text: items
        .map((item) => item.text.trim())
        .filter(Boolean)
        .join(' '),
      box: items[0]?.boundingBox,
    }))
  })
}

type PaymentRow = ReturnType<typeof paymentRows>[number]
const adjacent = (first: PaymentRow, second: PaymentRow | undefined) =>
  Boolean(
    first.box &&
    second?.box &&
    first.page === second.page &&
    first.box.y - second.box.y > 0 &&
    first.box.y - second.box.y <= 26 &&
    Math.abs(first.box.x - second.box.x) <= 80,
  )

/** Payment rows are kept whole: their printed amounts and qualifiers matter. */
function paymentPassages(
  context: ExtractionContext,
): Array<ExtractedValue<string>> {
  const rows = paymentRows(context)
  const result: Array<ExtractedValue<string>> = []
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]!
    const chosen = [row]
    let combined = row.text
    let next = rows[index + 1]
    if (
      (!hasDeadline(combined) || !discount.test(combined)) &&
      next &&
      adjacent(row, next) &&
      /\b(?:innerhalb|zahlbar|bis)\b/i.test(combined) &&
      hasDeadline(`${combined} ${next.text}`) &&
      discount.test(`${combined} ${next.text}`)
    ) {
      chosen.push(next)
      combined += ` ${next.text}`
      index++
    }
    if (!discount.test(combined) || !hasDeadline(combined)) continue
    next = rows[index + 1]
    if (
      next &&
      adjacent(chosen[chosen.length - 1]!, next) &&
      hasDeadline(next.text) &&
      netCondition.test(next.text)
    ) {
      chosen.push(next)
      index++
    }
    const items = chosen.flatMap((part) => part.items)
    const sourceText = chosen.map((part) => part.text).join('\n')
    const value = sourceText
      .replace(labelPattern, '')
      .replace(/^[\s:#.-]+/, '')
      .trim()
    result.push(
      candidate(
        value,
        row.page,
        sourceText,
        items,
        labelPattern.test(row.text) ? row.text : undefined,
      ),
    )
  }
  return result
}

function completeProse(
  context: ExtractionContext,
): Array<ExtractedValue<string>> {
  const rows = paymentRows(context)
  return rows.flatMap((row, index) => {
    prosePattern.lastIndex = 0
    if (
      (!prosePattern.test(row.text) &&
        !standaloneNet.test(row.text) &&
        !(
          absolute.test(row.text) &&
          netCondition.test(row.text) &&
          !unrelatedDateContext.test(row.text)
        )) ||
      discount.test(row.text)
    )
      return []
    const previous = rows[index - 1]
    const next = rows[index + 1]
    const introduction =
      previous &&
      adjacent(previous, row) &&
      /(?:rechnungssumme|rechnungsbetrag|invoice\s+amount).*?(?:überweis|pay)/i.test(
        previous.text,
      )
    const continuation =
      next &&
      adjacent(row, next) &&
      (/^(?:auf\s+(?:mein|unser|das|ein)|unter\s+nennung|to\s+(?:our|the)\s+account)\b/i.test(
        next.text,
      ) ||
        (/\bunter\s+nennung\s*$/i.test(row.text) &&
          /^der\s+rechnungsnummer\b/i.test(next.text)))
    const tail = rows[index + 2]
    const continuationTail =
      continuation &&
      tail &&
      adjacent(next, tail) &&
      /\bunter\s+nennung\s*$/i.test(next.text) &&
      /^der\s+rechnungsnummer\b/i.test(tail.text)
    const chosen = [
      ...(introduction ? [previous] : []),
      row,
      ...(continuation ? [next] : []),
      ...(continuationTail ? [tail] : []),
    ]
    const sourceText = chosen.map((part) => part.text).join('\n')
    return [
      candidate(
        sourceText,
        row.page,
        sourceText,
        chosen.flatMap((part) => part.items),
      ),
    ]
  })
}

function candidate(
  value: string,
  page: number,
  sourceText: string,
  sourceItems: ReadonlyArray<DocumentTextItem>,
  label?: string,
  certainty?: ExtractedValue<string>['certainty'],
): ExtractedValue<string> {
  const boxes = sourceItems.flatMap((item) =>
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
  let cursor = 0
  const textSegments = sourceItems.flatMap((item) => {
    const text = item.text.trim()
    if (!text) return []
    const start = sourceText.indexOf(text, cursor)
    if (start < 0) return []
    cursor = start + text.length
    return [
      {
        start,
        end: cursor,
        itemId: item.id,
        ...(item.boundingBox ? { boundingBox: item.boundingBox } : {}),
      },
    ]
  })
  return {
    value,
    certainty: certainty ?? (label ? 'high' : 'medium'),
    page,
    sourceText,
    sourceItemIds: sourceItems.map((item) => item.id),
    ...(textSegments.length ? { textSegments } : {}),
    ...(label ? { label } : {}),
    ...(boundingBox ? { boundingBox } : {}),
  }
}

function unique(candidates: Array<ExtractedValue<string>>) {
  const found = new Map<string, ExtractedValue<string>>()
  for (const item of candidates) {
    const previous = found.get(item.value)
    if (
      !previous ||
      (!previous.label && item.label) ||
      (Boolean(previous.label) === Boolean(item.label) &&
        item.certainty === 'high')
    )
      found.set(item.value, item)
  }
  return [...found.values()]
}

function termsPriority(entry: ExtractedValue<string>) {
  if (entry.label) return 3
  if (discount.test(entry.value)) return 2
  return absolute.test(entry.value) ? 0 : 1
}

const termsValue =
  /\b(?:net(?:to)?|tage[n]?|days?|sofort|immediately|vorkasse|advance|receipt|skonto|discount|zahlbar|payable|fällig|due|überweisung|bank\s*transfer)\b/i
const competingLabel =
  /\b(?:rechnungsdatum|invoice\s*date|lieferdatum|leistungsdatum|due\s*date|fälligkeitsdatum|rechnungsnummer|invoice\s*(?:no|number)|kundennummer|customer\s*(?:no|number)|iban|gesamtbetrag|grand\s*total)\b/i

function termDistance(label: DocumentTextItem, value: DocumentTextItem) {
  const a = label.boundingBox
  const b = value.boundingBox
  if (!a || !b || label.id === value.id) return undefined
  const vertical = Math.abs(a.y + a.height / 2 - b.y - b.height / 2)
  const tolerance = Math.max(4, Math.min(a.height, b.height) * 0.6)
  const gap = Math.max(0, b.x - (a.x + a.width))
  if (vertical <= tolerance && b.x >= a.x && gap <= 90)
    return vertical * 2 + gap
  const below = a.y - (b.y + b.height)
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

function labelledTerms(pages: ReadonlyArray<DocumentPage>) {
  return pages.flatMap((page) =>
    page.textItems.flatMap((item) => {
      if (!labelPattern.test(item.text)) return []
      const inlineValue = item.text
        .replace(labelPattern, '')
        .replace(/^[\s:#.-]+/, '')
        .trim()
      if (inlineValue)
        return [
          candidate(inlineValue, page.number, item.text, [item], item.text),
        ]
      const ranked = page.textItems
        .flatMap((value) => {
          if (
            !termsValue.test(value.text) ||
            labelPattern.test(value.text) ||
            competingLabel.test(value.text)
          )
            return []
          const score = termDistance(item, value)
          if (score === undefined) return []
          const other = Math.min(
            ...page.textItems.flatMap((label) => {
              if (
                label.id === item.id ||
                !(
                  labelPattern.test(label.text) ||
                  competingLabel.test(label.text)
                )
              )
                return []
              const distance = termDistance(label, value)
              return distance === undefined ? [] : [distance]
            }),
          )
          return other < score
            ? []
            : [{ value, score, tiedLabel: other === score }]
        })
        .sort(
          (a, b) =>
            a.score - b.score ||
            (b.value.boundingBox?.y ?? 0) - (a.value.boundingBox?.y ?? 0) ||
            (a.value.boundingBox?.x ?? 0) - (b.value.boundingBox?.x ?? 0) ||
            a.value.id.localeCompare(b.value.id),
        )
      const first = ranked[0]
      if (!first) {
        if (item.boundingBox) return []
        return page.textItems
          .filter(
            (value) =>
              !value.boundingBox &&
              value.id !== item.id &&
              termsValue.test(value.text) &&
              !labelPattern.test(value.text) &&
              !competingLabel.test(value.text),
          )
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((value) =>
            candidate(
              value.text.trim(),
              page.number,
              `${item.text} ${value.text}`,
              [item, value],
              item.text,
              'low',
            ),
          )
      }
      const tied = ranked.filter((entry) => entry.score === first.score)
      return tied.map(({ value, tiedLabel }) =>
        candidate(
          value.text.trim(),
          page.number,
          `${item.text} ${value.text}`,
          [item, value],
          item.text,
          tied.length > 1 || tiedLabel ? 'low' : 'high',
        ),
      )
    }),
  )
}

function proseFromRows(
  rows: ReadonlyArray<{
    page: number
    text: string
    items: ReadonlyArray<DocumentTextItem>
  }>,
) {
  return rows.flatMap((row) => {
    prosePattern.lastIndex = 0
    return [...row.text.matchAll(prosePattern)].map((match) =>
      candidate(match[0], row.page, row.text, row.items),
    )
  })
}

export function extractPaymentTerms(
  input: ExtractionContext | DocumentModel,
): Array<ExtractedValue<string>> {
  const context = 'document' in input ? input : createExtractionContext(input)
  const lineCandidates = proseFromRows(context.lines)
  const blockCandidates = proseFromRows(
    context.blocks.map((block) => ({
      page: block.page,
      text: block.text,
      items: block.lines.flatMap((line) => line.items),
    })),
  )
  const passages = [...paymentPassages(context), ...completeProse(context)]
  const unboxed = context.pages.flatMap((page) =>
    page.textItems.flatMap((item) =>
      !item.boundingBox &&
      (standaloneNet.test(item.text.trim()) ||
        (absolute.test(item.text) &&
          (discount.test(item.text) ||
            (netCondition.test(item.text) &&
              !unrelatedDateContext.test(item.text)))))
        ? [candidate(item.text.trim(), page.number, item.text, [item])]
        : [],
    ),
  )
  return unique([
    ...passages,
    ...unboxed,
    ...labelledTerms(context.pages),
    ...lineCandidates,
    ...blockCandidates,
  ])
    .filter(
      (entry) =>
        !passages.some(
          (passage) =>
            passage !== entry &&
            passage.page === entry.page &&
            passage.value !== entry.value &&
            passage.value.includes(entry.value) &&
            entry.sourceItemIds.some((id) =>
              passage.sourceItemIds.includes(id),
            ),
        ),
    )
    .sort((a, b) => termsPriority(b) - termsPriority(a))
}
