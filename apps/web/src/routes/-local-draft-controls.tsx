import { useEffect, useRef, useState } from 'react'
import { clearExportReviews } from '@app/invoice-core'
import type { InvoiceDraft } from '@app/invoice-core'
import type { LocalDraftSnapshot } from '@/lib/local-draft'
import {
  inspectLocalDraftSlot,
  readLocalDraft,
  saveLocalDraft,
} from '@/lib/local-draft'
import { loadExtractionSettingsState } from '@/lib/extraction-settings'
import { Button } from '@/components/ui/button'

type Slot =
  | { kind: 'checking' }
  | { kind: 'occupied' }
  | { kind: 'blocked'; message: string }
  | { kind: 'pending'; draft: InvoiceDraft; snapshot: LocalDraftSnapshot }
  | { kind: 'active'; snapshot: LocalDraftSnapshot }

function consentGuardedStorage(storage: Storage, valid: () => boolean) {
  const check = () => {
    const consent = loadExtractionSettingsState(storage)
    if (!valid() || consent.problem || !consent.settings.localDraftEnabled)
      throw new Error('Local draft consent changed')
  }
  return {
    getItem: (key: string) => {
      check()
      return storage.getItem(key)
    },
    removeItem: (key: string) => {
      check()
      storage.removeItem(key)
    },
    setItem: (key: string, value: string) => {
      check()
      storage.setItem(key, value)
    },
  }
}

export function LocalDraftControls({
  enabled,
  file,
  draft,
  ready,
  isCurrent,
  onRestore,
}: {
  enabled: boolean
  file: File
  draft: InvoiceDraft | null
  ready: boolean
  isCurrent: (draft: InvoiceDraft | null) => boolean
  onRestore: (draft: InvoiceDraft) => boolean
}) {
  const [slot, setSlot] = useState<Slot>({ kind: 'checking' })
  const current = useRef({ enabled, ready, draft, isCurrent, onRestore })
  current.current = { enabled, ready, draft, isCurrent, onRestore }
  const generation = useRef(0)
  const saving = useRef(false)
  const savedDraft = useRef<InvoiceDraft | null>(null)
  const [saveCycle, setSaveCycle] = useState(0)
  const [checkCycle, setCheckCycle] = useState(0)

  useEffect(() => {
    const operation = ++generation.current
    savedDraft.current = null
    if (!enabled || !ready) {
      setSlot({ kind: 'checking' })
      return
    }
    setSlot({ kind: 'checking' })
    void (async () => {
      try {
        const storage = consentGuardedStorage(
          window.localStorage,
          () =>
            generation.current === operation &&
            current.current.enabled &&
            current.current.ready,
        )
        const pdf = new Uint8Array(await file.arrayBuffer())
        if (generation.current !== operation) return
        const result = await readLocalDraft({ storage, enabled: true, pdf })
        if (generation.current !== operation) return
        if (result.kind === 'ok') {
          setSlot({ kind: 'pending', ...result.value })
        } else if (result.kind === 'not-found') {
          const snapshot = inspectLocalDraftSlot(storage)
          if (snapshot.kind === 'ok' && snapshot.value.data === null)
            setSlot({ kind: 'active', snapshot: snapshot.value })
          else
            setSlot({
              kind: 'blocked',
              message: 'Der lokale Speicherplatz hat sich geändert.',
            })
        } else if (result.kind === 'different-pdf') {
          setSlot({ kind: 'occupied' })
        } else {
          setSlot({
            kind: 'blocked',
            message:
              'Der lokale Entwurfsspeicher ist nicht verfügbar oder enthält ungültige Daten.',
          })
        }
      } catch {
        if (generation.current === operation)
          setSlot({
            kind: 'blocked',
            message: 'Der lokale Entwurfsspeicher ist nicht verfügbar.',
          })
      }
    })()
    return () => {
      generation.current += 1
    }
  }, [enabled, file, ready, checkCycle])

  useEffect(() => {
    if (
      !enabled ||
      !ready ||
      !draft ||
      slot.kind !== 'active' ||
      saving.current ||
      savedDraft.current === draft
    )
      return
    const operation = generation.current
    const timer = window.setTimeout(() => {
      if (!current.current.isCurrent(draft)) return
      saving.current = true
      const valid = () =>
        generation.current === operation &&
        current.current.enabled &&
        current.current.ready &&
        current.current.isCurrent(draft)
      void (async () => {
        try {
          const storage = window.localStorage
          const pdf = new Uint8Array(await file.arrayBuffer())
          if (!valid()) return
          const guardedStorage = consentGuardedStorage(storage, valid)
          const result = await saveLocalDraft({
            storage: guardedStorage,
            enabled: true,
            pdf,
            draft,
            expectedSnapshot: slot.snapshot,
          })
          if (generation.current !== operation) return
          if (result.kind === 'ok') {
            savedDraft.current = draft
            setSlot({ kind: 'active', snapshot: result.value })
          } else if (valid())
            setSlot({
              kind: 'blocked',
              message:
                'Der lokale Entwurf konnte nicht gespeichert werden oder wurde in einem anderen Tab geändert.',
            })
        } catch {
          if (valid())
            setSlot({
              kind: 'blocked',
              message: 'Der lokale Entwurf konnte nicht gespeichert werden.',
            })
        } finally {
          saving.current = false
          setSaveCycle((value) => value + 1)
        }
      })()
    }, 500)
    return () => window.clearTimeout(timer)
  }, [enabled, ready, file, draft, slot, saveCycle])

  function choose(restore: boolean) {
    if (slot.kind !== 'pending' || !enabled || !ready) return
    const snapshot = current.current.draft
    if (!current.current.isCurrent(snapshot)) return
    const latest = inspectLocalDraftSlot(
      consentGuardedStorage(window.localStorage, () => current.current.enabled),
    )
    if (
      latest.kind !== 'ok' ||
      latest.value.data !== slot.snapshot.data ||
      latest.value.revision !== slot.snapshot.revision
    ) {
      setSlot({
        kind: 'blocked',
        message:
          'Der lokale Entwurf hat sich geändert. Bitte die PDF erneut öffnen.',
      })
      return
    }
    if (restore && !current.current.onRestore(clearExportReviews(slot.draft))) {
      setSlot({
        kind: 'blocked',
        message: 'Der Entwurf passt nicht zur aktuellen PDF-Auswertung.',
      })
      return
    }
    setSlot({ kind: 'active', snapshot: slot.snapshot })
  }

  if (!enabled || !ready || slot.kind === 'checking' || slot.kind === 'active')
    return null
  if (slot.kind === 'occupied')
    return (
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm text-stone-700">
        <p role="status">
          Ihre aktuelle Bearbeitung wird nicht lokal gespeichert, da ein Entwurf
          für eine andere PDF den Speicherplatz belegt. Verwalten Sie den alten
          Entwurf in den Einstellungen.
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={() => setCheckCycle((value) => value + 1)}
        >
          Erneut prüfen
        </Button>
      </div>
    )
  if (slot.kind === 'blocked')
    return (
      <p role="status" className="mb-2 text-sm text-stone-700">
        {slot.message}
      </p>
    )
  return (
    <div
      className="mb-2 flex flex-wrap items-center gap-2 text-sm"
      role="region"
      aria-label="Lokalen Entwurf wiederherstellen"
    >
      <span>
        Ein lokaler Entwurf für diese PDF wurde gefunden. Wiederherstellen
        ersetzt die aktuelle Bearbeitung; andernfalls wird der gespeicherte
        Entwurf überschrieben.
      </span>
      <Button type="button" variant="outline" onClick={() => choose(true)}>
        Wiederherstellen
      </Button>
      <Button type="button" variant="outline" onClick={() => choose(false)}>
        Aktuelle Bearbeitung behalten
      </Button>
      <span>
        Zahlbetrag und gegebenenfalls 0 % müssen erneut bestätigt werden.
      </span>
    </div>
  )
}
