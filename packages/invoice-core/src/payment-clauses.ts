import { z } from 'zod'

const anchor = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('unknown') }),
  z.object({ kind: z.literal('invoice-date'), date: z.iso.date().optional() }),
  z.object({ kind: z.literal('receipt-date'), date: z.iso.date().optional() }),
  z.object({ kind: z.literal('other'), date: z.iso.date().optional() }),
])
const days = z.number().int().min(1).max(3650)
const percentage = z.number().int().min(1).max(10000)
export const discountClauseSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('relative'),
    days,
    percentBasisPoints: percentage,
    anchor,
  }),
  z.object({
    kind: z.literal('absolute'),
    date: z.iso.date(),
    percentBasisPoints: percentage,
  }),
])
export const netClauseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('relative'), days, anchor }),
  z.object({ kind: z.literal('absolute'), date: z.iso.date() }),
])

type Passage = { text: string; start: number; end: number }
type Observation<T> = { value: T; start: number; end: number }

function absoluteDeadline(clause: string): string | undefined {
  const found = [
    ...clause.matchAll(
      /\b(?:bis(?:\s+zum)?|fällig\s+am|zahlbar\s+am|due\s+(?:by|on)|payable\s+by)\s+((?:\d{1,2}\s*[./]\s*\d{1,2}\s*[./]\s*\d{4})|(?:\d{4}\s*-\s*\d{2}\s*-\s*\d{2}))\b/gi,
    ),
  ]
  if (found.length !== 1) return undefined
  const source = found[0]![1]!.replace(/\s/g, '')
  const parts = source.split(/[./-]/)
  const value =
    parts[0]?.length === 4
      ? source
      : `${parts[2]}-${parts[1]!.padStart(2, '0')}-${parts[0]!.padStart(2, '0')}`
  return z.iso.date().safeParse(value).success ? value : undefined
}

/** Use the same passage boundaries for interpretation and source highlighting. */
function passages(text: string): Array<Passage> {
  const parts: Array<Passage> = []
  let start = 0
  for (const match of text.matchAll(
    /\n|\b(?:ansonsten|andernfalls|otherwise)\b/gi,
  )) {
    parts.push({
      text: text.slice(start, match.index),
      start,
      end: match.index,
    })
    start = match.index + match[0].length
  }
  parts.push({ text: text.slice(start), start, end: text.length })
  return parts.reduce<Array<Passage>>((result, part) => {
    const previous = result.at(-1)
    if (
      previous &&
      /\binnerhalb\b/i.test(previous.text) &&
      /\bskonto\b/i.test(part.text) &&
      !/\b\d{1,4}\s+(?:kalender)?tage[n]?\b/i.test(part.text)
    )
      result[result.length - 1] = {
        text: `${previous.text} ${part.text}`,
        start: previous.start,
        end: part.end,
      }
    else result.push(part)
    return result
  }, [])
}

/** Recognize only unambiguous clauses and retain the exact supporting ranges. */
export function parsePaymentClauses(text: string): {
  discount?: Observation<z.infer<typeof discountClauseSchema>>
  net?: Observation<z.infer<typeof netClauseSchema>>
} {
  const discounts: Array<Observation<z.infer<typeof discountClauseSchema>>> = []
  const nets: Array<Observation<z.infer<typeof netClauseSchema>>> = []
  for (const passage of passages(text)) {
    const clause = passage.text
    // This label describes the full payment, not a discount clause.
    const meaning = clause.replace(
      /\bzahlbetrag\s+ohne\s+skonto\b/gi,
      'zahlbetrag ohne abzug',
    )
    const periods = [
      ...clause.matchAll(/\b(\d{1,4})\s+(?:kalender)?tage[n]?\b/gi),
    ]
    const deadline = absoluteDeadline(clause)
    const period = periods.length === 1 ? Number(periods[0]?.[1]) : undefined
    if (
      periods.length > 1 ||
      (period !== undefined && deadline) ||
      (!deadline && !days.safeParse(period).success)
    )
      continue
    const invoiceAnchor = /\b(?:nach|ab)\s+(?:dem\s+)?rechnungsdatum\b/i.test(
      clause,
    )
    const receiptAnchor =
      /\b(?:nach|ab)\s+(?:dem\s+)?(?:rechnungseingang|erhalt\s+der\s+rechnung)\b/i.test(
        clause,
      )
    const clauseAnchor: z.infer<typeof anchor> =
      invoiceAnchor !== receiptAnchor
        ? { kind: invoiceAnchor ? 'invoice-date' : 'receipt-date' }
        : { kind: 'unknown' }
    if (/\bskonto\b/i.test(meaning)) {
      const percentages = [
        ...clause.matchAll(/\b(\d{1,3}(?:[.,]\d{1,2})?)\s*%/g),
      ]
      if (percentages.length !== 1) continue
      const basisPoints = Math.round(
        Number(percentages[0]?.[1]?.replace(',', '.')) * 100,
      )
      const parsed = discountClauseSchema.safeParse({
        ...(deadline
          ? { kind: 'absolute', date: deadline }
          : { kind: 'relative', days: period, anchor: clauseAnchor }),
        percentBasisPoints: basisPoints,
      })
      if (parsed.success)
        discounts.push({
          value: parsed.data,
          start: passage.start,
          end: passage.end,
        })
    } else if (
      /\b(?:netto|ohne\s+abzug|fällig|zahlbar|due|payable)\b/i.test(meaning) &&
      !/\b(?:wenn|falls|sofern|if|provided|bei|rabatt|discount)\b|%/i.test(
        meaning,
      )
    ) {
      const parsed = netClauseSchema.safeParse(
        deadline
          ? { kind: 'absolute', date: deadline }
          : { kind: 'relative', days: period, anchor: clauseAnchor },
      )
      if (parsed.success)
        nets.push({
          value: parsed.data,
          start: passage.start,
          end: passage.end,
        })
    }
  }
  return {
    ...(discounts.length === 1 ? { discount: discounts[0] } : {}),
    ...(nets.length === 1 ? { net: nets[0] } : {}),
  }
}
