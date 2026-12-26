import { useCallback, useEffect, useRef, useState } from 'react'
import { DatabaseError, openAppDatabase } from './database'
import { recipientStorageKey, sameRecipient } from './recipient-companies'
import {
  RecipientStoreError,
  addRecipient,
  deleteRecipient,
  initializeRecipients,
  listRecipients,
  readLegacy,
  recipientMigrationComplete,
} from './recipient-repository'
import type { AppDatabase } from './database'
import type { Recipient } from './recipient-companies'

const memoryWarning =
  'Die lokale Datenbank ist nicht verfügbar. Änderungen gelten nur in diesem Fenster und werden nicht automatisch später gespeichert.'
const problemText = (error: unknown) =>
  error instanceof RecipientStoreError &&
  (error.code === 'invalid' || error.code === 'collision')
    ? 'Das gespeicherte Verzeichnis oder die alte Kopie ist ungültig oder widersprüchlich. Die Daten bleiben unverändert. Änderungen gelten nur in diesem Fenster.'
    : error instanceof DatabaseError && error.code === 'blocked'
      ? 'Datenbank-Upgrade blockiert: andere Fenster schließen und neu laden. Änderungen gelten nur in diesem Fenster.'
      : error instanceof DatabaseError && error.code === 'quota'
        ? 'Der lokale Speicher ist voll. Änderungen gelten nur in diesem Fenster und werden nicht automatisch später gespeichert.'
        : error instanceof DatabaseError && error.code === 'version-changed'
          ? 'Die Datenbankversion hat sich geändert. Diese Seite neu laden. Änderungen gelten nur in diesem Fenster.'
          : memoryWarning

export function useRecipientDirectory() {
  const [recipients, setRecipients] = useState<Array<Recipient>>([])
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  const [legacyPresent, setLegacyPresent] = useState(false)
  const [legacyDeletable, setLegacyDeletable] = useState(false)
  const db = useRef<AppDatabase | null>(null)
  const memory = useRef(false)
  const locked = useRef(true)
  const legacyBytes = useRef<string | null>(null)
  const channel = useRef<BroadcastChannel | null>(null)
  const sequence = useRef(0)
  const records = useRef<Array<Recipient>>([])
  const setRecords = (next: Array<Recipient>) => {
    records.current = next
    setRecipients(next)
  }

  const refresh = useCallback(async () => {
    const connection = db.current
    if (!connection || memory.current || locked.current) return
    const generation = ++sequence.current
    try {
      const next = await listRecipients(connection)
      if (generation === sequence.current) setRecords(next)
    } catch (error) {
      if (generation === sequence.current) {
        memory.current = true
        setProblem(problemText(error))
      }
    }
  }, [])

  useEffect(() => {
    let active = true
    const isActive = () => active
    memory.current = false
    locked.current = true
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel.current = new BroadcastChannel('pdf-e-rechnung-db-changes')
        channel.current.onmessage = () => {
          void refresh()
        }
      }
    } catch {
      /* focus refresh remains available */
    }
    window.addEventListener('focus', refresh)
    void (async () => {
      let connection: AppDatabase | null = null
      try {
        connection = await openAppDatabase({
          onVersionChange: () => {
            if (!isActive()) return
            sequence.current += 1
            db.current = null
            memory.current = true
            setProblem(problemText(new DatabaseError('version-changed')))
          },
        })
        if (!isActive()) {
          connection.close()
          return
        }
        db.current = connection
        const alreadyMigrated = await recipientMigrationComplete(connection)
        let text: string | null = null
        let legacyReadable = true
        try {
          text = readLegacy()
        } catch (error) {
          if (!alreadyMigrated) throw error
          legacyReadable = false
          if (isActive())
            setProblem(
              'Die alte Browser-Kopie kann nicht gelesen werden; sie wurde nicht verändert.',
            )
        }
        legacyBytes.current = text
        if (isActive()) setLegacyPresent(text !== null)
        const next = alreadyMigrated
          ? await listRecipients(connection)
          : await initializeRecipients(connection, text)
        if (isActive() && !memory.current) {
          setRecords(next)
          setLegacyDeletable(legacyReadable)
        }
      } catch (error) {
        connection?.close()
        if (!isActive()) return
        db.current = null
        memory.current = true
        setProblem(problemText(error))
      } finally {
        if (isActive()) {
          locked.current = false
          setBusy(false)
          void refresh()
        }
      }
    })()
    return () => {
      active = false
      sequence.current += 1
      db.current?.close()
      db.current = null
      channel.current?.close()
      channel.current = null
      window.removeEventListener('focus', refresh)
    }
  }, [refresh])

  async function mutate(
    kind: 'add' | 'delete',
    value: Recipient | string,
  ): Promise<boolean> {
    if (locked.current) return false
    locked.current = true
    setBusy(true)
    sequence.current += 1
    const before = records.current
    const next =
      kind === 'add' && typeof value !== 'string'
        ? [...before, value]
        : before.filter((item) => item.id !== value)
    if (
      kind === 'add' &&
      typeof value !== 'string' &&
      before.some((item) => sameRecipient(item, value))
    ) {
      locked.current = false
      setBusy(false)
      return false
    }
    try {
      if (!memory.current && db.current) {
        if (kind === 'add' && typeof value !== 'string')
          await addRecipient(db.current, value)
        else if (typeof value === 'string')
          await deleteRecipient(db.current, value)
        try {
          channel.current?.postMessage('recipients-changed')
        } catch {
          /* focus refresh remains available */
        }
        try {
          setRecords(await listRecipients(db.current))
        } catch (error) {
          setRecords(next)
          memory.current = true
          setProblem(problemText(error))
        }
      } else setRecords(next)
      return true
    } catch (error) {
      if (error instanceof RecipientStoreError && error.code === 'duplicate') {
        setProblem(
          'Dieser Empfänger ist bereits gespeichert. Bitte das Verzeichnis neu laden.',
        )
        return false
      }
      memory.current = true
      setProblem(problemText(error))
      setRecords(next)
      return true
    } finally {
      locked.current = false
      setBusy(false)
      void refresh()
    }
  }

  function removeLegacy(): boolean {
    try {
      if (!legacyDeletable || locked.current || memory.current) return false
      if (readLegacy() !== legacyBytes.current) {
        setProblem(
          'Die alte Kopie wurde geändert. Bitte neu laden, bevor sie gelöscht wird.',
        )
        return false
      }
      localStorage.removeItem(recipientStorageKey)
      legacyBytes.current = null
      setLegacyPresent(false)
      return true
    } catch {
      setProblem('Die alte Browser-Kopie konnte nicht gelöscht werden.')
      return false
    }
  }

  return {
    recipients,
    problem,
    busy,
    legacyPresent,
    legacyDeletable: legacyDeletable && !memory.current && !busy,
    removeLegacy,
    add: (value: Recipient) => mutate('add', value),
    remove: (id: string) => mutate('delete', id),
  }
}
