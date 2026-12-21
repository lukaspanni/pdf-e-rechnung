import type { DocumentModel } from '@app/pdf-core'

/** Identity is document-scoped; PDF.js item IDs alone are not. */
export async function documentIdentity(
  document: DocumentModel,
): Promise<string> {
  const text = JSON.stringify(document.pages)
  const bytes = document.sourcePdf
    ? Uint8Array.from(document.sourcePdf)
    : new TextEncoder().encode(text)
  // DOM typings require crypto, but non-secure and test environments may lack it.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (!globalThis.crypto?.subtle)
    return document.sourcePdf
      ? `bytes:${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
      : `text:${text}`
  const digest = new Uint8Array(
    await globalThis.crypto.subtle.digest('SHA-256', bytes),
  )
  return `sha256:${Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}
