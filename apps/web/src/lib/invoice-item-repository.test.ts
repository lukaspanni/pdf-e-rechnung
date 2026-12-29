import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openAppDatabase } from './database'
import {
  addReusableInvoiceItem,
  deleteReusableInvoiceItem,
  listReusableInvoiceItems,
} from './invoice-item-repository'
import type { AppDatabase } from './database'
import type { ReusableInvoiceItem } from './invoice-items'

const item: ReusableInvoiceItem = {
  id: 'item-1',
  description: 'Beratung',
  unitCode: 'HUR',
  currencyCode: 'EUR',
  unitPriceMinor: 12500,
  priceBasisQuantity: 1,
  vatRateBasisPoints: 1900,
}

let databases: Array<AppDatabase> = []
const open = async () => {
  const db = await openAppDatabase()
  databases.push(db)
  return db
}

describe('IndexedDB reusable invoice item repository', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    databases = []
  })

  afterEach(() => {
    databases.forEach((db) => db.close())
    vi.unstubAllGlobals()
  })

  it('upgrades v1 without removing existing recipient data', async () => {
    const request = indexedDB.open('pdf-e-rechnung', 1)
    const oldDatabase = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onupgradeneeded = () => {
        request.result.createObjectStore('metadata')
        request.result.createObjectStore('recipients', { keyPath: 'id' })
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const oldWrite = oldDatabase.transaction('recipients', 'readwrite')
    oldWrite.objectStore('recipients').add({
      id: 'existing',
      name: 'Fiktiv GmbH',
      street: 'Musterweg 1',
      postalCode: '12345',
      city: 'Musterstadt',
      countryCode: 'DE',
    })
    await new Promise<void>((resolve, reject) => {
      oldWrite.oncomplete = () => resolve()
      oldWrite.onerror = () => reject(oldWrite.error)
    })
    oldDatabase.close()

    const db = await open()
    const names = await db.transaction(
      ['recipients', 'lineItems'],
      'readonly',
      (tx) => {
        const recipients = tx.objectStore('recipients').getAll()
        const lineItems = tx.objectStore('lineItems').getAll()
        return () => ({
          recipients: recipients.result.length,
          lineItems: lineItems.result.length,
        })
      },
    )
    expect(names.recipients).toBe(1)
    expect(names.lineItems).toBe(0)
    expect(await listReusableInvoiceItems(db)).toEqual([])
  })

  it('stores validated prices and taxes and allows duplicate descriptions', async () => {
    const db = await open()
    await addReusableInvoiceItem(db, {
      ...item,
      id: ' item-1 ',
      description: ' Beratung ',
    })
    await addReusableInvoiceItem(db, {
      ...item,
      id: 'item-2',
      currencyCode: 'USD',
    })

    expect(await listReusableInvoiceItems(db)).toEqual([
      item,
      { ...item, id: 'item-2', currencyCode: 'USD' },
    ])
    await expect(
      addReusableInvoiceItem(db, { ...item, id: ' item-1 ' }),
    ).rejects.toMatchObject({ code: 'collision' })
  })

  it('rejects invalid records and ID collisions without changing stored data', async () => {
    const db = await open()
    await expect(
      addReusableInvoiceItem(db, { ...item, unitPriceMinor: 1.5 }),
    ).rejects.toMatchObject({ code: 'invalid' })
    await addReusableInvoiceItem(db, item)
    await expect(
      addReusableInvoiceItem(db, { ...item, description: 'Different item' }),
    ).rejects.toMatchObject({ code: 'collision' })
    expect(await listReusableInvoiceItems(db)).toEqual([item])
  })

  it('serializes competing writes and deletes only the selected ID', async () => {
    const first = await open()
    const second = await open()
    const outcomes = await Promise.allSettled([
      addReusableInvoiceItem(first, item),
      addReusableInvoiceItem(second, item),
    ])
    expect(
      outcomes.filter((outcome) => outcome.status === 'fulfilled'),
    ).toHaveLength(1)
    await deleteReusableInvoiceItem(second, item.id)
    expect(await listReusableInvoiceItems(first)).toEqual([])
  })

  it('does not silently treat corrupt stored values as an empty catalog', async () => {
    const db = await open()
    await db.transaction(['lineItems'], 'readwrite', (tx) => {
      tx.objectStore('lineItems').add({ ...item, vatRateBasisPoints: 19000 })
      return () => undefined
    })
    await expect(listReusableInvoiceItems(db)).rejects.toMatchObject({
      code: 'invalid',
    })
  })

  it('rejects stored IDs that collide after canonicalization', async () => {
    const db = await open()
    await db.transaction(['lineItems'], 'readwrite', (tx) => {
      const store = tx.objectStore('lineItems')
      store.add(item)
      store.add({ ...item, id: ' item-1 ' })
      return () => undefined
    })
    await expect(listReusableInvoiceItems(db)).rejects.toMatchObject({
      code: 'invalid',
    })
    await expect(addReusableInvoiceItem(db, { ...item, id: 'new-item' })).rejects.toMatchObject({
      code: 'invalid',
    })
  })
})
