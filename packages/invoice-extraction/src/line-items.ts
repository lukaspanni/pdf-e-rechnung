import { extractPositionTables } from './position-tables'
import { hasSectionLabel, isSectionBoundary } from './table-sections'
import { createExtractionContext } from './context'
import { matchProfile, tableCellText, tableCells } from './table-layout'
import {
  amountMinor,
  quantityValue,
  taxBasisPoints,
  unitCodeFor,
} from './table-values'
import { sourceFor, sourceValue } from './line-evidence'
import { attachPageContinuation } from './table-continuation'
import {
  attachHeaderlessContinuation,
  extractHeaderlessRows,
} from './headerless-lines'
import { defaultLineItemHeaderProfiles } from './table-profiles'
import {
  ambiguousArticleCodeText,
  articleCodeText,
  isArticleHeader,
  readArticleStart,
} from './article-block'
import type { ActiveTable } from './table-continuation'
import type { BoundingBox, DocumentPage, DocumentTextItem } from '@app/pdf-core'
import type { ExtractionContext, ExtractionLine } from './context'
import type { FieldSource } from '@app/invoice-core'

export { defaultLineItemHeaderProfiles } from './table-profiles'

export type ExtractionCertainty = 'low' | 'medium' | 'high'
export type ExtractedValue<T> = {
  value: T
  certainty: ExtractionCertainty
  page: number
  sourceText: string
  sourceItemIds: Array<string>
  boundingBox?: BoundingBox
  label?: string
  labelDistance?: number
  fieldSources?: Partial<Record<keyof ExtractedLine, FieldSource>>
  alternateLocations?: Array<FieldSource>
  tableContext?: string
}
export type ExtractedLine = {
  description: string
  quantity?: number
  unitCode?: string
  unitPriceMinor?: number
  priceBasisQuantity?: number
  /** Presence means a printed basis column must be reviewed, even if unreadable. */
  hasPriceBasis?: boolean
  hasAmbiguousCells?: boolean
  position?: string
  articleId?: string
  netAmountMinor?: number
  vatRateBasisPoints?: number
}

export type LineItemHeaderRole =
  | 'description'
  | 'quantity'
  | 'unit'
  | 'unitPrice'
  | 'lineTotal'
  | 'vatRate'
  | 'position'
  | 'priceBasis'

export type LineItemHeaderProfile = {
  id: string
  kind: 'quantity-price' | 'line-total'
  headers: Partial<Record<LineItemHeaderRole, ReadonlyArray<string>>>
}

export type LineItemExtractionOptions = {
  /** Custom aliases are added after the built-in English, German, and compact profiles. */
  headerProfiles?: ReadonlyArray<LineItemHeaderProfile>
  /** Try column inference when no configured header profile matches a page. */
  includeHeaderless?: boolean
}

function closesProfileTable(
  line: { text: string; items: ReadonlyArray<DocumentTextItem> },
  header: Map<LineItemHeaderRole, DocumentTextItem>,
): boolean {
  const columns = tableCells(line.items, header)
  const position = tableCellText(columns, 'position')
  if (/^\d+[.)]?$/.test(position))
    return isSectionBoundary(tableCellText(columns, 'description'))
  if (!hasSectionLabel(line)) return false
  const quantity = quantityValue(
    tableCellText(columns, 'quantity').split(/\s/)[0] ?? '',
  )
  const price = amountMinor(tableCellText(columns, 'unitPrice'))
  const total = amountMinor(tableCellText(columns, 'lineTotal'))
  return !(
    quantity !== null &&
    price !== null &&
    (!header.has('lineTotal') || total !== null)
  )
}

function extractProfileRows(
  page: DocumentPage,
  context: ExtractionContext,
  header: Map<LineItemHeaderRole, DocumentTextItem>,
  profile: LineItemHeaderProfile,
  headerPage = page.number,
  region: ReadonlyArray<ExtractionLine> = context.lines,
): Array<ExtractedValue<ExtractedLine>> {
  const descriptionHeader = header.get('description')!
  const allRows = region.flatMap((line) => {
    const y = Math.max(
      ...line.items.flatMap((item) =>
        item.boundingBox ? [item.boundingBox.y] : [],
      ),
    )
    return line.page === page.number &&
      line.boundingBox &&
      (page.number !== headerPage || y < descriptionHeader.boundingBox!.y - 5)
      ? [{ y, items: [...line.items], text: line.text }]
      : []
  })
  const boundary = allRows.findIndex((row) => closesProfileTable(row, header))
  const dataRows = boundary < 0 ? allRows : allRows.slice(0, boundary)
  const cells = dataRows.map((row) => {
    const columns = tableCells(row.items, header)
    const text = tableCellText(columns, 'description')
    const unitPrice = amountMinor(tableCellText(columns, 'unitPrice'))
    const lineTotal = amountMinor(tableCellText(columns, 'lineTotal'))
    const quantityText = tableCellText(columns, 'quantity')
    const quantityMatch = /^(\d+(?:[.,]\d+)?)(?:\s+([^\s]+))?$/.exec(
      quantityText,
    )
    const quantity =
      quantityMatch?.[1] && !/^\d+$/.test(quantityMatch[2] ?? '')
        ? quantityValue(quantityMatch[1])
        : null
    const unitText = tableCellText(columns, 'unit') || quantityMatch?.[2] || ''
    const unitCode = unitCodeFor(unitText)
    const money =
      profile.kind === 'line-total' ? lineTotal : (lineTotal ?? unitPrice)
    return {
      ...row,
      text,
      unitPrice,
      lineTotal,
      quantity,
      unitCode,
      unitText,
      basis: quantityValue(tableCellText(columns, 'priceBasis')),
      columns,
      money,
    }
  })
  const moneyRows = cells.filter(
    (row) =>
      (row.money !== null &&
        (row.text ||
          row.columns.ambiguous.length ||
          /^\d+[.)]?$/.test(tableCellText(row.columns, 'position')))) ||
      (profile.kind === 'quantity-price' &&
        row.text &&
        (row.quantity !== null ||
          /^\d+[.)]?$/.test(tableCellText(row.columns, 'position')))),
  )
  return moneyRows.flatMap((row, index) => {
    const next = moneyRows[index + 1]
    const continuation: Array<{ row: (typeof cells)[number]; text: string }> =
      []
    const ambiguousCodes: Array<DocumentTextItem> = []
    const articleColumn = isArticleHeader(header.get('description')?.text ?? '')
    const articleX = row.columns.get('description')?.[0]?.boundingBox?.x
    const headerX = header.get('description')?.boundingBox?.x
    const nextHeaderX = Math.min(
      ...[...header.values()].flatMap((item) =>
        item.boundingBox &&
        headerX !== undefined &&
        item.boundingBox.x > headerX
          ? [item.boundingBox.x]
          : [],
      ),
    )
    const articleRight =
      headerX !== undefined && Number.isFinite(nextHeaderX)
        ? (headerX + nextHeaderX) / 2
        : Infinity
    let previousY = row.y
    let interrupted = false
    for (const candidate of cells.slice(
      cells.indexOf(row) + 1,
      next ? cells.indexOf(next) : undefined,
    )) {
      if (previousY - candidate.y > 36) break
      const codeItems = candidate.columns.get('description') ?? []
      const codeText = articleColumn ? articleCodeText(codeItems) : undefined
      const ambiguousCode = articleColumn
        ? ambiguousArticleCodeText(codeItems)
        : undefined
      const code = codeText !== undefined
      const codeX = codeItems[0]?.boundingBox?.x
      const articleLeft =
        Math.min(articleX ?? Infinity, headerX ?? Infinity) - 12
      const aligned =
        codeX !== undefined && codeX >= articleLeft && codeX < articleRight
      if (
        articleColumn &&
        (articleCodeText(candidate.columns.ambiguous) ||
          ambiguousArticleCodeText(candidate.columns.ambiguous)) &&
        candidate.columns.ambiguous[0]?.boundingBox &&
        candidate.columns.ambiguous[0].boundingBox.x >= articleLeft &&
        candidate.columns.ambiguous[0].boundingBox.x < articleRight
      )
        ambiguousCodes.push(...candidate.columns.ambiguous)
      const otherColumns = [...candidate.columns.keys()].some(
        (role) => role !== 'description',
      )
      if (
        articleColumn &&
        !candidate.text &&
        otherColumns &&
        !candidate.columns.ambiguous.length
      ) {
        interrupted = true
        previousY = candidate.y
        continue
      }
      if (
        (code &&
          (!aligned || candidate.columns.ambiguous.length || otherColumns)) ||
        (interrupted && codeItems.length) ||
        ambiguousCode
      )
        ambiguousCodes.push(...codeItems)
      if (
        candidate.money !== null ||
        !candidate.text ||
        candidate.columns.ambiguous.length ||
        otherColumns ||
        interrupted ||
        ambiguousCode ||
        (code && !aligned) ||
        (!/\p{L}/u.test(candidate.text) && !code)
      )
        break
      continuation.push({ row: candidate, text: codeText ?? candidate.text })
      previousY = candidate.y
    }
    const article = readArticleStart(
      row.columns.get('description') ?? [],
      articleColumn,
    )
    const description = [
      article.description,
      ...continuation.map((item) => item.text),
    ]
      .filter(Boolean)
      .join(' ')
      .trim()
    if (
      (!description && !article.articleId && !row.columns.ambiguous.length) ||
      (/^(?:\d+[.)]?)$/.test(description) && !article.articleId)
    )
      return []
    const quantity = row.quantity ?? undefined
    const net =
      row.lineTotal ?? (profile.kind === 'line-total' ? row.money : undefined)
    const unitPrice = row.unitPrice ?? undefined
    const sourceItems = [
      ...row.items,
      ...continuation.flatMap((item) => item.row.items),
    ]
    const tax = taxBasisPoints(tableCellText(row.columns, 'vatRate'))
    const extracted = sourceValue(
      {
        description,
        ...(article.articleId ? { articleId: article.articleId } : {}),
        ...(/^\d+[.)]?$/.test(tableCellText(row.columns, 'position'))
          ? {
              position: tableCellText(row.columns, 'position').replace(
                /[.)]$/,
                '',
              ),
            }
          : {}),
        ...(quantity !== undefined ? { quantity } : {}),
        ...(row.unitCode ? { unitCode: row.unitCode } : {}),
        ...(header.has('priceBasis') ? { hasPriceBasis: true } : {}),
        ...(row.columns.ambiguous.length ||
        ambiguousCodes.length ||
        article.ambiguousIdentifierItems
          ? { hasAmbiguousCells: true }
          : {}),
        ...(row.basis !== null ? { priceBasisQuantity: row.basis } : {}),
        ...(unitPrice !== undefined ? { unitPriceMinor: unitPrice } : {}),
        ...(net !== undefined && net !== null ? { netAmountMinor: net } : {}),
        ...(tax !== undefined ? { vatRateBasisPoints: tax } : {}),
      },
      page,
      sourceItems,
    )
    if (
      row.columns.ambiguous.length ||
      ambiguousCodes.length ||
      article.ambiguousIdentifierItems
    )
      extracted.alternateLocations = [
        sourceFor(page.number, [
          ...row.columns.ambiguous,
          ...ambiguousCodes,
          ...(article.ambiguousIdentifierItems ?? []),
        ]),
      ]
    extracted.tableContext = JSON.stringify(
      [...header.entries()].map(([role, item]) => [
        role,
        item.boundingBox?.x,
        item.boundingBox?.y,
        item.boundingBox?.width,
      ]),
    )
    const roleSource = (
      role: LineItemHeaderRole,
      items = row.columns.get(role) ?? [],
    ): FieldSource | undefined => {
      const selected = items
      return selected.length
        ? {
            page: page.number,
            sourceText: selected.map((item) => item.text).join(' '),
            sourceItemIds: selected.map((item) => item.id),
          }
        : undefined
    }
    const descriptionSource = roleSource('description', [
      ...(row.columns.get('description') ?? []),
      ...continuation.flatMap(
        (part) => part.row.columns.get('description') ?? [],
      ),
    ])
    const quantitySource = roleSource('quantity')
    const unitSource =
      roleSource('unit') ?? (row.unitText ? quantitySource : undefined)
    const basisSource = roleSource('priceBasis')
    const priceSource = roleSource('unitPrice')
    const totalSource = roleSource('lineTotal')
    const taxItems = row.columns.get('vatRate') ?? []
    const taxBox = taxItems.length
      ? sourceValue({ description: '' }, page, taxItems).boundingBox
      : undefined
    const taxSource = roleSource('vatRate')
    extracted.fieldSources = {
      ...(descriptionSource ? { description: descriptionSource } : {}),
      ...(article.identifierItems
        ? { articleId: sourceFor(page.number, article.identifierItems) }
        : {}),
      ...(quantitySource ? { quantity: quantitySource } : {}),
      ...(unitSource ? { unitCode: unitSource } : {}),
      ...(basisSource ? { priceBasisQuantity: basisSource } : {}),
      ...(priceSource ? { unitPriceMinor: priceSource } : {}),
      ...(totalSource ? { netAmountMinor: totalSource } : {}),
      ...(taxSource
        ? {
            vatRateBasisPoints: {
              ...taxSource,
              ...(taxBox ? { boundingBox: taxBox } : {}),
            },
          }
        : {}),
    }
    return [extracted]
  })
}

export function extractTableLines(
  context: ExtractionContext,
  options: LineItemExtractionOptions = {},
): Array<ExtractedValue<ExtractedLine>> {
  const profiles = [
    ...defaultLineItemHeaderProfiles,
    ...(options.headerProfiles ?? []),
  ]
  const bestHeader = (line: ExtractionLine) =>
    profiles
      .flatMap((profile) => {
        const match = matchProfile(line.items, profile)
        return match ? [{ profile, match }] : []
      })
      .sort((a, b) => b.match.size - a.match.size)[0]
  const positionTables = extractPositionTables(
    context,
    (line) => Boolean(bestHeader(line)),
    (options.headerProfiles ?? []).flatMap(
      (profile) => profile.headers.vatRate ?? [],
    ),
  )
  if (positionTables) {
    const pages = context.pages.map((page) => ({
      ...page,
      textItems: page.textItems.filter(
        (item) =>
          !positionTables.consumed.has(JSON.stringify([page.number, item.id])),
      ),
    }))
    const remainder = createExtractionContext({ ...context.document, pages })
    const rest = extractProfileTables(
      remainder,
      options,
      profiles,
      positionTables.pages,
    )
    const pageOrder = new Map(
      context.pages.map((page, index) => [page.number, index]),
    )
    const itemsByPage = new Map(
      context.pages.map((page) => [
        page.number,
        new Map(page.textItems.map((item) => [item.id, item])),
      ]),
    )
    const y = (line: ExtractedValue<ExtractedLine>) =>
      Math.max(
        ...line.sourceItemIds.flatMap(
          (id) => itemsByPage.get(line.page)?.get(id)?.boundingBox?.y ?? [],
        ),
        -Infinity,
      )
    return [...positionTables.lines, ...rest].sort(
      (a, b) =>
        (pageOrder.get(a.page) ?? 0) - (pageOrder.get(b.page) ?? 0) ||
        y(b) - y(a),
    )
  }
  return extractProfileTables(context, options, profiles, new Set())
}

function extractProfileTables(
  context: ExtractionContext,
  options: LineItemExtractionOptions,
  profiles: ReadonlyArray<LineItemHeaderProfile>,
  positionPages: Set<number>,
): Array<ExtractedValue<ExtractedLine>> {
  let inherited: ActiveTable | undefined
  let headerlessPrevious: ExtractedValue<ExtractedLine> | undefined
  const extracted: Array<ExtractedValue<ExtractedLine>> = []
  for (const page of context.pages) {
    const pageRows = context.lines.filter((line) => line.page === page.number)
    if (positionPages.has(page.number)) {
      inherited = undefined
      headerlessPrevious = undefined
    }
    const headers = pageRows.flatMap((line, index) => {
      const best = profiles
        .flatMap((profile) => {
          const match = matchProfile(line.items, profile)
          return match ? [{ profile, match }] : []
        })
        .sort((a, b) => b.match.size - a.match.size)[0]
      return best ? [{ ...best, index }] : []
    })
    if (headers.length) {
      headerlessPrevious = undefined
      headers.forEach((entry, index) => {
        const region = pageRows.slice(
          entry.index + 1,
          headers[index + 1]?.index,
        )
        const lines = extractProfileRows(
          page,
          context,
          entry.match,
          entry.profile,
          page.number,
          region,
        )
        attachPageContinuation(
          inherited,
          entry.match,
          entry.profile,
          page,
          region,
          lines,
        )
        extracted.push(...lines)
        const last = lines.at(-1)
        inherited =
          last && !region.some((line) => closesProfileTable(line, entry.match))
            ? { profile: entry.profile, headers: entry.match, last }
            : undefined
      })
      continue
    }
    if (inherited) {
      headerlessPrevious = undefined
      const previous = inherited
      const lines = extractProfileRows(
        page,
        context,
        previous.headers,
        previous.profile,
        previous.last.page,
        pageRows,
      )
      attachPageContinuation(
        previous,
        previous.headers,
        previous.profile,
        page,
        pageRows,
        lines,
      )
      extracted.push(...lines)
      const last = lines.at(-1)
      inherited =
        last &&
        !pageRows.some((line) => closesProfileTable(line, previous.headers))
          ? { ...previous, last }
          : undefined
      if (lines.length) continue
    }
    if (
      !positionPages.has(page.number) &&
      options.includeHeaderless !== false
    ) {
      const lines = extractHeaderlessRows(page, context, headerlessPrevious)
      attachHeaderlessContinuation(headerlessPrevious, lines, page, context)
      extracted.push(...lines)
      headerlessPrevious = !pageRows.some(hasSectionLabel)
        ? lines.at(-1)
        : undefined
    } else headerlessPrevious = undefined
  }
  return extracted
}
