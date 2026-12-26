import {
  parseLegacyRecipients,
  parseRecipientRecords,
  recipientStorageKey,
  sameRecipient,
} from './recipient-companies'
import type { Recipient } from './recipient-companies'
import type { AppDatabase } from './database'

const migrationKey = 'recipient-localstorage-v1-imported'
export type RecipientStoreIssue =
  'invalid' | 'duplicate' | 'collision' | 'legacy-unavailable'
export class RecipientStoreError extends Error {
  constructor(readonly code: RecipientStoreIssue) {
    super('Recipient storage operation failed')
  }
}

export function readLegacy(): string | null {
  try {
    return localStorage.getItem(recipientStorageKey)
  } catch {
    throw new RecipientStoreError('legacy-unavailable')
  }
}

export async function recipientMigrationComplete(
  db: AppDatabase,
): Promise<boolean> {
  const marker = await db.transaction(['metadata'], 'readonly', (tx) => {
    const request = tx.objectStore('metadata').get(migrationKey)
    return () => request.result
  })
  if (marker !== undefined && marker !== true)
    throw new RecipientStoreError('invalid')
  return marker === true
}

/** Legacy bytes are intentionally retained. Migration and marker commit together. */
export async function initializeRecipients(
  db: AppDatabase,
  text: string | null,
): Promise<Array<Recipient>> {
  const legacy = text === null ? [] : parseLegacyRecipients(text)
  let issue: RecipientStoreIssue | undefined
  try {
    return await db.transaction(
      ['metadata', 'recipients'],
      'readwrite',
      (tx) => {
        const meta = tx.objectStore('metadata')
        const store = tx.objectStore('recipients')
        const marker = meta.get(migrationKey)
        const all = store.getAll()
        let result: Array<Recipient> = []
        all.onsuccess = () => {
          const current = parseRecipientRecords(all.result)
          if (!current) {
            issue = 'invalid'
            tx.abort()
            return
          }
          result = current
          // Requests are queued in order; marker is resolved before getAll.
          if (marker.result === true) return
          if (marker.result !== undefined) {
            issue = 'invalid'
            tx.abort()
            return
          }
          if (!legacy) {
            issue = 'invalid'
            tx.abort()
            return
          }
          for (const recipient of legacy) {
            const sameId = result.find((item) => item.id === recipient.id)
            if (sameId && !sameRecipient(sameId, recipient)) {
              issue = 'collision'
              tx.abort()
              return
            }
            if (sameId || result.some((item) => sameRecipient(item, recipient)))
              continue
            store.add(recipient)
            result.push(recipient)
          }
          meta.put(true, migrationKey)
        }
        return () => result
      },
    )
  } catch (error) {
    if (issue) throw new RecipientStoreError(issue)
    throw error
  }
}

export async function listRecipients(
  db: AppDatabase,
): Promise<Array<Recipient>> {
  const values = await db.transaction(['recipients'], 'readonly', (tx) => {
    const request = tx.objectStore('recipients').getAll()
    return () => request.result
  })
  const parsed = parseRecipientRecords(values)
  if (!parsed) throw new RecipientStoreError('invalid')
  return parsed
}

export async function addRecipient(
  db: AppDatabase,
  recipient: Recipient,
): Promise<void> {
  if (!parseRecipientRecords([recipient]))
    throw new RecipientStoreError('invalid')
  let issue: RecipientStoreIssue | undefined
  try {
    await db.transaction(['recipients'], 'readwrite', (tx) => {
      const store = tx.objectStore('recipients')
      const request = store.getAll()
      request.onsuccess = () => {
        const records = parseRecipientRecords(request.result)
        if (!records) {
          issue = 'invalid'
          tx.abort()
          return
        }
        if (records.some((item) => item.id === recipient.id)) {
          issue = 'collision'
          tx.abort()
          return
        }
        if (records.some((item) => sameRecipient(item, recipient))) {
          issue = 'duplicate'
          tx.abort()
          return
        }
        store.add(recipient)
      }
      return () => undefined
    })
  } catch (error) {
    if (issue) throw new RecipientStoreError(issue)
    throw error
  }
}

export async function deleteRecipient(
  db: AppDatabase,
  id: string,
): Promise<void> {
  await db.transaction(['recipients'], 'readwrite', (tx) => {
    tx.objectStore('recipients').delete(id)
    return () => undefined
  })
}
