import { sourcePdfIdentity } from '@app/invoice-core'
import type { DocumentModel } from '@app/pdf-core'

/** Identity is document-scoped; PDF.js item IDs alone are not. */
export async function documentIdentity(
  document: DocumentModel,
): Promise<string | undefined> {
  if (document.sourcePdf) return sourcePdfIdentity(document.sourcePdf)
  const bytes = new TextEncoder().encode(JSON.stringify(document.pages))
  // DOM typings require crypto, but non-secure and test environments may lack it.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (!globalThis.crypto?.subtle) return undefined
  const digest = new Uint8Array(
    await globalThis.crypto.subtle.digest('SHA-256', bytes),
  )
  return `text-sha256:${Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}
