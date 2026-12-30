import { useCallback, useEffect, useRef, useState } from 'react'
import { DatabaseError, openAppDatabase } from './database'
import {
  parseLegacyRecipients,
  recipientStorageKey,
  sameRecipient,
} from './recipient-companies'
import {
  RecipientStoreError,
  addRecipient,
  deleteRecipient,
  importSelectedRecipients,
  listRecipients,
  readLegacy,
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

export type LegacyRecipients =
  | { kind: 'none'; revision: number }
  | { kind: 'invalid'; revision: number }
  | { kind: 'available'; revision: number; recipients: Array<Recipient> }

export function useRecipientDirectory() {
  const [recipients, setRecipients] = useState<Array<Recipient>>([])
  const [problem, setProblem] = useState<string | null>(null)
  const [legacyProblem, setLegacyProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  const [legacy, setLegacy] = useState<LegacyRecipients>({
    kind: 'none',
    revision: 0,
  })
  const [legacyChanged, setLegacyChanged] = useState(false)
  const db = useRef<AppDatabase | null>(null)
  const memory = useRef(false)
  const locked = useRef(true)
  const legacyBytes = useRef<string | null | undefined>(undefined)
  const legacyRef = useRef<LegacyRecipients>({ kind: 'none', revision: 0 })
  const channel = useRef<BroadcastChannel | null>(null)
  const sequence = useRef(0)
  const records = useRef<Array<Recipient>>([])
  const setRecords = (next: Array<Recipient>) => {
    records.current = next
    setRecipients(next)
  }

  const refreshLegacy = useCallback(() => {
    try {
      const text = readLegacy()
      if (text === legacyBytes.current) return
      setLegacyChanged(legacyBytes.current !== undefined)
      legacyBytes.current = text
      const revision = legacyRef.current.revision + 1
      const parsed = text === null ? null : parseLegacyRecipients(text)
      const next: LegacyRecipients =
        text === null
          ? { kind: 'none', revision }
          : parsed
            ? { kind: 'available', revision, recipients: parsed }
            : { kind: 'invalid', revision }
      legacyRef.current = next
      setLegacy(next)
    } catch {
      setLegacyProblem(
        'Die alte Browser-Kopie kann nicht gelesen werden; sie wurde nicht verändert.',
      )
    }
  }, [])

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
    const handleFocus = () => {
      refreshLegacy()
      void refresh()
    }
    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === recipientStorageKey)
        refreshLegacy()
    }
    window.addEventListener('focus', handleFocus)
    window.addEventListener('storage', handleStorage)
    refreshLegacy()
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
        const next = await listRecipients(connection)
        if (isActive() && !memory.current) {
          setRecords(next)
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
      window.removeEventListener('focus', handleFocus)
      window.removeEventListener('storage', handleStorage)
    }
  }, [refresh, refreshLegacy])

  async function mutate(
    kind: 'add' | 'delete',
    value: Recipient,
  ): Promise<boolean> {
    if (locked.current) return false
    locked.current = true
    setBusy(true)
    sequence.current += 1
    const before = records.current
    const next =
      kind === 'add'
        ? [...before, value]
        : before.filter((item) => item.id !== value.id)
    if (
      kind === 'delete' &&
      !before.some(
        (item) =>
          item.id === value.id &&
          item.revision === value.revision &&
          JSON.stringify(item) === JSON.stringify(value),
      )
    ) {
      locked.current = false
      setBusy(false)
      return false
    }
    if (kind === 'add' && before.some((item) => sameRecipient(item, value))) {
      locked.current = false
      setBusy(false)
      return false
    }
    try {
      if (!memory.current && db.current) {
        if (kind === 'add') await addRecipient(db.current, value)
        else if (!(await deleteRecipient(db.current, value))) {
          setProblem(
            'Das Verzeichnis wurde geändert. Bitte den Empfänger erneut auswählen.',
          )
          return false
        }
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
      } else {
        const revision = crypto.randomUUID()
        setRecords(next.map((item) => ({ ...item, revision })))
      }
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
      const revision = crypto.randomUUID()
      setRecords(next.map((item) => ({ ...item, revision })))
      return true
    } finally {
      locked.current = false
      setBusy(false)
      void refresh()
    }
  }

  async function importLegacy(
    ids: Array<string>,
    revision: number,
  ): Promise<boolean> {
    const snapshot = legacyRef.current
    const connection = db.current
    if (
      locked.current ||
      memory.current ||
      !connection ||
      snapshot.kind !== 'available' ||
      snapshot.revision !== revision ||
      !ids.length
    )
      return false
    try {
      if (readLegacy() !== legacyBytes.current) {
        refreshLegacy()
        setLegacyProblem(
          'Die alte Kopie wurde geändert. Bitte die Auswahl erneut prüfen.',
        )
        return false
      }
    } catch {
      setLegacyProblem(
        'Die alte Browser-Kopie kann nicht gelesen werden; sie wurde nicht verändert.',
      )
      return false
    }
    const selected = snapshot.recipients.filter((item) => ids.includes(item.id))
    if (selected.length !== new Set(ids).size) return false
    locked.current = true
    setBusy(true)
    sequence.current += 1
    try {
      const source = legacyBytes.current
      const imported = await importSelectedRecipients(
        connection,
        selected,
        () => readLegacy() === source,
      )
      try {
        channel.current?.postMessage('recipients-changed')
      } catch {
        /* focus refresh remains available */
      }
      try {
        const current = await listRecipients(connection)
        current.sort(
          (a, b) =>
            imported.findIndex((item) => item.id === a.id) -
            imported.findIndex((item) => item.id === b.id),
        )
        setRecords(current)
        setLegacyProblem(null)
      } catch {
        const memoryRevision = crypto.randomUUID()
        setRecords(
          imported.map((item) => ({ ...item, revision: memoryRevision })),
        )
        memory.current = true
        setLegacyProblem(
          'Der Import wurde gespeichert, aber das Verzeichnis konnte nicht erneut gelesen werden. Bitte die Seite neu laden; weitere Änderungen gelten nur in diesem Fenster.',
        )
      }
      return true
    } catch (error) {
      if (
        !(error instanceof RecipientStoreError) ||
        (error.code !== 'collision' && error.code !== 'legacy-changed')
      ) {
        memory.current = true
        setProblem(problemText(error))
      }
      setLegacyProblem(
        error instanceof RecipientStoreError && error.code === 'collision'
          ? 'Der Import wurde abgebrochen: eine gespeicherte Kennung hat andere Angaben. Keine Einträge wurden überschrieben.'
          : error instanceof RecipientStoreError &&
              error.code === 'legacy-changed'
            ? 'Die alte Kopie wurde geändert. Bitte die Auswahl erneut prüfen.'
            : 'Der Import konnte nicht bestätigt werden. Die alte Kopie wurde nicht verändert; bitte den Datenbankstand nach dem Neuladen prüfen.',
      )
      return false
    } finally {
      locked.current = false
      setBusy(false)
      refreshLegacy()
      void refresh()
    }
  }

  return {
    recipients,
    problem: [problem, legacyProblem].filter(Boolean).join(' ') || null,
    busy,
    legacy,
    legacyChanged,
    legacyAvailable: !memory.current && !busy,
    importLegacy,
    add: (value: Recipient) => mutate('add', value),
    remove: (value: Recipient) => mutate('delete', value),
  }
}
