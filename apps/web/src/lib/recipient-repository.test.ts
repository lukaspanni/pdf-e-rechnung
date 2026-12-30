import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseError, openAppDatabase } from './database'
import {
  addRecipient,
  deleteRecipient,
  importSelectedRecipients,
  listRecipients,
} from './recipient-repository'
import type { AppDatabase } from './database'
import type { Recipient } from './recipient-companies'

const recipient: Recipient = {
  id: 'one',
  name: 'Fiktiv GmbH',
  street: 'Musterweg 1',
  postalCode: '12345',
  city: 'Musterstadt',
  countryCode: 'DE',
}
let databases: Array<AppDatabase> = []
const open = async () => {
  const db = await openAppDatabase()
  databases.push(db)
  return db
}

describe('IndexedDB recipient repository', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    databases = []
  })
  afterEach(() => {
    databases.forEach((db) => db.close())
    vi.unstubAllGlobals()
  })

  it('imports selected records atomically and is idempotent while they exist', async () => {
    const first = await open()
    const second = await open()
    const [a, b] = await Promise.all([
      importSelectedRecipients(first, [recipient]),
      importSelectedRecipients(second, [recipient]),
    ])
    expect(a).toEqual([recipient])
    expect(b).toEqual([recipient])
    const snapshot = (await listRecipients(first))[0]!
    expect(await deleteRecipient(first, snapshot)).toBe(true)
    expect(await listRecipients(second)).toEqual([])
  })

  it('preserves padded IDs as exact keys for additions, imports, and deletion', async () => {
    const db = await open()
    const padded = { ...recipient, id: ' one ' }
    await addRecipient(db, padded)
    const first = (await listRecipients(db))[0]!
    expect(first.id).toBe(' one ')
    expect(await deleteRecipient(db, first)).toBe(true)
    await importSelectedRecipients(db, [padded])
    const imported = (await listRecipients(db))[0]!
    expect(imported.id).toBe(' one ')
    expect(await deleteRecipient(db, imported)).toBe(true)
    expect(await listRecipients(db)).toEqual([])
  })

  it('aborts invalid data and ID collisions without partial imports', async () => {
    const db = await open()
    await expect(
      importSelectedRecipients(db, [{ ...recipient, city: '' }]),
    ).rejects.toMatchObject({
      code: 'invalid',
    })
    expect(await listRecipients(db)).toEqual([])
    await db.transaction(['recipients'], 'readwrite', (tx) => {
      tx.objectStore('recipients').add({ ...recipient, street: 'Alt 2' })
      return () => undefined
    })
    await expect(
      importSelectedRecipients(db, [
        { ...recipient, id: 'new', name: 'Neue GmbH' },
        recipient,
      ]),
    ).rejects.toMatchObject({
      code: 'collision',
    })
    expect(await listRecipients(db)).toMatchObject([{ street: 'Alt 2' }])
    expect(await deleteRecipient(db, (await listRecipients(db))[0]!)).toBe(true)
    expect(await importSelectedRecipients(db, [recipient])).toEqual([recipient])
  })

  it('serializes competing writes and checks duplicates in the same transaction', async () => {
    const a = await open()
    const b = await open()
    const results = await Promise.allSettled([
      addRecipient(a, recipient),
      addRecipient(b, { ...recipient, id: 'two' }),
    ])
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1)
    expect(await listRecipients(a)).toHaveLength(1)
    await addRecipient(b, { ...recipient, id: 'branch', street: 'Musterweg 2' })
    const snapshot = (await listRecipients(a)).find(
      (item) => item.id === 'one',
    )!
    expect(await deleteRecipient(a, snapshot)).toBe(true)
    expect(await listRecipients(b)).toMatchObject([{ id: 'branch' }])
  })

  it('does not delete a reimported record with the same id and values using a stale confirmation', async () => {
    const first = await open()
    const second = await open()
    await importSelectedRecipients(first, [recipient])
    const oldSnapshot = (await listRecipients(first))[0]!
    expect(
      await deleteRecipient(second, (await listRecipients(second))[0]!),
    ).toBe(true)
    await importSelectedRecipients(second, [recipient])
    expect(await deleteRecipient(first, oldSnapshot)).toBe(false)
    expect(await listRecipients(second)).toMatchObject([recipient])
  })

  it('upgrades version 2 without dropping recipients and rejects older connections', async () => {
    const request = indexedDB.open('pdf-e-rechnung', 2)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('metadata')
      request.result.createObjectStore('recipients', { keyPath: 'id' })
      request.result.createObjectStore('lineItems', { keyPath: 'id' })
      request.transaction!.objectStore('recipients').add(recipient)
      request
        .transaction!.objectStore('lineItems')
        .add({ id: 'item', description: 'Preserved' })
    }
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    old.onversionchange = () => old.close()
    const upgraded = await open()
    const snapshots = await listRecipients(upgraded)
    expect(snapshots).toMatchObject([recipient])
    expect(snapshots[0]?.revision).toBeTruthy()
    const item = await upgraded.transaction(['lineItems'], 'readonly', (tx) => {
      const itemRequest = tx.objectStore('lineItems').get('item')
      return () => itemRequest.result
    })
    expect(item).toEqual({ id: 'item', description: 'Preserved' })
    const obsolete = indexedDB.open('pdf-e-rechnung', 2)
    await expect(
      new Promise((resolve, reject) => {
        obsolete.onsuccess = () => resolve(obsolete.result)
        obsolete.onerror = () => reject(obsolete.error)
      }),
    ).rejects.toMatchObject({ name: 'VersionError' })
  })

  it('upgrades version 1 while retaining recipients and metadata and creating line items', async () => {
    const request = indexedDB.open('pdf-e-rechnung', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('metadata')
      request.result.createObjectStore('recipients', { keyPath: 'id' })
      request.transaction!.objectStore('metadata').put('retained', 'legacy-key')
      request.transaction!.objectStore('recipients').add(recipient)
    }
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    old.close()
    const upgraded = await open()
    expect(await listRecipients(upgraded)).toMatchObject([recipient])
    const state = await upgraded.transaction(
      ['metadata', 'lineItems'],
      'readwrite',
      (tx) => {
        const legacy = tx.objectStore('metadata').get('legacy-key')
        tx.objectStore('lineItems').add({ id: 'item', description: 'New' })
        return () => legacy.result
      },
    )
    expect(state).toBe('retained')
    const items = await upgraded.transaction(
      ['lineItems'],
      'readonly',
      (tx) => {
        const itemRequest = tx.objectStore('lineItems').getAll()
        return () => itemRequest.result
      },
    )
    expect(items).toEqual([{ id: 'item', description: 'New' }])
  })

  it('does not commit queued writes after a thrown work callback or abort', async () => {
    const db = await open()
    await expect(
      db.transaction(['recipients'], 'readwrite', (tx) => {
        tx.objectStore('recipients').add(recipient)
        throw new Error('private data')
      }),
    ).rejects.toMatchObject({
      code: 'aborted',
      message: 'Local database operation failed',
    })
    expect(await listRecipients(db)).toEqual([])
    await expect(
      db.transaction(['recipients'], 'readwrite', (tx) => {
        tx.objectStore('recipients').add(recipient)
        tx.abort()
        return () => undefined
      }),
    ).rejects.toBeInstanceOf(DatabaseError)
    expect(await listRecipients(db)).toEqual([])
  })

  it('closes on version change and reports blocked upgrades without hanging', async () => {
    const listener = vi.fn()
    const db = await openAppDatabase({ onVersionChange: listener })
    databases.push(db)
    const upgrade = indexedDB.open('pdf-e-rechnung', 4)
    await new Promise<void>((resolve, reject) => {
      upgrade.onsuccess = () => {
        upgrade.result.close()
        resolve()
      }
      upgrade.onerror = () => reject(upgrade.error)
    })
    expect(listener).toHaveBeenCalledOnce()
    await expect(listRecipients(db)).rejects.toMatchObject({
      code: 'version-changed',
    })
    await expect(openAppDatabase()).rejects.toMatchObject({
      code: 'version-changed',
    })
  })

  it('reports a blocked database upgrade instead of waiting indefinitely', async () => {
    const request = indexedDB.open('pdf-e-rechnung', 1)
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const original = indexedDB.open.bind(indexedDB)
    const spy = vi
      .spyOn(indexedDB, 'open')
      .mockImplementation((name) => original(name, 3))
    await expect(openAppDatabase()).rejects.toMatchObject({ code: 'blocked' })
    old.close()
    spy.mockRestore()
  })
})
