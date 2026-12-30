import { normalizeHeader } from './table-layout'
import type { DocumentTextItem } from '@app/pdf-core'

const codeToken = /^[\p{L}\p{N}]+(?:[.\-‐‑‒–—−][\p{L}\p{N}]+)*$/u

export function isArticleHeader(text: string): boolean {
  return [
    'artikel',
    'artikelnr',
    'artikelnummer',
    'article',
    'articlenumber',
  ].includes(normalizeHeader(text))
}

function articleCodeTokens(text: string): Array<string> {
  return text
    .trim()
    .replace(/\s*([.\-‐‑‒–—−])\s*/gu, '$1')
    .split(/\s+/)
    .filter(Boolean)
}

/** Numeric and mixed product codes are strings: leading zeroes are significant. */
export function isArticleCode(text: string): boolean {
  const tokens = articleCodeTokens(text)
  return (
    tokens.length > 0 &&
    tokens.every(
      (token) =>
        codeToken.test(token) &&
        /\d/.test(token) &&
        !isAmbiguousNumericToken(token),
    )
  )
}

/** A price- or date-shaped token in an article column needs explicit review. */
function isAmbiguousNumericToken(token: string): boolean {
  return (
    /^\d+[.,]\d{2}$/.test(token) ||
    /^\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?$/.test(token) ||
    /^\d{4}[.\-‐‑‒–—−]\d{2}[.\-‐‑‒–—−]\d{2}$/u.test(token) ||
    /^\d{1,2}[.\-‐‑‒–—−]\d{1,2}[.\-‐‑‒–—−]\d{2,4}$/u.test(token)
  )
}

export function isAmbiguousArticleCode(text: string): boolean {
  const tokens = articleCodeTokens(text)
  return (
    tokens.length > 0 &&
    tokens.every(
      (token) =>
        (codeToken.test(token) || isAmbiguousNumericToken(token)) &&
        /\d/.test(token),
    ) &&
    tokens.some(isAmbiguousNumericToken)
  )
}

/** Join only visually adjacent fragments; separate printed codes keep their spacing. */
function joinArticleFragments(items: ReadonlyArray<DocumentTextItem>): string {
  let text = ''
  let previous: DocumentTextItem | undefined
  for (const item of items) {
    const part = item.text.trim()
    if (!part || !item.boundingBox) continue
    const prevBox = previous?.boundingBox
    const gap = prevBox
      ? item.boundingBox.x - (prevBox.x + prevBox.width)
      : Infinity
    const adjacent =
      previous &&
      prevBox &&
      Math.abs(prevBox.y - item.boundingBox.y) <= 4 &&
      gap >= -2 &&
      gap <= 2 &&
      !/^\s/.test(item.text) &&
      !/\s$/.test(previous.text)
    text += `${text && !adjacent ? ' ' : ''}${part}`
    previous = item
  }
  return text
}

export function articleCodeText(
  items: ReadonlyArray<DocumentTextItem>,
): string | undefined {
  const text = joinArticleFragments(items)
  return isArticleCode(text) ? text : undefined
}

export function ambiguousArticleCodeText(
  items: ReadonlyArray<DocumentTextItem>,
): string | undefined {
  const text = joinArticleFragments(items)
  return isAmbiguousArticleCode(text) ? text : undefined
}

/** Separate an initial article identifier, not numeric-leading ordinary words. */
export function readArticleStart(
  items: ReadonlyArray<DocumentTextItem>,
  articleColumn: boolean,
): {
  description: string
  articleId?: string
  identifierItems?: Array<DocumentTextItem>
  ambiguousIdentifierItems?: Array<DocumentTextItem>
} {
  const first = items[0]
  const text = items
    .map((item) => item.text.trim())
    .filter(Boolean)
    .join(' ')
  if (!articleColumn || !first) return { description: text }
  const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(first.text.trim())
  let token = match?.[1]
  if (token && isAmbiguousArticleCode(token))
    return { description: text, ambiguousIdentifierItems: [first] }
  if (!token || !/^[\p{L}\p{N}]+(?:[.\-‐‑‒–—−][\p{L}\p{N}]*)*$/u.test(token))
    return { description: text }
  const identifierItems = [first]
  let remainder = match?.[2] ?? ''
  if (!remainder) {
    for (const next of items.slice(1)) {
      const previousBox = identifierItems.at(-1)?.boundingBox
      const nextBox = next.boundingBox
      if (
        !previousBox ||
        !nextBox ||
        /^\s/.test(next.text) ||
        nextBox.x - (previousBox.x + previousBox.width) > 2 ||
        nextBox.x - (previousBox.x + previousBox.width) < -2
      )
        break
      const fragment = /^(\S+)(?:\s+([\s\S]*))?$/.exec(next.text.trim())
      const part = fragment?.[1]
      if (!part || !/^(?:\d+|[.\-‐‑‒–—−]+|[.\-‐‑‒–—−]\d+)$/u.test(part)) break
      const digitsSoFar = (token.match(/\d/g) ?? []).length
      if (
        digitsSoFar >= 4 &&
        !/[.\-‐‑‒–—−]$/u.test(token) &&
        !/^[.\-‐‑‒–—−]/u.test(part)
      )
        break
      token += part
      identifierItems.push(next)
      remainder = fragment[2] ?? ''
      if (remainder) break
    }
  }
  if (!isArticleCode(token))
    return isAmbiguousArticleCode(token)
      ? { description: text, ambiguousIdentifierItems: identifierItems }
      : { description: text }
  // An ISO-shaped date is not unambiguously an article identifier.
  if (/^\d{4}[.\-‐‑‒–—−]\d{2}[.\-‐‑‒–—−]\d{2}$/u.test(token))
    return { description: text }
  const digits = (token.match(/\d/g) ?? []).length
  const numeric = /^\d+(?:[.\-‐‑‒–—−]\d+)*$/u.test(token)
  const uppercaseCode = token === token.toLocaleUpperCase()
  const standalone = !remainder
  const hyphenatedCode = /[.\-‐‑‒–—−]/u.test(token) && digits >= 3
  if (
    digits < 2 ||
    (!numeric && !uppercaseCode && !standalone && !hyphenatedCode) ||
    (!standalone && digits < 4 && !hyphenatedCode)
  )
    return { description: text }
  return {
    articleId: token,
    identifierItems,
    description: [
      remainder,
      ...items.slice(identifierItems.length).map((item) => item.text.trim()),
    ]
      .filter(Boolean)
      .join(' '),
  }
}
