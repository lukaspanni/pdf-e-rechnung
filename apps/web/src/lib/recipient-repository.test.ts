import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseError, openAppDatabase } from './database'
import {
  addRecipient,
  deleteRecipient,
  initializeRecipients,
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
const legacy = JSON.stringify({ version: 1, recipients: [recipient] })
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

  it('imports atomically once, retains legacy bytes, and never resurrects deletions', async () => {
    const first = await open()
    const second = await open()
    const [a, b] = await Promise.all([
      initializeRecipients(first, legacy),
      initializeRecipients(second, legacy),
    ])
    expect(a).toEqual([recipient])
    expect(b).toEqual([recipient])
    await deleteRecipient(first, recipient.id)
    expect(await initializeRecipients(second, legacy)).toEqual([])
    expect(legacy).toContain('Fiktiv GmbH')
  })

  it('aborts malformed data and id collisions without partial imports or markers', async () => {
    const db = await open()
    await expect(initializeRecipients(db, '{')).rejects.toMatchObject({
      code: 'invalid',
    })
    expect(await listRecipients(db)).toEqual([])
    await db.transaction(['recipients'], 'readwrite', (tx) => {
      tx.objectStore('recipients').add({ ...recipient, street: 'Alt 2' })
      return () => undefined
    })
    await expect(initializeRecipients(db, legacy)).rejects.toMatchObject({
      code: 'collision',
    })
    expect(await listRecipients(db)).toMatchObject([{ street: 'Alt 2' }])
    await deleteRecipient(db, recipient.id)
    expect(await initializeRecipients(db, legacy)).toEqual([recipient])
  })

  it('serializes competing writes and checks duplicates in the same transaction', async () => {
    const a = await open()
    const b = await open()
    await initializeRecipients(a, null)
    const results = await Promise.allSettled([
      addRecipient(a, recipient),
      addRecipient(b, { ...recipient, id: 'two' }),
    ])
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1)
    expect(await listRecipients(a)).toHaveLength(1)
    await addRecipient(b, { ...recipient, id: 'branch', street: 'Musterweg 2' })
    await deleteRecipient(a, 'one')
    expect(await listRecipients(b)).toMatchObject([{ id: 'branch' }])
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
    const upgrade = indexedDB.open('pdf-e-rechnung', 2)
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
      .mockImplementation((name) => original(name, 2))
    await expect(openAppDatabase()).rejects.toMatchObject({ code: 'blocked' })
    old.close()
    spy.mockRestore()
  })
})
