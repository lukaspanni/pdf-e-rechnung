import type { InvoiceDraft } from './index'

type Line = InvoiceDraft['lines'][number]

export function lineOccurrence(
  line: Line,
): { page: number; sourceItemIds: Array<string> } | undefined {
  return (
    line.occurrence ??
    (line.description.source
      ? {
          page: line.description.source.page,
          sourceItemIds: line.description.source.sourceItemIds,
        }
      : undefined)
  )
}

export function occurrenceSourceKey(line: Line): string | undefined {
  const occurrence = lineOccurrence(line)
  return occurrence?.sourceItemIds.length
    ? JSON.stringify([occurrence.page, occurrence.sourceItemIds])
    : undefined
}

export function occurrenceContextKey(line: Line): string | undefined {
  const occurrence = line.occurrence
  return occurrence?.position && occurrence.tableContext
    ? JSON.stringify([
        occurrence.page,
        occurrence.tableContext,
        occurrence.position,
      ])
    : undefined
}

function anchorsOverlap(a: Line, b: Line): boolean {
  const left = lineOccurrence(a)
  const right = lineOccurrence(b)
  return Boolean(
    left &&
    right &&
    left.page === right.page &&
    left.sourceItemIds.some((id) => right.sourceItemIds.includes(id)),
  )
}

/** Use unique physical anchors first, then unique position/table context. */
export function matchOccurrence(input: {
  line: Line
  candidates: Array<Line>
  peers: Array<Line>
}): number | undefined {
  const { line, candidates, peers } = input
  const anchors = candidates
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => anchorsOverlap(line, item))
  if (anchors.length) {
    const match = anchors.length === 1 ? anchors[0] : undefined
    return match &&
      peers.filter((peer) => anchorsOverlap(peer, match.item)).length === 1
      ? match.index
      : undefined
  }
  const context = occurrenceContextKey(line)
  if (!context) return undefined
  const matches = candidates
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => occurrenceContextKey(item) === context)
  const match = matches.length === 1 ? matches[0] : undefined
  if (
    !match ||
    peers.filter((peer) => occurrenceContextKey(peer) === context).length !==
      1 ||
    peers.some((peer) => anchorsOverlap(peer, match.item))
  )
    return undefined
  return match.index
}

function parseSourceKey(
  key: string,
): { page: number; sourceItemIds: Array<string> } | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(key)
  } catch {
    return undefined
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length !== 2 ||
    typeof parsed[0] !== 'number' ||
    !Array.isArray(parsed[1]) ||
    !parsed[1].every((id: unknown) => typeof id === 'string')
  )
    return undefined
  return { page: parsed[0], sourceItemIds: parsed[1] }
}

/** A tombstone can suppress only one uniquely overlapping physical occurrence. */
export function tombstoneDisposition(
  line: Line,
  lines: Array<Line>,
  keys: ReadonlyArray<string>,
  contexts: ReadonlyArray<{ sourceKey: string; contextKey: string }> = [],
): 'keep' | 'removed' | 'ambiguous' {
  const current = lineOccurrence(line)
  if (!current) return 'keep'
  let ambiguous = false
  for (const key of keys) {
    const source = parseSourceKey(key)
    if (!source) continue
    const matches = lines.filter((item) => {
      const occurrence = lineOccurrence(item)
      return (
        occurrence?.page === source.page &&
        occurrence.sourceItemIds.some((id) => source.sourceItemIds.includes(id))
      )
    })
    if (!matches.includes(line)) continue
    if (matches.length === 1) return 'removed'
    ambiguous = true
  }
  for (const context of contexts) {
    const source = parseSourceKey(context.sourceKey)
    if (!source) continue
    if (
      lines.some((item) => {
        const occurrence = lineOccurrence(item)
        return (
          occurrence?.page === source.page &&
          occurrence.sourceItemIds.some((id) =>
            source.sourceItemIds.includes(id),
          )
        )
      })
    )
      continue
    const matches = lines.filter(
      (item) => occurrenceContextKey(item) === context.contextKey,
    )
    if (!matches.includes(line)) continue
    if (matches.length === 1) return 'removed'
    ambiguous = true
  }
  return ambiguous ? 'ambiguous' : 'keep'
}
