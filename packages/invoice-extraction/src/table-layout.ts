import type { DocumentTextItem } from '@app/pdf-core'
import type { LineItemHeaderProfile, LineItemHeaderRole } from './line-items'

type Header = Map<LineItemHeaderRole, DocumentTextItem>
type Token = { text: string; item: DocumentTextItem; x: number; width: number }
export type TableCells = Map<LineItemHeaderRole, Array<DocumentTextItem>> & {
  ambiguous: Array<DocumentTextItem>
}

export const normalizeHeader = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')

/** Match complete aliases across adjacent PDF text fragments, never substrings. */
export function matchProfile(
  row: ReadonlyArray<DocumentTextItem>,
  profile: LineItemHeaderProfile,
): Header | null {
  const tokens: Array<Token> = row
    .flatMap((item) => {
      const box = item.boundingBox
      if (!box || !item.text.trim()) return []
      return [...item.text.matchAll(/\S+/g)].map((match) => ({
        text: match[0],
        item,
        x: box.x + (box.width * match.index) / item.text.length,
        width: (box.width * match[0].length) / item.text.length,
      }))
    })
    .sort((a, b) => a.x - b.x)
  const aliases = Object.entries(profile.headers).flatMap(([role, values]) =>
    values.map((value) => ({
      role: role as LineItemHeaderRole,
      text: normalizeHeader(value),
    })),
  )
  if (
    !aliases.some((alias) => alias.role === 'priceBasis' && alias.text === 'pe')
  )
    aliases.push({ role: 'priceBasis', text: 'pe' })
  const candidates: Array<{
    role: LineItemHeaderRole
    from: number
    to: number
    length: number
  }> = []
  for (let from = 0; from < tokens.length; from++) {
    for (let to = from + 1; to <= Math.min(tokens.length, from + 4); to++) {
      const selected = tokens.slice(from, to)
      if (
        selected.some(
          (token, index) =>
            index > 0 &&
            token.x - (selected[index - 1]!.x + selected[index - 1]!.width) >
              16,
        )
      )
        break
      const text = normalizeHeader(
        selected.map((token) => token.text).join(' '),
      )
      for (const alias of aliases)
        if (alias.text === text)
          candidates.push({ role: alias.role, from, to, length: text.length })
    }
  }
  candidates.sort(
    (a, b) =>
      b.length - a.length || b.to - b.from - (a.to - a.from) || a.from - b.from,
  )
  const used = new Set<number>()
  const found: Header = new Map()
  for (const candidate of candidates) {
    if (
      found.has(candidate.role) ||
      Array.from(
        { length: candidate.to - candidate.from },
        (_, i) => candidate.from + i,
      ).some((i) => used.has(i))
    )
      continue
    const selected = tokens.slice(candidate.from, candidate.to)
    const first = selected[0]!
    const last = selected.at(-1)!
    const box = first.item.boundingBox!
    found.set(candidate.role, {
      id: first.item.id,
      text: selected.map((token) => token.text).join(' '),
      boundingBox: {
        x: first.x,
        y: box.y,
        width: last.x + last.width - first.x,
        height: box.height,
      },
    })
    for (let index = candidate.from; index < candidate.to; index++)
      used.add(index)
  }
  if (!found.has('description')) return null
  if (
    profile.kind === 'quantity-price' &&
    (!found.has('quantity') || !found.has('unitPrice'))
  )
    return null
  if (profile.kind === 'line-total' && !found.has('lineTotal')) return null
  return found
}

/** Assign cells using ordered header intervals; crossing a neighbouring column is ambiguous. */
export function tableCells(
  items: ReadonlyArray<DocumentTextItem>,
  header: Header,
): TableCells {
  const columns = [...header.entries()]
    .flatMap(([role, item]) =>
      item.boundingBox ? [{ role, box: item.boundingBox }] : [],
    )
    .sort((a, b) => a.box.x - b.box.x)
  const cells: TableCells = Object.assign(
    new Map<LineItemHeaderRole, Array<DocumentTextItem>>(),
    { ambiguous: [] as Array<DocumentTextItem> },
  )
  for (const item of items) {
    const box = item.boundingBox
    if (!box || !item.text.trim() || !columns.length) continue
    let index = 0
    while (
      index < columns.length - 1 &&
      box.x >= (columns[index]!.box.x + columns[index + 1]!.box.x) / 2
    )
      index++
    const next = columns[index + 1]
    if (
      next &&
      box.x < next.box.x &&
      box.x + box.width > next.box.x + Math.max(2, box.width * 0.15)
    ) {
      cells.ambiguous.push(item)
      continue
    }
    const role = columns[index]!.role
    cells.set(role, [...(cells.get(role) ?? []), item])
  }
  return cells
}

export const tableCellText = (cells: TableCells, role: LineItemHeaderRole) =>
  (cells.get(role) ?? [])
    .map((item) => item.text.trim())
    .filter(Boolean)
    .join(' ')
