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
