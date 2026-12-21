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
        !(absolute.test(row.text) && netCondition.test(row.text))) ||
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
    certainty: label ? 'high' : 'medium',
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
    if (!previous || item.certainty === 'high') found.set(item.value, item)
  }
  return [...found.values()]
}

function labelledTerms(pages: ReadonlyArray<DocumentPage>) {
  return pages.flatMap((page) =>
    page.textItems.flatMap((item, index) => {
      if (!labelPattern.test(item.text)) return []
      const inlineValue = item.text
        .replace(labelPattern, '')
        .replace(/^[\s:#.-]+/, '')
        .trim()
      const next = page.textItems[index + 1]
      const value = inlineValue || next?.text.trim()
      if (!value) return []
      return [
        candidate(
          value,
          page.number,
          [item.text, ...(inlineValue || !next ? [] : [next.text])].join(' '),
          inlineValue || !next ? [item] : [item, next],
          item.text,
        ),
      ]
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
      absolute.test(item.text) &&
      (discount.test(item.text) || netCondition.test(item.text))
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
  ]).filter(
    (entry) =>
      !passages.some(
        (passage) =>
          passage !== entry &&
          passage.page === entry.page &&
          passage.value !== entry.value &&
          passage.value.includes(entry.value) &&
          entry.sourceItemIds.some((id) => passage.sourceItemIds.includes(id)),
      ),
  )
}
