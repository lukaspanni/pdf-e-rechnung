import { extractAddressBlocks } from './addresses'
import { createExtractionContext } from './context'
import {
  extractHeaderCurrencies,
  extractHeaderDates,
  extractHeaderNumbers,
} from './header-fields'
import type {
  DocumentModel,
  DocumentPage,
  DocumentTextItem,
} from '@app/pdf-core'
import type { ExtractionContext } from './context'
import type { ExtractedValue, InvoiceExtractionCandidates } from './contracts'

const labels = {
  vatIds: /\b(?:vat\s*(?:id|no\.?)|ust\s*-?\s*id(?:nr\.?)?)\b/i,
  ibans: /\biban\b/i,
  seller:
    /\b(?:seller|supplier|vendor|verkäufer|lieferant|rechnungssteller)\b/i,
  buyer: /\b(?:buyer|bill\s*to|customer|kunde|rechnungsempfänger)\b/i,
}

const currencies: Record<string, string> = {
  '€': 'EUR',
  EUR: 'EUR',
  USD: 'USD',
  $: 'USD',
  GBP: 'GBP',
  '£': 'GBP',
  CHF: 'CHF',
}
const ibanPattern = /\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]){11,30}\b/gi
const vatIdPattern = /\bDE\s?\d{9}\b/gi

export function normalizeIban(value: string): string | null {
  const normalized = value.replace(/[ -]/g, '').toUpperCase()
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(normalized)) return null
  const rearranged = `${normalized.slice(4)}${normalized.slice(0, 4)}`
  let remainder = 0
  for (const character of rearranged)
    for (const digit of /[A-Z]/.test(character)
      ? String(character.charCodeAt(0) - 55)
      : character)
      remainder = (remainder * 10 + Number(digit)) % 97
  return remainder === 1 ? normalized : null
}
export function normalizeVatId(value: string): string | null {
  const normalized = value.replace(/\s/g, '').toUpperCase()
  vatIdPattern.lastIndex = 0
  return /^DE\d{9}$/.test(normalized) && vatIdPattern.test(normalized)
    ? normalized
    : null
}
export function parseDate(value: string): string | null {
  const [first, second, third] = value.split(/[./-]/)
  if (!first || !second || !third) return null
  const [year, month, day] =
    first.length === 4
      ? [Number(first), Number(second), Number(third)]
      : [Number(third), Number(second), Number(first)]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`
    : null
}
export function parseAmount(value: string): number | null {
  const compact = value.replace(/\s/g, '')
  if (!/^\d+(?:[.,]\d+)*$/.test(compact)) return null
  const separators = [...compact.matchAll(/[.,]/g)]
  const lastSeparator = separators.at(-1)?.index ?? -1
  const fractionLength = compact.length - lastSeparator - 1
  if (lastSeparator >= 0 && fractionLength !== 2 && fractionLength !== 3)
    return null
  const hasDecimal = lastSeparator >= 0 && fractionLength === 2
  const whole = hasDecimal
    ? compact.slice(0, lastSeparator).replace(/[.,]/g, '')
    : compact.replace(/[.,]/g, '')
  const grouped = hasDecimal ? compact.slice(0, lastSeparator) : compact
  if (/[.,]/.test(grouped) && !/^\d{1,3}([.,])\d{3}(?:\1\d{3})*$/.test(grouped))
    return null
  if (hasDecimal && grouped.includes(compact[lastSeparator]!)) return null
  const fraction = hasDecimal ? compact.slice(lastSeparator + 1) : ''
  const minor = Number(`${whole}${fraction.padEnd(2, '0')}`)
  return Number.isSafeInteger(minor) ? minor : null
}
export function parseTaxRate(value: string): number | null {
  const rate = Number(value.replace(',', '.').replace('%', '').trim())
  return Number.isFinite(rate) && rate >= 0 && rate <= 100 ? rate : null
}
export function normalizeCurrency(value: string): string | null {
  return currencies[value.toUpperCase()] ?? null
}

function candidate<T>(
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
function labelled<T>(
  values: Array<ExtractedValue<T>>,
  pages: ReadonlyArray<DocumentPage>,
  pattern: RegExp,
): Array<ExtractedValue<T>> {
  return values
    .map((value) => {
      const valuePage = pages.find((page) => page.number === value.page)
      const inlineLabel = valuePage?.textItems.find(
        (item) => item.id === value.sourceItemIds[0] && pattern.test(item.text),
      )
      const nearby = valuePage?.textItems.flatMap((item) => {
        if (!pattern.test(item.text) || !item.boundingBox || !value.boundingBox)
          return []
        const verticalDistance = Math.abs(
          item.boundingBox.y - value.boundingBox.y,
        )
        const horizontalDistance = Math.max(
          0,
          item.boundingBox.x - (value.boundingBox.x + value.boundingBox.width),
          value.boundingBox.x - (item.boundingBox.x + item.boundingBox.width),
        )
        if (verticalDistance > 12 || horizontalDistance > 180) return []
        return [{ item, score: verticalDistance * 10 + horizontalDistance }]
      })
      const near = inlineLabel
        ? { item: inlineLabel, score: 0 }
        : nearby?.sort((a, b) => a.score - b.score)[0]
      const labelDistance = near?.score ?? Infinity
      return near
        ? {
            ...value,
            certainty: 'high' as const,
            label: near.item.text,
            labelDistance,
          }
        : value
    })
    .sort(
      (a, b) =>
        Number(b.certainty === 'high') - Number(a.certainty === 'high') ||
        (a.labelDistance ?? Infinity) - (b.labelDistance ?? Infinity),
    )
}
function extractValues<T>(
  pages: ReadonlyArray<DocumentPage>,
  pattern: RegExp,
  parse: (text: string, item: DocumentTextItem) => T | null,
) {
  return pages.flatMap((page) =>
    page.textItems.flatMap((item) => {
      pattern.lastIndex = 0
      return Array.from(item.text.matchAll(pattern)).flatMap((match) => {
        const value = parse(match[0], item)
        return value === null ? [] : [candidate(value, page, item)]
      })
    }),
  )
}
function unique<T>(items: Array<ExtractedValue<T>>) {
  const found = new Map<string, ExtractedValue<T>>()
  for (const item of items) {
    const key = JSON.stringify(item.value)
    if (!found.has(key) || item.certainty === 'high') found.set(key, item)
  }
  return [...found.values()]
}
function uniqueHeaderValues<T>(items: Array<ExtractedValue<T>>) {
  const found = new Map<string, ExtractedValue<T>>()
  for (const item of items) {
    const key = JSON.stringify(item.value)
    const existing = found.get(key)
    if (
      !existing ||
      Number(item.certainty === 'high') >
        Number(existing.certainty === 'high') ||
      (Number(item.certainty === 'high') ===
        Number(existing.certainty === 'high') &&
        (item.labelDistance ?? Infinity) < (existing.labelDistance ?? Infinity))
    )
      found.set(key, item)
  }
  return [...found.values()]
}
export function extractDocumentCandidates(
  input: ExtractionContext | DocumentModel,
  options: { invoiceNumberPatterns?: ReadonlyArray<string> } = {},
): Omit<
  InvoiceExtractionCandidates,
  | 'lines'
  | 'paymentTerms'
  | 'amounts'
  | 'taxRates'
  | 'vatRows'
  | 'netTotals'
  | 'taxTotals'
  | 'grossTotals'
> {
  const context = 'document' in input ? input : createExtractionContext(input)
  const pages = context.pages
  const ibans = labelled(
    extractValues(pages, ibanPattern, normalizeIban),
    pages,
    labels.ibans,
  )
  const vatIds = labelled(
    extractValues(pages, vatIdPattern, normalizeVatId),
    pages,
    labels.vatIds,
  )
  const {
    dates,
    deliveryDates,
    dueDates: explicitDueDates,
  } = extractHeaderDates(context, parseDate)
  const currenciesFound = extractHeaderCurrencies(
    context,
    normalizeCurrency,
    parseAmount,
  )
  const parties = extractAddressBlocks(context)
  return {
    ibans: unique(ibans),
    vatIds: unique(vatIds),
    dates: uniqueHeaderValues(dates),
    deliveryDates: uniqueHeaderValues(deliveryDates),
    currencies: uniqueHeaderValues(currenciesFound),
    invoiceNumbers: uniqueHeaderValues(
      extractHeaderNumbers(context, options.invoiceNumberPatterns),
    ),
    dueDates: uniqueHeaderValues(explicitDueDates.filter((entry) => {
      const conditional = /\b(?:skonto|rabatt|discount|wenn|falls|sofern|if|provided|bei)\b|%/i
      return !conditional.test(entry.label ?? '') &&
        !context.lines.some((line) => line.page === entry.page && conditional.test(line.text) && line.items.some((item) => entry.sourceItemIds.includes(item.id)))
    })),
    sellerBlocks: parties.seller,
    buyerBlocks: parties.buyer,
  }
}
