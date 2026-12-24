import { association, evidence } from './header-geometry'
import type { DocumentPage, DocumentTextItem } from '@app/pdf-core'
import type { ExtractionContext } from './context'
import type { ExtractedValue } from './contracts'

export const invoiceNumberLabelPattern =
  /^\s*(?:(?:invoice\s*(?:no\.?|number)|rechnung(?:s\s*-?\s*|\s*-\s*|\s+)(?:nummer|nr\.?))(?!\w)|rechnung\s*#)/i
const referenceLabel =
  /^(?:kunden(?:nummer|\s*-?\s*nr\.?)|customer\s*(?:no\.?|number)|(?:order|purchase\s*order|bestell|auftrags|referenz|reference|lieferschein)\s*(?:nummer|number|nr\.?|no\.?|#)?)(?!\w)/i
const issueLabel = /\b(?:invoice\s*date|rechnungsdatum)\b/i
const deliveryLabel =
  /\b(?:delivery\s*date|leistungsdatum|lieferdatum|datum\s+der\s+leistung)\b/i
const dueLabel =
  /\b(?:due\s*date|zahlbar\s*(?:bis|am)|fällig(?:keitsdatum)?)\b/i
const genericDateLabel = /^(?:datum\s*:?\s*$|datum(?:\s*:\s*|\s+)(?=\d))/i
const otherDateLabel =
  /\b(?:order\s*date|purchase\s*date|bestell(?:ungs)?datum|auftragsdatum|buchungsdatum|booking\s*date|document\s*date|belegdatum|vertragsdatum|contract\s*date)\b/i
const invoiceHeading = /^(?:rechnung|invoice)\s*[:#-]?\s*$/i
const slipHeading = /^(?:lieferschein|delivery\s*(?:note|slip))\s*:?\s*$/i
const slipReference = /\b(?:lieferschein|delivery\s*(?:note|slip))\b/i
const totalLabel =
  /\b(?:grand\s*total|total\s*(?:due|amount)?|gesamt(?:betrag|summe)?|summe|netto(?:betrag|summe)?)\b/i
const datePattern = /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{4})\b/g
const currencyPattern = /(?:\b(?:EUR|USD|GBP|CHF)\b|€|\$|£)/gi
const amountPattern =
  /(?<![\w./])(?:\d{1,3}(?:[.\s,]\d{3})+|\d+)(?:[,.]\d{2})?(?![.\d%])/g

function sectionHeading(page: DocumentPage, item: DocumentTextItem) {
  if (!item.boundingBox) return undefined
  const box = item.boundingBox
  const headings = page.textItems
    .flatMap((heading) => {
      if (
        !heading.boundingBox ||
        !(
          isInvoiceHeading(heading.text) ||
          slipHeading.test(heading.text.trim())
        )
      )
        return []
      const distance = heading.boundingBox.y - box.y
      return distance >= 0 ? [{ heading, distance }] : []
    })
    .sort((a, b) => a.distance - b.distance)
  return headings[0]
}

function headerContext(page: DocumentPage, item: DocumentTextItem): boolean {
  if (!item.boundingBox) return false
  const box = item.boundingBox
  const heading = sectionHeading(page, item)
  if (heading)
    return heading.distance <= 220 && isInvoiceHeading(heading.heading.text)
  return page.textItems.some((anchor) => {
    if (
      !anchor.boundingBox ||
      !(
        invoiceNumberLabelPattern.test(anchor.text.trim()) ||
        issueLabel.test(anchor.text)
      )
    )
      return false
    const distance = Math.abs(anchor.boundingBox.y - box.y)
    return distance <= 60 && Math.abs(anchor.boundingBox.x - box.x) <= 300
  })
}

function isInvoiceHeading(text: string): boolean {
  const trimmed = text.trim()
  return (
    invoiceHeading.test(trimmed) ||
    (/^(?:[a-z]\s+)+[a-z]\s*:?$/i.test(trimmed) &&
      invoiceHeading.test(trimmed.replace(/\s+/g, '')))
  )
}

function bestValue<T>(
  page: DocumentPage,
  label: DocumentTextItem,
  values: ReadonlyArray<{ item: DocumentTextItem; value: T }>,
  competing: (item: DocumentTextItem) => boolean,
  onAmbiguous?: (items: ReadonlyArray<DocumentTextItem>) => void,
) {
  const ranked = values
    .flatMap((entry) => {
      if (entry.item.id === label.id) return []
      const score = association(label.boundingBox, entry.item.boundingBox)
      if (score === undefined) return []
      const otherScore = Math.min(
        ...page.textItems.flatMap((other) => {
          if (other.id === label.id || !competing(other)) return []
          const distance = association(
            other.boundingBox,
            entry.item.boundingBox,
          )
          return distance === undefined ? [] : [distance]
        }),
      )
      return otherScore <= score ? [] : [{ ...entry, score }]
    })
    .sort(
      (a, b) =>
        a.score - b.score ||
        (a.item.boundingBox?.x ?? 0) - (b.item.boundingBox?.x ?? 0) ||
        a.item.id.localeCompare(b.item.id),
    )
  const best = ranked[0]
  if (!best) return undefined
  const tied = ranked.filter((entry) => entry.score === best.score)
  if (tied.some((entry) => entry.value !== best.value)) {
    onAmbiguous?.(tied.map((entry) => entry.item))
    return undefined
  }
  return best
}

function parseNumber(text: string): string | null {
  const value = text.trim().replace(/^[\s:#.-]+/, '')
  // Require a complete identifier containing a digit, not a prose continuation.
  return /^(?:\d{4}[./-]\d{1,2}[./-]\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{4})$/.test(
    value,
  )
    ? null
    : /^(?=[A-Z0-9/_-]*\d)[A-Z0-9][A-Z0-9/_-]+$/i.test(value)
      ? value
      : null
}

export function extractInlineInvoiceNumber(text: string): string | null {
  const trimmed = text.trim()
  const label = trimmed.match(invoiceNumberLabelPattern)
  return label ? parseNumber(trimmed.slice(label[0].length)) : null
}

export function extractHeaderNumbers(
  context: ExtractionContext,
  additionalPatterns: ReadonlyArray<string> = [],
) {
  const result = context.pages.flatMap((page) =>
    page.textItems.flatMap((label) => {
      const text = label.text.trim()
      const match = text.match(invoiceNumberLabelPattern)
      const generic =
        /^nummer\s*:?\s*$/i.test(text) && headerContext(page, label)
      if (!match && !generic) return []
      const inline = extractInlineInvoiceNumber(text)
      if (inline)
        return [
          {
            ...evidence(inline, page, label),
            certainty: 'high' as const,
            label: label.text,
            labelDistance: 0,
          },
        ]
      // A nonempty suffix is not a standalone label.
      if (
        match &&
        text
          .slice(match[0].length)
          .replace(/^[\s:#.-]+/, '')
          .trim()
      )
        return []
      const values = page.textItems.flatMap((item) => {
        const value = parseNumber(item.text)
        return value ? [{ item, value }] : []
      })
      const best = bestValue(
        page,
        label,
        values,
        (item) =>
          invoiceNumberLabelPattern.test(item.text.trim()) ||
          referenceLabel.test(item.text.trim()) ||
          issueLabel.test(item.text) ||
          deliveryLabel.test(item.text) ||
          dueLabel.test(item.text) ||
          genericDateLabel.test(item.text.trim()) ||
          /^nummer\s*:?\s*$/i.test(item.text.trim()),
      )
      return best
        ? [
            {
              ...evidence(best.value, page, best.item),
              certainty: 'high' as const,
              label: label.text,
              labelDistance: best.score,
            },
          ]
        : []
    }),
  )
  const custom = additionalPatterns.flatMap((source) => {
    let pattern: RegExp
    try {
      pattern = new RegExp(source, 'giu')
    } catch {
      return []
    }
    return context.pages.flatMap((page) =>
      page.textItems.flatMap((item) => {
        pattern.lastIndex = 0
        return Array.from(item.text.matchAll(pattern)).flatMap((match) => {
          const value = (match[1] ?? match[0]).trim()
          return value
            ? [
                {
                  ...evidence(value, page, item),
                  certainty: 'high' as const,
                  label: source,
                },
              ]
            : []
        })
      }),
    )
  })
  return [...result, ...custom]
}

export function extractHeaderDates(
  context: ExtractionContext,
  parseDate: (text: string) => string | null,
) {
  const dates: Array<ExtractedValue<string>> = []
  const deliveryDates: Array<ExtractedValue<string>> = []
  const dueDates: Array<ExtractedValue<string>> = []
  for (const page of context.pages) {
    const dateCounts = new Map(
      page.textItems.map((item) => [
        item.id,
        [...item.text.matchAll(datePattern)].length,
      ]),
    )
    const values = page.textItems.flatMap((item) =>
      Array.from(item.text.matchAll(datePattern)).flatMap((match) => {
        const value = parseDate(match[0])
        return value ? [{ item, value }] : []
      }),
    )
    const used = new Set<string>()
    const isLabel = (item: DocumentTextItem) =>
      issueLabel.test(item.text) ||
      deliveryLabel.test(item.text) ||
      dueLabel.test(item.text) ||
      genericDateLabel.test(item.text.trim())
    const dateLabels = page.textItems.filter(isLabel)
    const isCompetingLabel = (item: DocumentTextItem) =>
      isLabel(item) ||
      otherDateLabel.test(item.text) ||
      referenceLabel.test(item.text.trim()) ||
      invoiceNumberLabelPattern.test(item.text.trim())
    for (const label of dateLabels) {
      const isIssue = issueLabel.test(label.text)
      const isDelivery = deliveryLabel.test(label.text)
      const isDue = dueLabel.test(label.text)
      const inlineValues = values.filter((entry) => entry.item.id === label.id)
      if (
        (dateCounts.get(label.id) ?? 0) > 1 ||
        [isIssue, isDelivery, isDue].filter(Boolean).length > 1
      ) {
        if (inlineValues.length) used.add(label.id)
        continue
      }
      const inline = inlineValues[0]
      // Only a label without other text may borrow a separate value. In
      // particular, an invalid inline date must not borrow a different date.
      if (
        !inline &&
        label.text
          .replace(issueLabel, '')
          .replace(deliveryLabel, '')
          .replace(dueLabel, '')
          .replace(genericDateLabel, '')
          .replace(/[\s:#.-]/g, '')
      )
        continue
      if (!inline)
        for (const entry of values)
          if (
            (dateCounts.get(entry.item.id) ?? 0) > 1 &&
            association(label.boundingBox, entry.item.boundingBox) !== undefined
          )
            used.add(entry.item.id)
      let ambiguous: ReadonlyArray<DocumentTextItem> = []
      const paired = inline
        ? { ...inline, score: 0 }
        : bestValue(
            page,
            label,
            values.filter(
              (entry) => (dateCounts.get(entry.item.id) ?? 0) === 1,
            ),
            isCompetingLabel,
            (items) => {
              ambiguous = items
            },
          )
      if (!paired) {
        // A collision is still useful as a reviewable issue-date proposal, but
        // never as a confident association or an unconditional due/delivery date.
        if (isIssue && !inline) {
          const uncertain = values
            .flatMap((entry) => {
              if (
                (dateCounts.get(entry.item.id) ?? 0) !== 1 ||
                isCompetingLabel(entry.item)
              )
                return []
              const score = association(
                label.boundingBox,
                entry.item.boundingBox,
              )
              if (score === undefined) return []
              const other = Math.min(
                ...page.textItems.flatMap((candidate) => {
                  if (candidate.id === label.id || !isCompetingLabel(candidate))
                    return []
                  const distance = association(
                    candidate.boundingBox,
                    entry.item.boundingBox,
                  )
                  return distance === undefined ? [] : [distance]
                }),
              )
              return ambiguous.some((item) => item.id === entry.item.id) ||
                other === score
                ? [{ ...entry, score }]
                : []
            })
            .sort(
              (a, b) =>
                a.score - b.score ||
                (a.item.boundingBox?.x ?? 0) - (b.item.boundingBox?.x ?? 0) ||
                a.item.id.localeCompare(b.item.id),
            )
          for (const entry of uncertain) {
            used.add(entry.item.id)
            dates.push({
              ...evidence(entry.value, page, entry.item),
              certainty: 'low',
              label: label.text,
              labelDistance: 500 + entry.score,
            })
          }
        }
        continue
      }
      used.add(paired.item.id)
      const item = {
        ...evidence(paired.value, page, paired.item),
        certainty:
          isIssue || isDelivery || isDue
            ? ('high' as const)
            : ('medium' as const),
        label: label.text,
        labelDistance: paired.score,
      }
      if (isIssue || (!isDelivery && !isDue && headerContext(page, label)))
        dates.push(item)
      else if (isDelivery) deliveryDates.push(item)
      else if (isDue) dueDates.push(item)
    }
    // Preserve unlabelled alternatives without promoting known delivery, due,
    // or ambiguous standalone-date evidence into an issue date.
    for (const entry of values)
      if (
        !used.has(entry.item.id) &&
        !dateLabels.some((label) => {
          const score = association(label.boundingBox, entry.item.boundingBox)
          return (
            score !== undefined &&
            dateLabels.some(
              (other) =>
                other.id !== label.id &&
                association(other.boundingBox, entry.item.boundingBox) ===
                  score,
            )
          )
        }) &&
        !slipReference.test(entry.item.text) &&
        !slipHeading.test(
          sectionHeading(page, entry.item)?.heading.text.trim() ?? '',
        ) &&
        (entry.item.boundingBox ||
          !page.textItems.some((item) =>
            genericDateLabel.test(item.text.trim()),
          ))
      )
        dates.push({
          ...evidence(entry.value, page, entry.item),
          certainty: 'low',
          labelDistance:
            otherDateLabel.test(entry.item.text) ||
            page.textItems.some(
              (label) =>
                otherDateLabel.test(label.text) &&
                association(label.boundingBox, entry.item.boundingBox) !==
                  undefined,
            )
              ? 2000
              : headerContext(page, entry.item)
                ? 1000
                : 1500,
        })
  }
  if (
    new Set(
      dates
        .filter((item) => item.certainty === 'high')
        .map((item) => item.value),
    ).size > 1
  )
    for (const item of dates)
      if (item.certainty === 'high') item.certainty = 'medium'
  dates.sort(
    (a, b) =>
      Number(b.certainty === 'high') - Number(a.certainty === 'high') ||
      (a.labelDistance ?? Infinity) - (b.labelDistance ?? Infinity) ||
      a.page - b.page ||
      (b.boundingBox?.y ?? 0) - (a.boundingBox?.y ?? 0) ||
      (a.boundingBox?.x ?? 0) - (b.boundingBox?.x ?? 0) ||
      (a.sourceItemIds[0] ?? '').localeCompare(b.sourceItemIds[0] ?? ''),
  )
  return { dates, deliveryDates, dueDates }
}

export function extractHeaderCurrencies(
  context: ExtractionContext,
  normalizeCurrency: (text: string) => string | null,
  parseAmount: (text: string) => number | null,
) {
  const candidates = context.pages.flatMap((page) => {
    const amounts = page.textItems.filter((item) => {
      const text = item.text.trim()
      return (
        parseAmount(text) !== null ||
        (/[,.]\d{2}(?:\s*(?:EUR|USD|GBP|CHF|€|\$|£))?$/i.test(text) &&
          [...text.matchAll(amountPattern)].some(
            (match) => parseAmount(match[0].trim()) !== null,
          ))
      )
    })
    return page.textItems.flatMap((item) => {
      const tokens = [...item.text.matchAll(currencyPattern)].map((match) => ({
        token: match[0],
        index: match.index,
      }))
      if (/^EU$/i.test(item.text.trim()))
        tokens.push({ token: 'EU', index: item.text.search(/EU/i) })
      return tokens.flatMap(({ token, index }) => {
        const inlineAmount = [...item.text.matchAll(amountPattern)].some(
          (match) => {
            const end = match.index + match[0].length
            const tokenEnd = index + token.length
            const between =
              end <= index
                ? item.text.slice(end, index)
                : tokenEnd <= match.index
                  ? item.text.slice(tokenEnd, match.index)
                  : null
            return (
              between !== null &&
              /^\s*$/.test(between) &&
              parseAmount(match[0].trim()) !== null
            )
          },
        )
        const nearby = amounts
          .flatMap((amount) => {
            if (
              amount.id === item.id ||
              !item.boundingBox ||
              !amount.boundingBox
            )
              return []
            if (
              token.toUpperCase() === 'EU' &&
              (!/[,.]\d{2}$/.test(amount.text.trim()) ||
                parseAmount(amount.text.trim()) === null)
            )
              return []
            const a = amount.boundingBox
            const b = item.boundingBox
            const vertical = Math.abs(a.y + a.height / 2 - b.y - b.height / 2)
            const gap = Math.max(
              0,
              a.x - (b.x + b.width),
              b.x - (a.x + a.width),
            )
            return vertical <=
              Math.max(4, Math.min(a.height, b.height) * 0.6) && gap <= 12
              ? [{ amount, gap }]
              : []
          })
          .sort((a, b) => a.gap - b.gap)[0]
        if (token.toUpperCase() === 'EU' && !nearby) return []
        const currency =
          normalizeCurrency(token) ??
          (token.toUpperCase() === 'EU' ? 'EUR' : null)
        if (!currency) return []
        const linked = inlineAmount || nearby !== undefined
        const amount = inlineAmount ? item : nearby?.amount
        const total =
          amount &&
          (totalLabel.test(amount.text) ||
            page.textItems.some(
              (label) =>
                totalLabel.test(label.text) &&
                association(label.boundingBox, amount.boundingBox) !==
                  undefined,
            ))
        return [
          {
            ...evidence(currency, page, item),
            certainty:
              token.toUpperCase() === 'EU' || !linked
                ? ('low' as const)
                : ('medium' as const),
            ...(linked
              ? {
                  labelDistance: total ? 0 : 1,
                  ...(amount && amount.id !== item.id
                    ? { sourceItemIds: [item.id, amount.id] }
                    : {}),
                }
              : {}),
          },
        ]
      })
    })
  })
  return candidates.sort(
    (a, b) => (a.labelDistance ?? Infinity) - (b.labelDistance ?? Infinity),
  )
}
