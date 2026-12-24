import {
  isLikelyContinuation,
  markAmbiguousContinuation,
  sourceFor,
} from './line-evidence'
import { hasSectionLabel } from './table-sections'
import { tableCells } from './table-layout'
import {
  ambiguousArticleCodeText,
  articleCodeText,
  isArticleHeader,
} from './article-block'
import type { DocumentPage, DocumentTextItem } from '@app/pdf-core'
import type { ExtractionLine } from './context'
import type {
  ExtractedLine,
  ExtractedValue,
  LineItemHeaderProfile,
  LineItemHeaderRole,
} from './line-items'

export type ActiveTable = {
  profile: LineItemHeaderProfile
  headers: Map<LineItemHeaderRole, DocumentTextItem>
  last: ExtractedValue<ExtractedLine>
}

/** Attach page-leading text only to the still-open table, with separate page evidence. */
export function attachPageContinuation(
  previous: ActiveTable | undefined,
  header: Map<LineItemHeaderRole, DocumentTextItem>,
  profile: LineItemHeaderProfile,
  page: DocumentPage,
  region: ReadonlyArray<ExtractionLine>,
  rows: Array<ExtractedValue<ExtractedLine>>,
) {
  const first = rows[0]
  if (
    !previous ||
    !first ||
    previous.profile.id !== profile.id ||
    previous.last.page === page.number
  )
    return
  const oldX = previous.headers.get('description')?.boundingBox?.x
  const newX = header.get('description')?.boundingBox?.x
  if (oldX === undefined || newX === undefined || Math.abs(oldX - newX) > 20)
    return
  const firstY = Math.max(
    ...region
      .filter((line) =>
        line.items.some((item) => first.sourceItemIds.includes(item.id)),
      )
      .map((line) => line.boundingBox?.y ?? -Infinity),
  )
  const prefix = region.filter(
    (line) =>
      line.boundingBox &&
      line.boundingBox.y > firstY &&
      line.boundingBox.y - firstY <= 45,
  )
  const parts: Array<DocumentTextItem> = []
  for (const line of prefix) {
    if (hasSectionLabel(line)) return
    const cells = tableCells(line.items, header)
    const description = cells.get('description') ?? []
    if (
      !description.length ||
      cells.ambiguous.length ||
      [...cells.keys()].some((role) => role !== 'description')
    )
      return
    parts.push(...description)
  }
  if (!parts.length) return
  const codeText = isArticleHeader(header.get('description')?.text ?? '')
    ? articleCodeText(parts)
    : undefined
  const ambiguousCode = isArticleHeader(header.get('description')?.text ?? '')
    ? ambiguousArticleCodeText(parts)
    : undefined
  const text =
    codeText ??
    parts
      .map((item) => item.text.trim())
      .filter(Boolean)
      .join(' ')
  if (!text || (!/\p{L}/u.test(text) && !codeText && !ambiguousCode)) return
  const source = sourceFor(page.number, parts)
  if (
    ambiguousCode ||
    !isLikelyContinuation(previous.last.value.description, text) ||
    (codeText && !first.value.articleId)
  ) {
    markAmbiguousContinuation(previous.last, source)
    markAmbiguousContinuation(first, source)
    return
  }
  previous.last.value.description =
    `${previous.last.value.description} ${text}`.trim()
  previous.last.fieldSources ??= {}
  const description = previous.last.fieldSources.description
  if (description)
    description.fragments = [...(description.fragments ?? []), source]
  else previous.last.fieldSources.description = source
}
