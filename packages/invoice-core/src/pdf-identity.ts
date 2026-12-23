import type { VerifiedInvoice } from './index'

/** Hashes PDF bytes only; unavailable Web Crypto must never fall back to raw bytes. */
export async function sourcePdfIdentity(
  pdf: Uint8Array,
): Promise<string | undefined> {
  if (![37, 80, 68, 70, 45].every((byte, index) => pdf[index] === byte))
    return undefined
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (!globalThis.crypto?.subtle) return undefined
  const hash = new Uint8Array(
    await globalThis.crypto.subtle.digest('SHA-256', Uint8Array.from(pdf)),
  )
  return `sha256:${Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

export const isSourcePdfIdentity = (
  value: string | undefined,
): value is string => Boolean(value && /^sha256:[a-f0-9]{64}$/.test(value))

/** Detects an accidental PDF replacement, not a dishonest reviewer's forgery. */
export async function assertSourcePdfIdentity(
  pdf: Uint8Array,
  invoice: VerifiedInvoice,
): Promise<void> {
  const expected = invoice.review?.sourcePdfIdentity
  if (
    !isSourcePdfIdentity(expected) ||
    (await sourcePdfIdentity(pdf)) !== expected
  )
    throw new Error(
      'Die PDF stimmt nicht mit der geprüften Quelldatei überein oder ihre Identität ist nicht verfügbar. PDF erneut öffnen und prüfen.',
    )
}
