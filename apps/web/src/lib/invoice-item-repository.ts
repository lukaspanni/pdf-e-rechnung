import {
  parseReusableInvoiceItem,
  parseReusableInvoiceItems,
} from './invoice-items'
import type { ReusableInvoiceItem } from './invoice-items'
import type { AppDatabase } from './database'

export class InvoiceItemStoreError extends Error {
  constructor(readonly code: 'invalid' | 'collision') {
    super('Reusable invoice item storage operation failed')
  }
}

export async function listReusableInvoiceItems(
  db: AppDatabase,
): Promise<Array<ReusableInvoiceItem>> {
  const values = await db.transaction(['lineItems'], 'readonly', (tx) => {
    const request = tx.objectStore('lineItems').getAll()
    return () => request.result
  })
  const items = parseReusableInvoiceItems(values)
  if (!items) throw new InvoiceItemStoreError('invalid')
  return items
}

export async function addReusableInvoiceItem(
  db: AppDatabase,
  item: ReusableInvoiceItem,
): Promise<void> {
  if (!parseReusableInvoiceItem(item))
    throw new InvoiceItemStoreError('invalid')
  let issue: InvoiceItemStoreError['code'] | undefined
  try {
    await db.transaction(['lineItems'], 'readwrite', (tx) => {
      const store = tx.objectStore('lineItems')
      const request = store.getAll()
      request.onsuccess = () => {
        if (!parseReusableInvoiceItems(request.result)) {
          issue = 'invalid'
          tx.abort()
          return
        }
        if (request.result.some((record) => record.id === item.id)) {
          issue = 'collision'
          tx.abort()
          return
        }
        store.add(item)
      }
      return () => undefined
    })
  } catch (error) {
    if (issue) throw new InvoiceItemStoreError(issue)
    throw error
  }
}

export async function deleteReusableInvoiceItem(
  db: AppDatabase,
  id: string,
): Promise<void> {
  await db.transaction(['lineItems'], 'readwrite', (tx) => {
    tx.objectStore('lineItems').delete(id)
    return () => undefined
  })
}
