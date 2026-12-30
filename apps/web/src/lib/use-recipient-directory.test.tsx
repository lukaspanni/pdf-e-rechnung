import { act, renderHook, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseError, openAppDatabase } from './database'
import { recipientStorageKey } from './recipient-companies'
import {
  importSelectedRecipients,
  listRecipients,
} from './recipient-repository'
import * as repository from './recipient-repository'
import { useRecipientDirectory } from './use-recipient-directory'
import type { Recipient } from './recipient-companies'

const existing: Recipient = {
  id: 'existing',
  name: 'Fiktiv GmbH',
  street: 'Musterweg 1',
  postalCode: '12345',
  city: 'Musterstadt',
  countryCode: 'DE',
}
const other: Recipient = { ...existing, id: 'other', name: 'Zweite GmbH' }

describe('recipient database state', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('BroadcastChannel', undefined)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps edits in memory after a failed initial read even if the database recovers', async () => {
    const db = await openAppDatabase()
    await importSelectedRecipients(db, [existing])
    db.close()
    const factory = indexedDB
    vi.spyOn(factory, 'open').mockImplementationOnce(() => {
      throw new Error('private data')
    })
    const { result, unmount } = renderHook(() => useRecipientDirectory())
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(result.current.problem).toMatch(/nur in diesem Fenster/)
    await act(async () => {
      await result.current.add(other)
    })
    act(() => window.dispatchEvent(new Event('focus')))
    expect(result.current.recipients).toMatchObject([other])
    const recovered = await openAppDatabase()
    expect(await listRecipients(recovered)).toMatchObject([existing])
    recovered.close()
    unmount()
  })

  it('does not overwrite existing records after a failed database read and recovery', async () => {
    const db = await openAppDatabase()
    await importSelectedRecipients(db, [existing])
    db.close()
    const failedRead = vi
      .spyOn(repository, 'listRecipients')
      .mockRejectedValueOnce(new DatabaseError('aborted'))
    const { result, unmount } = renderHook(() => useRecipientDirectory())
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(result.current.problem).toMatch(/nur in diesem Fenster/)
    failedRead.mockRestore()
    await act(async () => {
      await result.current.add(other)
    })
    act(() => window.dispatchEvent(new Event('focus')))
    const recovered = await openAppDatabase()
    expect(await listRecipients(recovered)).toMatchObject([existing])
    recovered.close()
    unmount()
  })

  it('warns on quota failure and never silently flushes memory changes after recovery', async () => {
    const { result, unmount } = renderHook(() => useRecipientDirectory())
    await waitFor(() => expect(result.current.busy).toBe(false))
    const fail = vi
      .spyOn(repository, 'addRecipient')
      .mockRejectedValueOnce(new DatabaseError('quota'))
    await act(async () => {
      await result.current.add(existing)
    })
    expect(result.current.problem).toMatch(
      /nicht automatisch später gespeichert/,
    )
    fail.mockRestore()
    await act(async () => {
      await result.current.add(other)
    })
    const db = await openAppDatabase()
    expect(await listRecipients(db)).toEqual([])
    expect(result.current.recipients).toMatchObject([existing, other])
    db.close()
    unmount()
  })

  it('loads an already-migrated database when legacy storage is inaccessible', async () => {
    const db = await openAppDatabase()
    await importSelectedRecipients(db, [existing])
    db.close()
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('private legacy data')
      },
      removeItem: vi.fn(),
    })
    const { result, unmount } = renderHook(() => useRecipientDirectory())
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(result.current.recipients).toMatchObject([existing])
    expect(result.current.problem).toMatch(/alte Browser-Kopie/)
    expect(result.current.legacy.kind).toBe('none')
    unmount()
  })

  it('allows immediate deletion using the initial database revision while refresh is delayed', async () => {
    const db = await openAppDatabase()
    await importSelectedRecipients(db, [existing])
    const actual = repository.listRecipients
    const delayed = new Promise<Array<Recipient>>(() => {})
    const spy = vi
      .spyOn(repository, 'listRecipients')
      .mockImplementationOnce(actual)
      .mockImplementationOnce(() => delayed)
    const { result, unmount } = renderHook(() => useRecipientDirectory())
    await waitFor(() => {
      expect(result.current.busy).toBe(false)
      expect(spy).toHaveBeenCalledTimes(2)
    })
    const snapshot = result.current.recipients[0]!
    expect(snapshot.revision).toBe((await actual(db))[0]?.revision)
    await act(async () => {
      expect(await result.current.remove(snapshot)).toBe(true)
    })
    expect(await actual(db)).toEqual([])
    unmount()
    db.close()
  })

  it('reports a committed import and broadcasts even when its subsequent read fails', async () => {
    const postMessage = vi.fn()
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        onmessage: (() => void) | null = null
        postMessage = postMessage
        close() {}
      },
    )
    const text = JSON.stringify({ version: 1, recipients: [existing] })
    vi.stubGlobal('localStorage', { getItem: () => text })
    const actual = repository.listRecipients
    const listSpy = vi.spyOn(repository, 'listRecipients')
    const { result, unmount } = renderHook(() => useRecipientDirectory())
    await waitFor(() => {
      expect(result.current.busy).toBe(false)
      expect(listSpy.mock.calls.length).toBeGreaterThanOrEqual(2)
    })
    await act(async () => {
      await listSpy.mock.results[1]?.value
    })
    listSpy.mockRejectedValueOnce(new DatabaseError('aborted'))
    await act(async () => {
      expect(
        await result.current.importLegacy(
          [existing.id],
          result.current.legacy.revision,
        ),
      ).toBe(true)
    })
    expect(postMessage).toHaveBeenCalledWith('recipients-changed')
    expect(result.current.problem).toMatch(/Import wurde gespeichert/)
    expect(result.current.problem).not.toMatch(
      /Datenbank und die alte Kopie wurden nicht verändert/,
    )
    const db = await openAppDatabase()
    expect(await actual(db)).toMatchObject([existing])
    expect(result.current.recipients).toMatchObject([existing])
    db.close()
    unmount()
  })

  it('fails closed on import storage failure and keeps subsequent edits in memory', async () => {
    const text = JSON.stringify({ version: 1, recipients: [existing] })
    const stored = new Map([[recipientStorageKey, text]])
    const storage = {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: vi.fn((key: string, value: string) => stored.set(key, value)),
      removeItem: vi.fn((key: string) => stored.delete(key)),
    }
    vi.stubGlobal('localStorage', storage)
    const db = await openAppDatabase()
    await importSelectedRecipients(db, [other])
    const { result, unmount } = renderHook(() => useRecipientDirectory())
    await waitFor(() => expect(result.current.busy).toBe(false))
    vi.spyOn(repository, 'importSelectedRecipients').mockRejectedValueOnce(
      new DatabaseError('quota'),
    )
    await act(async () => {
      expect(
        await result.current.importLegacy(
          [existing.id],
          result.current.legacy.revision,
        ),
      ).toBe(false)
    })
    expect(result.current.problem).toMatch(/nur in diesem Fenster/)
    expect(result.current.legacyAvailable).toBe(false)
    expect(result.current.recipients).toMatchObject([other])
    await act(async () => {
      expect(await result.current.add(existing)).toBe(true)
    })
    act(() => window.dispatchEvent(new Event('focus')))
    expect(result.current.recipients).toMatchObject([other, existing])
    expect(await listRecipients(db)).toMatchObject([other])
    expect(storage.getItem(recipientStorageKey)).toBe(text)
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(storage.removeItem).not.toHaveBeenCalled()
    db.close()
    unmount()
  })

  it('leaves persistent storage usable after an import collision', async () => {
    const text = JSON.stringify({ version: 1, recipients: [existing] })
    vi.stubGlobal('localStorage', { getItem: () => text })
    const db = await openAppDatabase()
    await importSelectedRecipients(db, [{ ...existing, name: 'Andere GmbH' }])
    const { result, unmount } = renderHook(() => useRecipientDirectory())
    await waitFor(() => expect(result.current.busy).toBe(false))
    await act(async () => {
      expect(
        await result.current.importLegacy(
          [existing.id],
          result.current.legacy.revision,
        ),
      ).toBe(false)
    })
    expect(result.current.problem).toMatch(/Kennung/)
    expect(result.current.legacyAvailable).toBe(true)
    await act(async () => {
      expect(await result.current.add(other)).toBe(true)
    })
    expect(await listRecipients(db)).toMatchObject([
      { ...existing, name: 'Andere GmbH' },
      other,
    ])
    db.close()
    unmount()
  })

  it('never deletes a legacy copy if migration fails', async () => {
    const removeItem = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => '{', removeItem })
    const { result, unmount } = renderHook(() => useRecipientDirectory())
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(result.current.legacy.kind).toBe('invalid')
    expect(removeItem).not.toHaveBeenCalled()
    unmount()
  })

  it('detects an old tab creating or changing the legacy copy and only imports selected entries', async () => {
    let text: string | null = null
    vi.stubGlobal('localStorage', { getItem: () => text, removeItem: vi.fn() })
    const { result, unmount } = renderHook(() => useRecipientDirectory())
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(result.current.legacy.kind).toBe('none')
    text = JSON.stringify({ version: 1, recipients: [existing, other] })
    act(() =>
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'pdf-e-rechnung.recipient-companies.v1',
        }),
      ),
    )
    expect(result.current.legacy.kind).toBe('available')
    expect(result.current.legacyChanged).toBe(true)
    const revision = result.current.legacy.revision
    expect(result.current.recipients).toEqual([])
    await act(async () => {
      expect(await result.current.importLegacy([other.id], revision)).toBe(true)
    })
    expect(result.current.recipients).toMatchObject([other])
    text = JSON.stringify({ version: 1, recipients: [existing] })
    act(() => window.dispatchEvent(new Event('focus')))
    expect(result.current.legacy.revision).not.toBe(revision)
    expect(result.current.recipients).toMatchObject([other])
    await act(async () => {
      expect(
        await result.current.importLegacy(
          [existing.id],
          result.current.legacy.revision,
        ),
      ).toBe(true)
    })
    expect(result.current.recipients).toMatchObject([other, existing])
    unmount()
  })

  it('refuses a stale selection if old storage changed without an event', async () => {
    let text = JSON.stringify({ version: 1, recipients: [existing] })
    vi.stubGlobal('localStorage', { getItem: () => text, removeItem: vi.fn() })
    const { result, unmount } = renderHook(() => useRecipientDirectory())
    await waitFor(() => expect(result.current.busy).toBe(false))
    const revision = result.current.legacy.revision
    text = JSON.stringify({ version: 1, recipients: [other] })
    await act(async () => {
      expect(await result.current.importLegacy([existing.id], revision)).toBe(
        false,
      )
    })
    expect(result.current.problem).toMatch(/Auswahl erneut prüfen/)
    expect(result.current.recipients).toEqual([])
    expect(result.current.legacy.kind).toBe('available')
    unmount()
  })

  it('aborts a selected import if the legacy copy changes while the transaction waits', async () => {
    let text = JSON.stringify({ version: 1, recipients: [existing] })
    vi.stubGlobal('localStorage', { getItem: () => text })
    const { result, unmount } = renderHook(() => useRecipientDirectory())
    await waitFor(() => expect(result.current.busy).toBe(false))
    const original = repository.importSelectedRecipients
    vi.spyOn(repository, 'importSelectedRecipients').mockImplementationOnce(
      (db, entries, guard) => {
        text = JSON.stringify({ version: 1, recipients: [other] })
        return original(db, entries, guard)
      },
    )
    await act(async () => {
      expect(
        await result.current.importLegacy(
          [existing.id],
          result.current.legacy.revision,
        ),
      ).toBe(false)
    })
    expect(result.current.problem).toMatch(/Auswahl erneut prüfen/)
    expect(result.current.recipients).toEqual([])
    expect(result.current.legacyAvailable).toBe(true)
    const db = await openAppDatabase()
    expect(await listRecipients(db)).toEqual([])
    await act(async () => {
      expect(await result.current.add(other)).toBe(true)
    })
    expect(await listRecipients(db)).toMatchObject([other])
    db.close()
    unmount()
  })

  it('keeps the memory-only warning when a later legacy read fails', async () => {
    let fail = false
    vi.stubGlobal('localStorage', {
      getItem: () => {
        if (fail) throw new Error('private data')
        return null
      },
    })
    vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
      throw new Error('private data')
    })
    const { result, unmount } = renderHook(() => useRecipientDirectory())
    await waitFor(() => expect(result.current.busy).toBe(false))
    fail = true
    act(() => window.dispatchEvent(new Event('focus')))
    expect(result.current.problem).toMatch(/nur in diesem Fenster/)
    expect(result.current.problem).toMatch(/alte Browser-Kopie/)
    unmount()
  })

  it('does not silently resurrect deleted recipients when IndexedDB is cleared', async () => {
    const text = JSON.stringify({ version: 1, recipients: [existing] })
    vi.stubGlobal('localStorage', { getItem: () => text, removeItem: vi.fn() })
    const first = renderHook(() => useRecipientDirectory())
    await waitFor(() => expect(first.result.current.busy).toBe(false))
    expect(first.result.current.recipients).toEqual([])
    await act(async () => {
      await first.result.current.importLegacy(
        [existing.id],
        first.result.current.legacy.revision,
      )
    })
    await act(async () => {
      await first.result.current.remove(first.result.current.recipients[0]!)
    })
    first.unmount()
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase('pdf-e-rechnung')
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
    const second = renderHook(() => useRecipientDirectory())
    await waitFor(() => expect(second.result.current.busy).toBe(false))
    expect(second.result.current.recipients).toEqual([])
    expect(second.result.current.legacy.kind).toBe('available')
    expect(text).toContain('Fiktiv GmbH')
    second.unmount()
  })

  it('refreshes other tabs on focus without changing their invoice draft', async () => {
    const first = renderHook(() => useRecipientDirectory())
    const second = renderHook(() => useRecipientDirectory())
    await waitFor(() =>
      expect(first.result.current.busy || second.result.current.busy).toBe(
        false,
      ),
    )
    await act(async () => {
      await first.result.current.add(existing)
    })
    act(() => window.dispatchEvent(new Event('focus')))
    await waitFor(() =>
      expect(second.result.current.recipients).toMatchObject([existing]),
    )
    first.unmount()
    second.unmount()
  })
})
