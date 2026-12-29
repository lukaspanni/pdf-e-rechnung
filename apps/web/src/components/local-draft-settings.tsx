import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { discardLocalDraft, inspectLocalDraftSlot } from '@/lib/local-draft'

export function LocalDraftSettings({
  enabled,
  onChange,
}: {
  enabled: boolean
  onChange: (enabled: boolean) => void
}) {
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  async function discard() {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setMessage(null)
    try {
      const storage = window.localStorage
      const snapshot = inspectLocalDraftSlot(storage)
      if (snapshot.kind !== 'ok') {
        setMessage('Der lokale Speicher ist nicht verfügbar.')
        return
      }
      if (snapshot.value.data === null) {
        setMessage('Kein lokaler Entwurf vorhanden.')
        return
      }
      if (!window.confirm('Den lokal gespeicherten Entwurf endgültig löschen?'))
        return
      const result = await discardLocalDraft(storage, snapshot.value)
      setMessage(
        result.kind === 'ok'
          ? 'Lokaler Entwurf gelöscht.'
          : result.kind === 'superseded'
            ? 'Der lokale Entwurf hat sich geändert und wurde nicht gelöscht. Bitte erneut versuchen.'
            : 'Der lokale Entwurf konnte nicht gelöscht werden. Der Speicher oder die tabübergreifende Sperre ist nicht verfügbar.',
      )
    } catch {
      setMessage('Der lokale Speicher ist nicht verfügbar.')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="local-draft-settings-heading">
      <h3
        id="local-draft-settings-heading"
        className="mb-2 text-sm font-medium"
      >
        Lokale Entwürfe
      </h3>
      <div className="flex items-start gap-2">
        <input
          id="settings-local-draft-enabled"
          name="settings-local-draft-enabled"
          type="checkbox"
          className="mt-1 size-4 accent-stone-800"
          checked={enabled}
          aria-describedby="settings-local-draft-description"
          onChange={(event) => onChange(event.currentTarget.checked)}
        />
        <div className="grid gap-1">
          <label
            htmlFor="settings-local-draft-enabled"
            className="text-sm font-medium"
          >
            Lokale Entwürfe verwenden
          </label>
          <p
            id="settings-local-draft-description"
            className="text-sm text-stone-700"
          >
            Nur nach Ihrer Zustimmung: Rechnungsdaten und aus der PDF gelesener
            Text werden automatisch und unverschlüsselt in diesem Browser
            gespeichert, nicht die PDF selbst. Andere Nutzer dieses
            Browserprofils können sie lesen. Es gibt einen Speicherplatz.
            Entwürfe älter als 30 Tage werden beim
            Wiederherstellen verworfen. Browserdaten löschen oder privates
            Surfen kann sie entfernen. Deaktivieren löscht vorhandene Entwürfe
            nicht.
          </p>
        </div>
      </div>
      <Button
        type="button"
        variant="outline"
        className="mt-2"
        disabled={busy}
        onClick={() => void discard()}
      >
        Lokalen Entwurf löschen
      </Button>
      {message && (
        <p role="status" className="mt-2 text-sm">
          {message}
        </p>
      )}
    </section>
  )
}
