import { useState } from 'react'
import { editDraftField } from '@app/invoice-core'
import { RecipientLegacyControls } from './recipient-legacy-controls'
import type { DraftParty, InvoiceDraft } from '@app/invoice-core'
import type { LegacyRecipients } from '@/lib/use-recipient-directory'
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
  busy: boolean
  legacy: LegacyRecipients
  legacyChanged: boolean
  legacyAvailable: boolean
  onAdd: (recipient: Recipient) => Promise<boolean>
  onDelete: (recipient: Recipient) => Promise<boolean>
  onImportLegacy: (ids: Array<string>, revision: number) => Promise<boolean>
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
  const [pendingDelete, setPendingDelete] = useState<Recipient | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const selected = directory.recipients.find(
    (recipient) => recipient.id === selectedId,
  )
  const values = normalizeRecipient(valuesFromBuyer(draft.buyer))
  const comparisons = directory.detectedBuyer
    ? compareRecipients(directory.detectedBuyer, directory.recipients)
    : []

  const apply = () => {
    if (!selected || !directory.detectedBuyer) return
    applyUpdate((current) => {
      const next = structuredClone(current)
      const identityChanged = recipientKeys.some(
        (key) => (current.buyer[key].value ?? '') !== selected[key],
      )
      for (const key of recipientKeys) {
        const field = next.buyer[key]
        const detected = directory.detectedBuyer?.[key]
        const unresolvedSource =
          detected?.status === 'missing' && detected.source
        const currentUnresolved =
          field.status === 'missing' &&
          Boolean(field.source || field.alternatives?.length)
        const latestEvidence =
          detected &&
          (detected.status === 'extracted' ||
            detected.status === 'uncertain') &&
          detected.value !== undefined
            ? {
                value: detected.value,
                ...(detected.source ? { source: detected.source } : {}),
              }
            : undefined
        const evidence =
          latestEvidence ??
          field.competingEvidence ??
          field.pdfEvidence ??
          (field.extractedValue !== undefined
            ? {
                value: field.extractedValue,
                ...(field.source ? { source: field.source } : {}),
              }
            : (field.status === 'extracted' || field.status === 'uncertain') &&
                field.value !== undefined
              ? {
                  value: field.value,
                  ...(field.source ? { source: field.source } : {}),
                }
              : undefined)
        const newEvidence = Boolean(
          field.competingEvidence &&
          latestEvidence &&
          JSON.stringify(latestEvidence) !==
            JSON.stringify(field.competingEvidence),
        )
        if (
          field.value === selected[key] &&
          (!evidence || evidence.value === selected[key]) &&
          !newEvidence &&
          !detected?.alternatives?.length &&
          !unresolvedSource &&
          !currentUnresolved
        )
          continue
        const edited = editDraftField(field, selected[key])
        if (currentUnresolved) edited.reviewRequired = true
        if (
          field.competingEvidence &&
          latestEvidence &&
          newEvidence &&
          !(field.competingEvidenceHistory ?? []).some(
            (item) =>
              JSON.stringify(item) === JSON.stringify(field.competingEvidence),
          )
        ) {
          edited.competingEvidenceHistory = [
            ...(field.competingEvidenceHistory ?? []),
            field.competingEvidence,
          ]
        }
        if (evidence && (evidence.value !== selected[key] || newEvidence)) {
          edited.competingEvidence = evidence
        }
        if (
          (field.status === 'user-confirmed' ||
            field.status === 'user-edited') &&
          field.value !== selected[key]
        ) {
          edited.reviewRequired = true
        }
        if (latestEvidence?.value === selected[key]) {
          edited.reviewRequired = true
        }
        if (unresolvedSource) {
          edited.reviewRequired = true
          if (!edited.source) edited.source = unresolvedSource
          else if (
            JSON.stringify(edited.source) !== JSON.stringify(unresolvedSource)
          ) {
            edited.alternatives = [
              ...(edited.alternatives ?? []),
              { value: unresolvedSource.sourceText, source: unresolvedSource },
            ]
          }
        }
        // A missing value can still carry ambiguous PDF alternatives.
        if (detected?.alternatives?.length) {
          edited.reviewRequired = true
          edited.alternatives = [
            ...(edited.alternatives ?? []),
            ...detected.alternatives.filter(
              (candidate) =>
                !(edited.alternatives ?? []).some(
                  (existing) =>
                    JSON.stringify(existing) === JSON.stringify(candidate),
                ),
            ),
          ]
        }
        next.buyer[key] = edited
      }
      if (identityChanged && next.buyer.vatId?.value) {
        next.buyer.vatId = {
          ...next.buyer.vatId,
          status: 'user-edited',
          reviewRequired: true,
        }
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
        disabled={directory.busy}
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
          disabled={!selected || directory.busy || !directory.detectedBuyer}
          onClick={apply}
        >
          Auswahl übernehmen
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!selected || directory.busy}
          onClick={() => {
            if (!selected) return
            setPendingDelete({ ...selected })
            setConfirming('delete')
          }}
        >
          Auswahl löschen
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={directory.busy}
          onClick={save}
        >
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
            disabled={directory.busy}
            onClick={() => {
              void (async () => {
                if (
                  directory.recipients.some((recipient) =>
                    sameRecipient(recipient, pendingValues),
                  )
                ) {
                  setMessage('Dieser Empfänger ist bereits gespeichert.')
                  setConfirming(null)
                  return
                }
                const added = await directory.onAdd({
                  id: crypto.randomUUID(),
                  ...pendingValues,
                })
                setConfirming(null)
                setMessage(
                  added
                    ? 'Empfänger zum Verzeichnis hinzugefügt.'
                    : 'Dieser Empfänger ist bereits gespeichert.',
                )
              })()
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
      {confirming === 'delete' && pendingDelete && (
        <div>
          <p>
            Gespeicherten Empfänger {description(pendingDelete)} löschen? Die
            offene Rechnung bleibt unverändert.
          </p>
          <Button
            type="button"
            size="sm"
            disabled={directory.busy}
            onClick={() => {
              void (async () => {
                const removed = await directory.onDelete(pendingDelete)
                if (!removed) {
                  setConfirming(null)
                  setMessage(
                    'Das Verzeichnis wurde geändert. Bitte den Empfänger erneut auswählen.',
                  )
                  return
                }
                setSelectedId('')
                setConfirming(null)
                setMessage('Empfänger aus dem Verzeichnis entfernt.')
              })()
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
      <RecipientLegacyControls
        key={directory.legacy.revision}
        legacy={directory.legacy}
        changed={directory.legacyChanged}
        available={directory.legacyAvailable}
        onImport={directory.onImportLegacy}
      />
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
            Kein gespeicherter Empfänger mit erkanntem Namen oder zwei
            übereinstimmenden Adressfeldern.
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
        Das Verzeichnis liegt unverschlüsselt in der IndexedDB des Browser- bzw.
        Desktop-Profils und ist für Personen mit Zugriff auf dasselbe Profil
        sowie für Code derselben Website lesbar. Keine Synchronisierung;
        privates Surfen oder Löschen der Browserdaten kann es entfernen.
        Einträge können hier gelöscht werden. Beim Export werden übernommene
        Rechnungsdaten zusammen mit der PDF verarbeitet: im Browser durch den
        konfigurierten Dienst, der extern sein kann, in der Desktop-App lokal.
        Andere Fenster aktualisieren sich nach Änderungen oder beim erneuten
        Aktivieren.
      </p>
    </div>
  )
}
