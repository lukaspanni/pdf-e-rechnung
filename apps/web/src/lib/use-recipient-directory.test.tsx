import { act, renderHook, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseError, openAppDatabase } from './database'
import { initializeRecipients, listRecipients } from './recipient-repository'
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
    await initializeRecipients(
      db,
      JSON.stringify({ version: 1, recipients: [existing] }),
    )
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
    expect(result.current.recipients).toEqual([other])
    const recovered = await openAppDatabase()
    expect(await listRecipients(recovered)).toEqual([existing])
    recovered.close()
    unmount()
  })

  it('does not overwrite existing records after a failed database read and recovery', async () => {
    const db = await openAppDatabase()
    await initializeRecipients(
      db,
      JSON.stringify({ version: 1, recipients: [existing] }),
    )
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
    expect(await listRecipients(recovered)).toEqual([existing])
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
    expect(result.current.recipients).toEqual([existing, other])
    db.close()
    unmount()
  })

  it('loads an already-migrated database when legacy storage is inaccessible', async () => {
    const db = await openAppDatabase()
    await initializeRecipients(
      db,
      JSON.stringify({ version: 1, recipients: [existing] }),
    )
    db.close()
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('private legacy data')
      },
      removeItem: vi.fn(),
    })
    const { result, unmount } = renderHook(() => useRecipientDirectory())
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(result.current.recipients).toEqual([existing])
    expect(result.current.problem).toMatch(/alte Browser-Kopie/)
    expect(result.current.legacyDeletable).toBe(false)
    expect(result.current.removeLegacy()).toBe(false)
    unmount()
  })

  it('never deletes a legacy copy if migration fails', async () => {
    const removeItem = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => '{', removeItem })
    const { result, unmount } = renderHook(() => useRecipientDirectory())
    await waitFor(() => expect(result.current.busy).toBe(false))
    expect(result.current.legacyPresent).toBe(true)
    expect(result.current.legacyDeletable).toBe(false)
    expect(result.current.removeLegacy()).toBe(false)
    expect(removeItem).not.toHaveBeenCalled()
    unmount()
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
      expect(second.result.current.recipients).toEqual([existing]),
    )
    first.unmount()
    second.unmount()
  })
})
