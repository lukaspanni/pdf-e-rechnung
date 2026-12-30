import { isArticleHeader } from './article-block'
import type { DocumentTextItem } from '@app/pdf-core'
import type { ExtractionLine } from './context'

type Role =
  | 'position'
  | 'quantity'
  | 'description'
  | 'priceBasis'
  | 'unitPrice'
  | 'lineTotal'
  | 'vatRate'
export type Header = Record<
  Exclude<Role, 'vatRate'>,
  { x: number; width: number; articleColumn?: boolean }
> &
  Partial<Record<'vatRate', { x: number; width: number }>>
type Token = { text: string; x: number; width: number }
const aliases: Record<Role, Array<string>> = {
  position: ['pos', 'position', 'posnr'],
  quantity: ['menge', 'quantity', 'qty'],
  description: ['artikel', 'beschreibung', 'bezeichnung', 'description'],
  priceBasis: ['pe', 'preiseinheit'],
  unitPrice: ['epreis', 'einzelpreis', 'unitprice'],
  lineTotal: ['gpreis', 'gesamtpreis', 'linetotal'],
  vatRate: [
    'vat',
    'vatrate',
    'taxrate',
    'mwst',
    'ust',
    'mwstsatz',
    'ustsatz',
    'steuersatz',
  ],
}
const normalized = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')

// Text items can contain a whole header, or split a single heading into fragments.
export function headerFor(
  line: ExtractionLine,
  vatAliases: ReadonlyArray<string> = [],
): Header | undefined {
  const tokens: Array<Token> = line.items
    .flatMap((item) => {
      const box = item.boundingBox
      if (!box || !item.text.trim()) return []
      return [...item.text.matchAll(/\S+/g)].map((match) => ({
        text: match[0],
        x: box.x + (box.width * match.index) / item.text.length,
        width: (box.width * match[0].length) / item.text.length,
      }))
    })
    .sort((a, b) => a.x - b.x)
  const matches: Partial<Header> = {}
  for (let i = 0; i < tokens.length; i++) {
    for (let end = Math.min(tokens.length, i + 3); end > i; end--) {
      const selected = tokens.slice(i, end)
      if (
        selected.some(
          (token, index) =>
            index > 0 &&
            token.x - (selected[index - 1]!.x + selected[index - 1]!.width) >
              16,
        )
      )
        continue
      const text = normalized(selected.map((token) => token.text).join(''))
      const role = (Object.keys(aliases) as Array<Role>).find(
        (key) =>
          aliases[key].includes(text) ||
          (key === 'vatRate' &&
            vatAliases.some((alias) => normalized(alias) === text)),
      )
      if (!role || matches[role]) continue
      const first = selected[0]!
      const last = selected.at(-1)!
      matches[role] = {
        x: first.x,
        width: last.x + last.width - first.x,
        ...(role === 'description' &&
        isArticleHeader(selected.map((token) => token.text).join(' '))
          ? { articleColumn: true }
          : {}),
      }
      i = end - 1
      break
    }
  }
  if (
    !matches.position ||
    !matches.quantity ||
    !matches.description ||
    !matches.priceBasis ||
    !matches.unitPrice ||
    !matches.lineTotal
  )
    return undefined
  const header: Header = {
    position: matches.position,
    quantity: matches.quantity,
    description: matches.description,
    priceBasis: matches.priceBasis,
    unitPrice: matches.unitPrice,
    lineTotal: matches.lineTotal,
    ...(matches.vatRate ? { vatRate: matches.vatRate } : {}),
  }
  const ordered = (Object.keys(header) as Array<Role>).sort(
    (a, b) => header[a]!.x - header[b]!.x,
  )
  return ordered.filter((role) => role !== 'vatRate').join(',') ===
    'position,quantity,description,priceBasis,unitPrice,lineTotal'
    ? header
    : undefined
}

export function cellItems(
  line: ExtractionLine,
  header: Header,
): Record<Role | 'ambiguous', Array<DocumentTextItem>> {
  const roles: Array<Role> = [
    'position',
    'quantity',
    'description',
    'priceBasis',
    'unitPrice',
    'lineTotal',
  ]
  if (header.vatRate) roles.push('vatRate')
  roles.sort((a, b) => header[a]!.x - header[b]!.x)
  const cells: Record<Role | 'ambiguous', Array<DocumentTextItem>> = {
    position: [],
    quantity: [],
    description: [],
    priceBasis: [],
    unitPrice: [],
    lineTotal: [],
    vatRate: [],
    ambiguous: [],
  }
  const centers = roles.map((role) => header[role]!.x + header[role]!.width / 2)
  for (const item of line.items) {
    const box = item.boundingBox
    if (!box || !item.text.trim()) continue
    const center = box.x + box.width / 2
    const descriptionIndex = roles.indexOf('description')
    const descriptionLeft =
      (centers[descriptionIndex - 1]! + centers[descriptionIndex]!) / 2
    const descriptionRight =
      (centers[descriptionIndex]! + centers[descriptionIndex + 1]!) / 2
    if (
      /\p{L}/u.test(item.text) &&
      box.x >= descriptionLeft &&
      box.x < descriptionRight &&
      box.x + box.width <=
        (centers[descriptionIndex + 1]! + centers[descriptionIndex + 2]!) / 2
    ) {
      cells.description.push(item)
      continue
    }
    let index = 0
    while (
      index < roles.length - 1 &&
      center > (centers[index]! + centers[index + 1]!) / 2
    )
      index++
    const leftBoundary = index
      ? (centers[index - 1]! + centers[index]!) / 2
      : -Infinity
    const rightBoundary =
      index < roles.length - 1
        ? (centers[index]! + centers[index + 1]!) / 2
        : Infinity
    const contained = Math.max(
      0,
      Math.min(box.x + box.width, rightBoundary) -
        Math.max(box.x, leftBoundary),
    )
    if (box.width > 0 && contained / box.width < 0.8) {
      cells.ambiguous.push(item)
      continue
    }
    cells[roles[index]!].push(item)
  }
  return cells
}
