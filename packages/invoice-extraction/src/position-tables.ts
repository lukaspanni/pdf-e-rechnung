import { cellItems, headerFor } from './position-table-geometry'
import {
  amountMinor,
  quantityValue,
  taxBasisPoints,
  unitCodeFor,
} from './table-values'
import { hasSectionLabel, isSectionBoundary } from './table-sections'
import {
  ambiguousArticleCodeText,
  articleCodeText,
  readArticleStart,
} from './article-block'
import {
  isLikelyContinuation,
  markAmbiguousContinuation,
  sourceFor,
  sourceValue,
} from './line-evidence'
import type { FieldSource } from '@app/invoice-core'
import type { DocumentTextItem } from '@app/pdf-core'
import type { ExtractionContext, ExtractionLine } from './context'
import type { ExtractedLine, ExtractedValue } from './line-items'
import type { Header } from './position-table-geometry'

const textOf = (items: Array<DocumentTextItem>) =>
  items
    .map((item) => item.text.trim())
    .filter(Boolean)
    .join(' ')
function quantityCell(items: Array<DocumentTextItem>) {
  const text = textOf(items).trim()
  const match = /^(\d+(?:[.,]\d+)?)(?:\s+([^\s]+))?$/.exec(text)
  return {
    quantity:
      match?.[1] && !/^\d+$/.test(match[2] ?? '')
        ? (quantityValue(match[1]) ?? undefined)
        : undefined,
    unit: match?.[2] ? unitCodeFor(match[2]) : undefined,
  }
}

function appendSource(
  existing: FieldSource | undefined,
  page: number,
  items: Array<DocumentTextItem>,
): FieldSource | undefined {
  if (!items.length) return existing
  const part = sourceFor(page, items)
  if (!existing) return part
  if (existing.page === page)
    return {
      ...existing,
      sourceText: `${existing.sourceText} ${part.sourceText}`.trim(),
      sourceItemIds: [...existing.sourceItemIds, ...part.sourceItemIds],
    }
  return { ...existing, fragments: [...(existing.fragments ?? []), part] }
}

function nextAnchorHasArticleId(
  lines: ReadonlyArray<ExtractionLine>,
  start: number,
  header: Header,
  isOtherHeader: (line: ExtractionLine) => boolean,
  vatAliases: ReadonlyArray<string>,
): boolean {
  for (const line of lines.slice(start + 1)) {
    if (
      headerFor(line, vatAliases) ||
      isOtherHeader(line) ||
      hasSectionLabel(line)
    )
      return false
    const cells = cellItems(line, header)
    if (/^\d+[.)]?$/.test(textOf(cells.position)))
      return Boolean(readArticleStart(cells.description, true).articleId)
  }
  return false
}

/** Parse the six-column position layout only when all roles are unambiguous. */
export function extractPositionTables(
  context: ExtractionContext,
  isOtherHeader: (line: ExtractionLine) => boolean = () => false,
  vatAliases: ReadonlyArray<string> = [],
):
  | {
      lines: Array<ExtractedValue<ExtractedLine>>
      pages: Set<number>
      consumed: Set<string>
    }
  | undefined {
  if (!context.lines.some((line) => headerFor(line, vatAliases)))
    return undefined
  const result: Array<ExtractedValue<ExtractedLine>> = []
  const handledPages = new Set<number>()
  const consumed = new Set<string>()
  const consume = (line: ExtractionLine) =>
    line.items.forEach((item) =>
      consumed.add(JSON.stringify([line.page, item.id])),
    )
  let header: Header | undefined
  let open = false
  let last: ExtractedValue<ExtractedLine> | undefined
  let lastY = 0
  let lastArticleX: number | undefined
  let articleBlockInterrupted = false
  let continuationPage: number | undefined
  let tableContext = ''
  let ambiguousContinuations: Array<FieldSource> = []
  for (const page of context.pages) {
    const lines = context.lines.filter((line) => line.page === page.number)
    const hasHeader = lines.some((line) => headerFor(line, vatAliases))
    if (hasHeader) handledPages.add(page.number)
    // Do not carry an open table into an unrelated page without a compatible row.
    if (!hasHeader && open && header) {
      const inheritedHeader = header
      const boundary = lines.findIndex(
        (line) => hasSectionLabel(line) || isOtherHeader(line),
      )
      const compatible = lines
        .slice(0, boundary < 0 ? undefined : boundary)
        .some((line) => {
          const cells = cellItems(line, inheritedHeader)
          return (
            /^\d+[.)]?$/.test(textOf(cells.position)) &&
            (amountMinor(textOf(cells.unitPrice)) !== null ||
              amountMinor(textOf(cells.lineTotal)) !== null)
          )
        })
      if (!compatible) open = false
      else handledPages.add(page.number)
    } else if (hasHeader) open = false
    for (const [lineIndex, line] of lines.entries()) {
      const nextHeader = headerFor(line, vatAliases)
      if (nextHeader) {
        if (last?.page === page.number) last = undefined
        consume(line)
        header = nextHeader
        tableContext = JSON.stringify([
          line.boundingBox?.y,
          Object.entries(nextHeader),
        ])
        open = true
        continue
      }
      if (!open || !header) continue
      if (isOtherHeader(line)) {
        open = false
        last = undefined
        ambiguousContinuations = []
        continue
      }
      const cells = cellItems(line, header)
      const pos = textOf(cells.position).replace(/[.)]$/, '')
      const isAnchor = /^\d+$/.test(pos)
      if (
        (!isAnchor && hasSectionLabel(line)) ||
        (isAnchor && isSectionBoundary(textOf(cells.description)))
      ) {
        open = false
        last = undefined
        ambiguousContinuations = []
        continue
      }
      consume(line)
      const price = amountMinor(textOf(cells.unitPrice)) ?? undefined
      const total = amountMinor(textOf(cells.lineTotal)) ?? undefined
      const tax = taxBasisPoints(textOf(cells.vatRate))
      const descriptionText = textOf(cells.description)
      const codeText = header.description.articleColumn
        ? articleCodeText(cells.description)
        : undefined
      const ambiguousCodeText = header.description.articleColumn
        ? ambiguousArticleCodeText(cells.description)
        : undefined
      const descriptionX = header.description.x
      const descriptionRight =
        (header.description.x +
          header.description.width / 2 +
          header.priceBasis.x +
          header.priceBasis.width / 2) /
        2
      const articleAligned = (items: Array<DocumentTextItem>) => {
        const x = items[0]?.boundingBox?.x
        return (
          x !== undefined &&
          x >= Math.min(descriptionX, lastArticleX ?? descriptionX) - 12 &&
          x < descriptionRight
        )
      }
      if (
        isAnchor &&
        (descriptionText || price !== undefined || total !== undefined)
      ) {
        const article = readArticleStart(
          cells.description,
          Boolean(header.description.articleColumn),
        )
        const description = article.description
        const { quantity, unit } = quantityCell(cells.quantity)
        const basis = quantityValue(textOf(cells.priceBasis)) ?? undefined
        const fieldSources: NonNullable<
          ExtractedValue<ExtractedLine>['fieldSources']
        > = {}
        if (cells.description.length)
          fieldSources.description = sourceFor(page.number, cells.description)
        if (article.identifierItems)
          fieldSources.articleId = sourceFor(
            page.number,
            article.identifierItems,
          )
        if (cells.quantity.length)
          fieldSources.quantity = sourceFor(page.number, cells.quantity)
        if (/\s+\S+/.test(textOf(cells.quantity)))
          fieldSources.unitCode = sourceFor(page.number, cells.quantity)
        if (cells.priceBasis.length)
          fieldSources.priceBasisQuantity = sourceFor(
            page.number,
            cells.priceBasis,
          )
        if (cells.unitPrice.length)
          fieldSources.unitPriceMinor = sourceFor(page.number, cells.unitPrice)
        if (cells.lineTotal.length)
          fieldSources.netAmountMinor = sourceFor(page.number, cells.lineTotal)
        if (cells.vatRate.length) {
          const evidence = sourceValue({ description: '' }, page, cells.vatRate)
          fieldSources.vatRateBasisPoints = {
            ...sourceFor(page.number, cells.vatRate),
            ...(evidence.boundingBox
              ? { boundingBox: evidence.boundingBox }
              : {}),
          }
        }
        last = {
          value: {
            description,
            position: pos,
            ...(article.articleId ? { articleId: article.articleId } : {}),
            hasPriceBasis: true,
            ...(cells.ambiguous.length || article.ambiguousIdentifierItems
              ? { hasAmbiguousCells: true }
              : {}),
            ...(quantity !== undefined ? { quantity } : {}),
            ...(unit ? { unitCode: unit } : {}),
            ...(basis !== undefined ? { priceBasisQuantity: basis } : {}),
            ...(price !== undefined ? { unitPriceMinor: price } : {}),
            ...(total !== undefined ? { netAmountMinor: total } : {}),
            ...(tax !== undefined ? { vatRateBasisPoints: tax } : {}),
          },
          certainty: 'medium',
          page: page.number,
          sourceText: line.text,
          sourceItemIds: line.items.map((item) => item.id),
          tableContext,
          fieldSources,
          ...(cells.ambiguous.length || article.ambiguousIdentifierItems
            ? {
                alternateLocations: [
                  sourceFor(page.number, [
                    ...cells.ambiguous,
                    ...(article.ambiguousIdentifierItems ?? []),
                  ]),
                ],
              }
            : {}),
        }
        result.push(last)
        for (const ambiguous of ambiguousContinuations)
          markAmbiguousContinuation(last, ambiguous)
        ambiguousContinuations = []
        lastY = line.boundingBox?.y ?? 0
        lastArticleX = cells.description[0]?.boundingBox?.x
        articleBlockInterrupted = false
        continuationPage = undefined
      } else if (
        last &&
        descriptionText &&
        (codeText
          ? articleAligned(cells.description)
          : /\p{L}/u.test(descriptionText)) &&
        !textOf(cells.position) &&
        !textOf(cells.quantity) &&
        !textOf(cells.priceBasis) &&
        !textOf(cells.unitPrice) &&
        !textOf(cells.lineTotal) &&
        !textOf(cells.vatRate) &&
        !cells.ambiguous.length &&
        !articleBlockInterrupted &&
        ((last.page !== page.number && continuationPage !== page.number) ||
          lastY - (line.boundingBox?.y ?? 0) <= 45)
      ) {
        if (
          last.page !== page.number &&
          continuationPage !== page.number &&
          (!isLikelyContinuation(
            last.value.description,
            codeText ?? descriptionText,
          ) ||
            (codeText &&
              !nextAnchorHasArticleId(
                lines,
                lineIndex,
                header,
                isOtherHeader,
                vatAliases,
              )))
        ) {
          const ambiguous = sourceFor(page.number, cells.description)
          markAmbiguousContinuation(last, ambiguous)
          ambiguousContinuations.push(ambiguous)
          continue
        }
        last.value.description = [
          last.value.description,
          codeText ?? descriptionText,
        ]
          .filter(Boolean)
          .join(' ')
        last.fieldSources ??= {}
        const fieldSource = appendSource(
          last.fieldSources.description,
          page.number,
          cells.description,
        )
        if (fieldSource) last.fieldSources.description = fieldSource
        if (last.page === page.number) {
          last.sourceText += ` ${line.text}`
          last.sourceItemIds.push(...cells.description.map((item) => item.id))
        }
        if (last.page !== page.number) continuationPage = page.number
        lastY = line.boundingBox?.y ?? 0
      } else if (last && !isAnchor && header.description.articleColumn) {
        const descriptionItems =
          codeText || ambiguousCodeText
            ? cells.description
            : cells.description.filter(
                (item) => articleBlockInterrupted && /\p{L}/u.test(item.text),
              )
        const ambiguousCode =
          articleCodeText(cells.ambiguous) ??
          ambiguousArticleCodeText(cells.ambiguous)
        const unassigned = [
          ...descriptionItems,
          ...(ambiguousCode && articleAligned(cells.ambiguous)
            ? cells.ambiguous
            : []),
        ]
        const nearby =
          (last.page !== page.number && continuationPage !== page.number) ||
          lastY - (line.boundingBox?.y ?? 0) <= 45
        if (nearby && unassigned.length) {
          const ambiguous = sourceFor(page.number, unassigned)
          markAmbiguousContinuation(last, ambiguous)
          ambiguousContinuations.push(ambiguous)
        }
        if (
          cells.ambiguous.length ||
          textOf(cells.position) ||
          textOf(cells.quantity) ||
          textOf(cells.priceBasis) ||
          textOf(cells.unitPrice) ||
          textOf(cells.lineTotal) ||
          textOf(cells.vatRate)
        )
          articleBlockInterrupted = true
      }
    }
  }
  return { lines: result, pages: handledPages, consumed }
}
