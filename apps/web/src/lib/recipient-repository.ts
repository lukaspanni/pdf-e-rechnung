import {
  parseRecipientRecords,
  recipientStorageKey,
  sameRecipient,
} from './recipient-companies'
import type { Recipient } from './recipient-companies'
import type { AppDatabase } from './database'

export type RecipientStoreIssue =
  | 'invalid'
  | 'duplicate'
  | 'collision'
  | 'legacy-unavailable'
  | 'legacy-changed'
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

/** Import only explicitly selected records. Existing records are never overwritten. */
export async function importSelectedRecipients(
  db: AppDatabase,
  selected: Array<Recipient>,
  sourceStillCurrent: () => boolean = () => true,
): Promise<Array<Recipient>> {
  const legacy = parseRecipientRecords(selected)
  if (!legacy || !legacy.length) throw new RecipientStoreError('invalid')
  let issue: RecipientStoreIssue | undefined
  try {
    return await db.transaction(['recipients'], 'readwrite', (tx) => {
      const store = tx.objectStore('recipients')
      const all = store.getAll()
      let result: Array<Recipient> = []
      all.onsuccess = () => {
        try {
          if (!sourceStillCurrent()) {
            issue = 'legacy-changed'
            tx.abort()
            return
          }
        } catch {
          issue = 'legacy-changed'
          tx.abort()
          return
        }
        const current = parseRecipientRecords(all.result)
        if (!current) {
          issue = 'invalid'
          tx.abort()
          return
        }
        result = current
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
      }
      return () => result
    })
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
