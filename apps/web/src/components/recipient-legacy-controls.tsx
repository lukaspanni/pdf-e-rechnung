import { useState } from 'react'
import type { LegacyRecipients } from '@/lib/use-recipient-directory'
import { Button } from '@/components/ui/button'

export function RecipientLegacyControls({
  legacy,
  changed,
  available,
  onImport,
}: {
  legacy: LegacyRecipients
  changed: boolean
  available: boolean
  onImport: (ids: Array<string>, revision: number) => Promise<boolean>
}) {
  const [selected, setSelected] = useState<Array<string>>([])
  const [message, setMessage] = useState<string | null>(null)
  const deletionNotice = (
    <p>
      Diese App löscht die alte Kopie nicht. Zum Entfernen alle alten
      App-Fenster schließen und in den Browser-Entwicklertools ausschließlich
      den localStorage-Schlüssel pdf-e-rechnung.recipient-companies.v1 löschen.
      Das Löschen aller Browserdaten entfernt auch die Datenbank.
    </p>
  )
  if (legacy.kind === 'none') return null
  if (legacy.kind === 'invalid')
    return (
      <>
        <p role="alert">
          Die alte Browser-Kopie ist beschädigt oder hat eine unbekannte
          Version. Sie bleibt unverändert und kann nicht importiert werden.
        </p>
        {deletionNotice}
      </>
    )
  return (
    <div className="grid gap-2">
      <p>
        Eine alte localStorage-Kopie ist vorhanden. Es wird nichts automatisch
        importiert. Ausgewählte Einträge können auch früher gelöschte Empfänger
        wiederherstellen. Die Kopie bleibt beim Löschen einzelner Empfänger
        erhalten.
      </p>
      <p>
        Der Import übernimmt die hier angezeigten Werte. Ältere App-Fenster
        vorher schließen; während des Imports geänderte Kopien können nicht
        atomar mit der Datenbank abgeglichen werden.
      </p>
      {changed && (
        <p role="status">
          Die alte Browser-Kopie wurde geändert. Bitte die Auswahl erneut
          prüfen.
        </p>
      )}
      {legacy.recipients.map((recipient) => (
        <label key={recipient.id} className="flex items-start gap-2">
          <input
            type="checkbox"
            checked={selected.includes(recipient.id)}
            disabled={!available}
            onChange={(event) => {
              const checked = event.currentTarget.checked
              setSelected((current) =>
                checked
                  ? [...current, recipient.id]
                  : current.filter((id) => id !== recipient.id),
              )
            }}
          />
          <span>
            {[
              recipient.name,
              recipient.street,
              `${recipient.postalCode} ${recipient.city}`,
              recipient.countryCode,
            ]
              .filter(Boolean)
              .join(', ')}
          </span>
        </label>
      ))}
      <div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!available || selected.length === 0}
          onClick={() => {
            void (async () => {
              if (await onImport(selected, legacy.revision)) {
                setSelected([])
                setMessage(
                  'Ausgewählte Einträge importiert oder bereits vorhanden.',
                )
              }
            })()
          }}
        >
          Ausgewählte alte Einträge importieren
        </Button>
      </div>
      {deletionNotice}
      {message && <p role="status">{message}</p>}
    </div>
  )
}
