import { matchOccurrence } from '@app/invoice-core'
import type { InvoiceDraft } from '@app/invoice-core'

/** Locate a field without creating missing parents or following inherited properties. */
export function draftFieldLocation(draft: InvoiceDraft, path: string) {
  const keys = path.split('.')
  if (
    keys.some(
      (key) => !key || ['__proto__', 'prototype', 'constructor'].includes(key),
    )
  )
    return undefined

  const key = keys.pop()
  if (!key) return undefined
  let target: unknown = draft
  for (const part of keys) {
    if (
      !target ||
      typeof target !== 'object' ||
      !Object.prototype.hasOwnProperty.call(target, part)
    )
      return undefined
    target = (target as Record<string, unknown>)[part]
  }
  if (!target || typeof target !== 'object') return undefined
  return { target: target as Record<string, unknown>, key }
}

export function remapInvoiceLinePath(
  path: string,
  previous: InvoiceDraft['lines'],
  next: InvoiceDraft['lines'],
): string | null {
  const match = /^lines\.(\d+)\.(.+)$/.exec(path)
  if (!match) return path
  const old = previous[Number(match[1])]
  if (!old) return null
  if (old.manualId) {
    const previousMatches = previous.filter(
      (line) => line.manualId === old.manualId,
    )
    const nextMatches = next.flatMap((line, index) =>
      line.manualId === old.manualId ? [index] : [],
    )
    return previousMatches.length === 1 && nextMatches.length === 1
      ? `lines.${nextMatches[0]}.${match[2]}`
      : null
  }
  const index = matchOccurrence({
    line: old,
    candidates: next,
    peers: previous,
  })
  if (index !== undefined && index >= 0) return `lines.${index}.${match[2]}`
  const sameLine = next.flatMap((line, lineIndex) =>
    line === old ? [lineIndex] : [],
  )
  return sameLine.length === 1 ? `lines.${sameLine[0]}.${match[2]}` : null
}
