import { normalizeCurrency, parseAmount } from './document-fields'
import { attachSingleTaxSections } from './single-tax-section'
import {
  connectedLabel,
  evidence,
  hasUnresolvedSummaryEvidence,
  horizontalGap,
  labelBounds,
  labelX,
} from './summary-evidence'
import type { DocumentTextItem } from '@app/pdf-core'
import type { ExtractionContext, ExtractionLine } from './context'
import type { Row, Span } from './summary-evidence'
import type {
  ExtractedAmount,
  ExtractedValue,
  ExtractedVatRow,
} from './contracts'

type Token = Span & { minor: number; currency?: string; currencySpan?: Span }

const spaced = (word: string) => [...word].join('\\s*')
const net = new RegExp(
  `^(?:(?:${spaced('nettosumme')}|${spaced('nettobetrag')}|${spaced('netto')}|net\\s*(?:total|amount)|subtotal|${spaced('summe')})\\b(?:\\s*\\(\\s*netto\\s*\\))?)`,
  'i',
)
const gross = new RegExp(
  `^(?:${spaced('bruttosumme')}|${spaced('bruttobetrag')}|${spaced('brutto')}|gross\\s*(?:total|amount)|grand\\s*total|invoice\\s*total|rechnungsbetrag|${spaced('endbetrag')}|${spaced('gesamtbetrag')}|${spaced('gesamtsumme')}|${spaced('gesamt')})\\b`,
  'i',
)
const taxLabel = new RegExp(
  `\\b(?:${spaced('mehrwertsteuer')}|${spaced('umsatzsteuer')}|${spaced('steuerbetrag')}|${spaced('mwst')}\\.?|${spaced('ust')}\\.?|${spaced('vat')}|${spaced('tax')})(?!\\w)(?:\\s*(?:total|amount|gesamt))?`,
  'i',
)
const currency = /(?:\b(?:EUR|USD|GBP|CHF)\b|€|\$|£)/gi
const number = /(?<![\w.,/+-])\d+(?:[.,]\d+)*(?![\w.,/])/g
const rate = /(?<![\w.,/+-])\d{1,3}(?:[.,]\d{1,2})?\s*%/g
const moneyGap = /^\s*[:=]?\s*(?:(?:EUR|USD|GBP|CHF|€|\$|£)\s*)?$/i

function makeRow(page: number, items: ReadonlyArray<DocumentTextItem>): Row {
  let text = ''
  const spans: Row['spans'] = []
  for (const item of items) {
    if (!item.text.trim()) continue
    if (text) text += ' '
    const start = text.length
    text += item.text.normalize('NFKC')
    spans.push({ start, end: text.length, item })
  }
  return { page, text, spans }
}

function rows(context: ExtractionContext): Array<Row> {
  const boxed = context.lines.map((line: ExtractionLine) =>
    makeRow(line.page, line.items),
  )
  const unboxed = context.pages.flatMap((page) =>
    page.textItems
      .filter((item) => !item.boundingBox)
      .map((item) => makeRow(page.number, [item])),
  )
  return [...boxed, ...unboxed]
}

/** Generic labels need an adjacent, ordered summary, not just another page hit. */
function nearbySummaryRow(row: Row, other: Row, direction: 'above' | 'below') {
  const y = row.spans[0]?.item.boundingBox?.y
  const otherY = other.spans[0]?.item.boundingBox?.y
  if (row.page !== other.page || y === undefined || otherY === undefined)
    return false
  const distance = direction === 'above' ? otherY - y : y - otherY
  return distance > 0 && distance <= 100
}

function rateTokens(text: string): Array<Span & { basis: number }> {
  return [...text.matchAll(rate)].flatMap((match) => {
    // Signs can be separate PDF items; whitespace must not turn a negative
    // rate into a positive one.
    if (/[+-]\s*$/.test(text.slice(0, match.index))) return []
    const raw = match[0].replace('%', '').trim().replace(',', '.')
    const [whole, fraction = ''] = raw.split('.')
    const basis = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
    return basis <= 10000
      ? [{ start: match.index, end: match.index + match[0].length, basis }]
      : []
  })
}

function moneyTokens(text: string, rates: ReadonlyArray<Span>): Array<Token> {
  const currencies = [...text.matchAll(currency)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    value: normalizeCurrency(match[0]),
  }))
  return [...text.matchAll(number)].flatMap((match) => {
    const start = match.index
    const end = start + match[0].length
    if (rates.some((item) => start < item.end && end > item.start)) return []
    if (/^\s*(?:%|tage?n\b|days?\b)/i.test(text.slice(end))) return []
    // A single three-digit suffix is indistinguishable from unsupported
    // fractional precision without a known document locale.
    if (/^\d{1,3}[.,]\d{3}$/.test(match[0])) return []
    const minor = parseAmount(match[0])
    if (minor === null) return []
    const near = currencies.filter(
      (item) =>
        (item.start >= end && /^\s*$/.test(text.slice(end, item.start))) ||
        (item.end <= start && /^\s*$/.test(text.slice(item.end, start))),
    )
    const codes = [
      ...new Set(near.flatMap((item) => (item.value ? [item.value] : []))),
    ]
    if (codes.length > 1) return []
    return [
      {
        start,
        end,
        minor,
        ...(codes[0] ? { currency: codes[0], currencySpan: near[0] } : {}),
      },
    ]
  })
}

function amount(row: Row, token: Token, label: Span, labelText: string) {
  const value: ExtractedAmount = token.currency
    ? { minor: token.minor, currency: token.currency }
    : { minor: token.minor }
  return evidence(
    row,
    value,
    [label, token, ...(token.currencySpan ? [token.currencySpan] : [])],
    labelText,
  )
}

function hasLabelledAmount(row: Row, pattern: RegExp): boolean {
  const text = row.text.trimStart()
  const match = pattern.exec(text)
  if (!match) return false
  const offset = row.text.length - text.length
  const label = { start: offset, end: offset + match[0].length }
  const tokens = moneyTokens(row.text, rateTokens(row.text))
  return (
    connectedLabel(row, label) &&
    tokens.length === 1 &&
    tokens[0]!.start >= label.end &&
    moneyGap.test(row.text.slice(label.end, tokens[0]!.start))
  )
}

/** Gesamtbetrag can be a subtotal when a VAT section precedes Endbetrag. */
function contextualSubtotal(
  row: Row,
  candidate: ExtractedValue<ExtractedAmount>,
  allRows: Array<Row>,
  vatRows: Array<ExtractedValue<ExtractedVatRow>>,
): 'gross' | 'net' | 'uncertain-net' | 'unresolved' {
  const endLabel = new RegExp(`^${spaced('endbetrag')}\\b`, 'i')
  const endings = allRows.filter(
    (other) =>
      nearbySummaryRow(row, other, 'below') &&
      hasLabelledAmount(other, endLabel),
  )
  if (!endings.length) return 'gross'
  if (endings.length !== 1) return 'unresolved'
  const end = endings[0]!
  const endAmount = moneyTokens(end.text, rateTokens(end.text))[0]
  if (!endAmount) return 'unresolved'
  const subtotalAmount = moneyTokens(row.text, rateTokens(row.text))[0]
  if (!subtotalAmount) return 'unresolved'
  const amountColumn = (source: Row, token: Token) => {
    const span = source.spans.find(
      (item) => item.start < token.end && item.end > token.start,
    )
    if (!span?.item.boundingBox || span === source.spans[0]) return undefined
    return span.item.boundingBox.x + span.item.boundingBox.width
  }
  const subtotalColumn = amountColumn(row, subtotalAmount)
  const endColumn = amountColumn(end, endAmount)
  if (
    subtotalColumn !== undefined &&
    endColumn !== undefined &&
    Math.abs(subtotalColumn - endColumn) > 30
  )
    return 'unresolved'
  const sectionRows = allRows.filter(
    (other) =>
      nearbySummaryRow(row, other, 'below') &&
      nearbySummaryRow(other, end, 'below') &&
      taxLabel.test(other.text),
  )
  if (!sectionRows.length) return 'unresolved'
  const subtotalX = labelX(row, gross)
  const endX = labelX(end, endLabel)
  const subtotalBounds = labelBounds(row, gross)
  if (
    subtotalX !== undefined &&
    endX !== undefined &&
    Math.abs(subtotalX - endX) > 100
  )
    return 'unresolved'
  for (const section of sectionRows) {
    const taxBounds = labelBounds(section, taxLabel)
    if (
      taxBounds &&
      subtotalBounds &&
      Math.max(
        0,
        subtotalBounds.left - taxBounds.right,
        taxBounds.left - subtotalBounds.right,
      ) > 100
    )
      return 'unresolved'
  }
  const sectionVats = sectionRows.flatMap((other) =>
    vatRows.filter(
      (vat) =>
        vat.page === other.page &&
        vat.sourceItemIds.some((id) =>
          other.spans.some((span) => span.item.id === id),
        ),
    ),
  )
  if (
    sectionVats.length !== sectionRows.length ||
    sectionVats.some((vat) => vat.value.kind !== 'complete')
  )
    return 'unresolved'
  for (const section of sectionRows) {
    const vat = sectionVats.find((item) =>
      item.sourceItemIds.some((id) =>
        section.spans.some((span) => span.item.id === id),
      ),
    )
    if (!vat || vat.value.kind !== 'complete') return 'unresolved'
    // The last evidence item can be a separately positioned currency, not the
    // numeric amount. Compare the numeric columns, as for the other totals.
    const taxToken = moneyTokens(section.text, rateTokens(section.text)).at(-1)
    const taxItemIds = vat.value.tax.sourceItemIds
    const taxSpan =
      taxToken &&
      section.spans.find(
        (span) =>
          span.start < taxToken.end &&
          span.end > taxToken.start &&
          taxItemIds.includes(span.item.id),
      )
    // An inline row has no independent amount-column geometry.
    const taxLabelMatch = taxLabel.exec(section.text)
    const sharesLabel =
      taxSpan &&
      taxLabelMatch &&
      taxSpan.start < taxLabelMatch.index + taxLabelMatch[0].length &&
      taxSpan.end > taxLabelMatch.index
    if (
      taxSpan &&
      !sharesLabel &&
      !vat.value.base.sourceItemIds.includes(taxSpan.item.id) &&
      taxSpan.item.boundingBox
    ) {
      const taxColumn =
        taxSpan.item.boundingBox.x + taxSpan.item.boundingBox.width
      if (
        subtotalColumn !== undefined &&
        Math.abs(taxColumn - subtotalColumn) > 40
      )
        return 'unresolved'
    }
  }
  const amounts = sectionVats.flatMap(({ value }) =>
    value.kind === 'complete' ? [value] : [],
  )
  const currencies = new Set(
    [
      candidate.value.currency,
      endAmount.currency,
      ...amounts.flatMap((vat) => [
        vat.base.value.currency,
        vat.tax.value.currency,
      ]),
    ].filter((value) => value !== undefined),
  )
  const base = amounts.reduce(
    (sum, vat) => sum + BigInt(vat.base.value.minor),
    0n,
  )
  const tax = amounts.reduce(
    (sum, vat) => sum + BigInt(vat.tax.value.minor),
    0n,
  )
  const valid =
    currencies.size <= 1 &&
    base === BigInt(candidate.value.minor) &&
    base + tax === BigInt(endAmount.minor) &&
    amounts.every(
      (vat) =>
        (BigInt(vat.base.value.minor) * BigInt(vat.rate.value) + 5000n) /
          10000n ===
        BigInt(vat.tax.value.minor),
    )
  return valid ? 'net' : 'uncertain-net'
}

/** Only explicit same-row roles are considered; no document-wide numeric fallback. */
export function extractSummaryCandidates(context: ExtractionContext) {
  const allRows = rows(context)
  const netTotals: Array<ExtractedValue<ExtractedAmount>> = []
  const grossTotals: Array<ExtractedValue<ExtractedAmount>> = []
  const taxTotals: Array<ExtractedValue<ExtractedAmount>> = []
  const taxRates: Array<ExtractedValue<number>> = []
  const vatRows: Array<ExtractedValue<ExtractedVatRow>> = []
  const contextual: Array<{
    row: Row
    candidate: ExtractedValue<ExtractedAmount>
  }> = []
  for (const row of allRows) {
    const text = row.text.trimStart()
    // Keep offsets aligned; PDF items typically have no leading whitespace.
    const offset = row.text.length - text.length
    if (
      /\b(?:zahlbar|zahlung|payment|payable|due|skonto|discount|prepayment|anzahlung)\b/i.test(
        text,
      )
    )
      continue
    const n = net.exec(text)
    const g = gross.exec(text)
    const t = taxLabel.exec(text)
    const rates = rateTokens(row.text)
    const tokens = moneyTokens(row.text, rates)
    const labelMatch = n ?? g
    if (labelMatch) {
      const label = { start: offset, end: offset + labelMatch[0].length }
      if (!connectedLabel(row, label)) continue
      const bare = /^(?:summe|gesamt)$/i.test(labelMatch[0].replace(/\s/g, ''))
      const pageHasTax = allRows.some(
        (other) =>
          nearbySummaryRow(row, other, n ? 'below' : 'above') &&
          taxLabel.test(other.text) &&
          rateTokens(other.text).length === 1 &&
          moneyTokens(other.text, rateTokens(other.text)).length > 0,
      )
      const pageHasNet = allRows.some(
        (other) =>
          nearbySummaryRow(row, other, 'above') &&
          hasLabelledAmount(other, net) &&
          !/^s\s*u\s*m\s*m\s*e\b/i.test(other.text.trim()),
      )
      const pageHasGross = allRows.some(
        (other) =>
          nearbySummaryRow(row, other, 'below') &&
          hasLabelledAmount(other, gross),
      )
      if (
        (!bare ||
          Boolean(n && pageHasTax && pageHasGross) ||
          Boolean(g && (pageHasTax || pageHasNet))) &&
        tokens.length === 1 &&
        tokens[0]!.start >= label.end &&
        moneyGap.test(row.text.slice(label.end, tokens[0]!.start))
      ) {
        const found = amount(row, tokens[0]!, label, labelMatch[0])
        if (g && /^gesamtbetrag$/i.test(labelMatch[0].replace(/\s/g, '')))
          contextual.push({ row, candidate: found })
        else (n ? netTotals : grossTotals).push(found)
      }
      continue
    }
    if (!t) continue
    const before = text.slice(0, t.index).trim()
    if (
      before &&
      !/^(?:(?:zzgl\.?|plus|zuzüglich|zuzueglich)\s*)?(?:\d{1,3}(?:[.,]\d{1,2})?\s*%\s*)?$/i.test(
        before,
      )
    )
      continue
    const label = {
      start: offset + t.index,
      end: offset + t.index + t[0].length,
    }
    if (!connectedLabel(row, label)) continue
    if (rates.length > 1) continue
    if (!rates.length) {
      if (row.text.includes('%')) continue
      if (
        tokens.length === 1 &&
        tokens[0]!.start >= label.end &&
        moneyGap.test(row.text.slice(label.end, tokens[0]!.start))
      )
        taxTotals.push(amount(row, tokens[0]!, label, t[0]))
      continue
    }
    const rt = rates[0]!
    if (!connectedLabel(row, rt)) continue
    const rateLabelGap = horizontalGap(row, label, rt)
    if (rateLabelGap !== undefined && rateLabelGap > 120) continue
    const withVatSource = <T>(item: ExtractedValue<T>): ExtractedValue<T> => ({
      ...item,
      provenance: { source: 'pdf-text', pluginId: 'vat' },
    })
    const rateValue = withVatSource(evidence(row, rt.basis, [label, rt], t[0]))
    taxRates.push({ ...rateValue, value: rt.basis / 100 })
    const aus = /\baus\b/i.exec(row.text)
    let base: ExtractedValue<ExtractedAmount> | null = null
    let tax: ExtractedValue<ExtractedAmount> | null = null
    if (aus) {
      const after = tokens.filter(
        (token) => token.start >= aus.index + aus[0].length,
      )
      const cleanBase =
        after[0] &&
        moneyGap.test(row.text.slice(aus.index + aus[0].length, after[0].start))
      if (
        after.length === 2 &&
        tokens.length === 2 &&
        cleanBase &&
        moneyGap.test(row.text.slice(after[0]!.end, after[1]!.start))
      ) {
        base = amount(
          row,
          after[0]!,
          { start: aus.index, end: aus.index + aus[0].length },
          'aus',
        )
        tax = amount(row, after[1]!, label, t[0])
      } else if (after.length === 1 && tokens.length === 1 && cleanBase) {
        base = amount(
          row,
          after[0]!,
          { start: aus.index, end: aus.index + aus[0].length },
          'aus',
        )
      }
    } else if (
      tokens.length === 1 &&
      tokens[0]!.start >= label.end &&
      moneyGap.test(
        row.text
          .slice(label.end, tokens[0]!.start)
          .replace(rate, '')
          .replace(/\(\s*[SZ]\s*\)/i, ''),
      )
    )
      tax = amount(row, tokens[0]!, label, t[0])
    if (base) base = withVatSource(base)
    if (tax) tax = withVatSource(tax)
    const value: ExtractedVatRow =
      base && tax
        ? { kind: 'complete', rate: rateValue, base, tax }
        : { kind: 'partial', rate: rateValue, base, tax }
    vatRows.push(
      evidence(row, value, [{ start: 0, end: row.text.length }], t[0]),
    )
  }
  for (const { row, candidate } of contextual) {
    const role = contextualSubtotal(row, candidate, allRows, vatRows)
    if (role === 'gross') grossTotals.push(candidate)
    else if (role === 'net' || role === 'uncertain-net')
      netTotals.push({
        ...candidate,
        ...(role === 'uncertain-net' ? { certainty: 'medium' as const } : {}),
        provenance: {
          source: 'pdf-text',
          pluginId: 'labelled-totals',
          description: 'contextual-net',
        },
      })
  }
  // An unrecognized tax indication is not evidence that the printed row is
  // the entire breakdown, even if its arithmetic happens to balance.
  const unresolvedTaxEvidence = hasUnresolvedSummaryEvidence(
    allRows,
    [...vatRows, ...taxTotals],
    (text) => {
      const label = taxLabel.exec(text)
      if (!label || /^(?:ust\s*-?\s*id|vat\s*(?:id|no)\b)/i.test(text))
        return false
      return (
        text.includes('%') ||
        moneyTokens(text, rateTokens(text)).length > 0 ||
        !text.replace(taxLabel, '').replace(/[\s:.-]/g, '')
      )
    },
  )
  return {
    amounts: [...netTotals, ...grossTotals, ...taxTotals],
    netTotals,
    grossTotals,
    taxTotals,
    taxRates,
    vatRows: attachSingleTaxSections({
      context,
      netTotals,
      grossTotals,
      vatRows: unresolvedTaxEvidence
        ? vatRows.map((row) => ({ ...row, certainty: 'medium' as const }))
        : vatRows,
      unresolvedTaxEvidence,
    }),
  }
}
