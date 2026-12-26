import { useState } from 'react'
import { editDraftField } from '@app/invoice-core'
import type { DraftParty, InvoiceDraft } from '@app/invoice-core'
import type {
  Recipient,
  RecipientKey,
  RecipientValues,
} from '@/lib/recipient-companies'
import {
  compareRecipients,
  normalizeRecipient,
  recipientKeys,
  sameRecipient,
  validRecipient,
  valuesFromBuyer,
} from '@/lib/recipient-companies'
import { Button } from '@/components/ui/button'

const labels: Record<RecipientKey, string> = {
  name: 'Name',
  street: 'Straße',
  postalCode: 'PLZ',
  city: 'Ort',
  countryCode: 'Land',
}
const description = (recipient: Recipient) =>
  [
    recipient.name,
    recipient.street,
    `${recipient.postalCode} ${recipient.city}`,
    recipient.countryCode,
  ]
    .filter(Boolean)
    .join(', ')

export type RecipientDirectoryProps = {
  recipients: Array<Recipient>
  problem: string | null
  detectedBuyer: DraftParty | null
  onChange: (recipients: Array<Recipient>) => void
}

export function RecipientDirectory({
  draft,
  applyUpdate,
  directory,
}: {
  draft: InvoiceDraft
  applyUpdate: (change: (current: InvoiceDraft) => InvoiceDraft) => void
  directory: RecipientDirectoryProps
}) {
  const [selectedId, setSelectedId] = useState('')
  const [confirming, setConfirming] = useState<'save' | 'delete' | null>(null)
  const [pendingValues, setPendingValues] = useState<RecipientValues | null>(
    null,
  )
  const [message, setMessage] = useState<string | null>(null)
  const selected = directory.recipients.find(
    (recipient) => recipient.id === selectedId,
  )
  const values = normalizeRecipient(valuesFromBuyer(draft.buyer))
  const comparisons = directory.detectedBuyer
    ? compareRecipients(directory.detectedBuyer, directory.recipients)
    : []

  const apply = () => {
    if (!selected) return
    applyUpdate((current) => {
      const next = structuredClone(current)
      for (const key of recipientKeys) {
        const field = next.buyer[key]
        if (field.value === selected[key]) continue
        const edited = editDraftField(field, selected[key])
        if (
          (field.status === 'extracted' || field.status === 'uncertain') &&
          field.value !== undefined &&
          !field.competingEvidence
        ) {
          edited.competingEvidence = {
            value: field.value,
            ...(field.source ? { source: field.source } : {}),
          }
        }
        next.buyer[key] = edited
      }
      return next
    })
    setMessage(
      'Empfänger übernommen. Erkannte Felder weiterhin einzeln prüfen.',
    )
  }

  const save = () => {
    if (!validRecipient(values)) {
      setMessage(
        'Name, Straße, PLZ und Ort sind erforderlich; Land muss ein zweistelliger Ländercode sein.',
      )
      return
    }
    if (
      directory.recipients.some((recipient) => sameRecipient(recipient, values))
    ) {
      setMessage('Dieser Empfänger ist bereits gespeichert.')
      return
    }
    setPendingValues(values)
    setConfirming('save')
    setMessage(null)
  }

  return (
    <div className="grid gap-2 text-xs font-normal text-stone-700">
      <label htmlFor="recipient-directory">Gespeicherter Empfänger</label>
      <select
        id="recipient-directory"
        name="recipient-directory"
        className="h-8 w-full rounded-md border border-stone-300 bg-white px-2"
        value={selected ? selectedId : ''}
        onChange={(event) => {
          setSelectedId(event.currentTarget.value)
          setConfirming(null)
          setMessage(null)
        }}
      >
        <option value="">Bitte auswählen …</option>
        {directory.recipients.map((recipient) => (
          <option key={recipient.id} value={recipient.id}>
            {description(recipient)}
          </option>
        ))}
      </select>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!selected}
          onClick={apply}
        >
          Auswahl übernehmen
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!selected}
          onClick={() => setConfirming('delete')}
        >
          Auswahl löschen
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={save}>
          Empfänger speichern
        </Button>
      </div>
      {selected && (
        <p>
          Übernehmen ersetzt vorhandene Empfängerdaten; ein nicht gespeichertes
          Land wird geleert.
        </p>
      )}
      {confirming === 'save' && pendingValues && (
        <div>
          <p>
            Diese Angaben als geprüften Empfänger lokal speichern:{' '}
            {[
              pendingValues.name,
              pendingValues.street,
              `${pendingValues.postalCode} ${pendingValues.city}`,
              pendingValues.countryCode,
            ]
              .filter(Boolean)
              .join(', ')}
            ?
          </p>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              if (
                directory.recipients.some((recipient) =>
                  sameRecipient(recipient, pendingValues),
                )
              ) {
                setMessage('Dieser Empfänger ist bereits gespeichert.')
                setConfirming(null)
                return
              }
              directory.onChange([
                ...directory.recipients,
                { id: crypto.randomUUID(), ...pendingValues },
              ])
              setConfirming(null)
              setMessage('Empfänger zum Verzeichnis hinzugefügt.')
            }}
          >
            Speichern bestätigen
          </Button>{' '}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setConfirming(null)}
          >
            Abbrechen
          </Button>
        </div>
      )}
      {confirming === 'delete' && selected && (
        <div>
          <p>
            Gespeicherten Empfänger löschen? Die offene Rechnung bleibt
            unverändert.
          </p>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              directory.onChange(
                directory.recipients.filter(
                  (recipient) => recipient.id !== selected.id,
                ),
              )
              setSelectedId('')
              setConfirming(null)
              setMessage('Empfänger aus dem Verzeichnis entfernt.')
            }}
          >
            Löschen bestätigen
          </Button>{' '}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setConfirming(null)}
          >
            Abbrechen
          </Button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {directory.problem && (
        <p role="alert" className="text-red-700">
          {directory.problem}
        </p>
      )}
      <div aria-live="polite">
        {!directory.detectedBuyer ? (
          <p>PDF-Vergleich derzeit nicht verfügbar.</p>
        ) : !directory.detectedBuyer.name.value?.trim() &&
          comparisons.length === 0 ? (
          <p>PDF-Vergleich unvollständig: Name nicht erkannt.</p>
        ) : comparisons.length === 0 ? (
          <p>
            Kein gespeicherter Empfänger mit erkanntem Namen oder gleicher
            Adresse.
          </p>
        ) : (
          comparisons.map(({ recipient, differing, missing, uncertain }) => (
            <p key={recipient.id}>
              {description(recipient)}:{' '}
              {!differing.length && !missing.length
                ? 'Text stimmt überein.'
                : ''}
              {differing.length
                ? ` Abweichend: ${differing.map((key) => labels[key]).join(', ')}.`
                : ''}
              {missing.length
                ? ` Vergleich unvollständig: ${missing.map((key) => labels[key]).join(', ')}.`
                : ''}
              {uncertain ? ' Erkennung teilweise unsicher.' : ''}
            </p>
          ))
        )}
        <p>
          Nur Textvergleich, kein Identitätsnachweis und keine Bestätigung der
          Rechnungsfelder.
        </p>
      </div>
      <p>
        Das Verzeichnis liegt unverschlüsselt im Browser bzw. Desktop-Profil und
        ist für Personen mit Zugriff auf dasselbe Profil sowie für Code
        derselben Website lesbar. Keine Synchronisierung; privates Surfen oder
        Löschen der Browserdaten kann es entfernen. Einträge können hier
        gelöscht werden. Beim Export werden übernommene Rechnungsdaten zusammen
        mit der PDF verarbeitet: im Browser durch den konfigurierten Dienst, der
        extern sein kann, in der Desktop-App lokal. In mehreren Fenstern gilt
        die letzte Speicherung.
      </p>
    </div>
  )
}
