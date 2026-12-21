import { useState } from 'react'
import { Plus, Settings2, Trash2 } from 'lucide-react'
import type { ExtractionSettings } from '@/lib/extraction-settings'
import type { SellerProfile } from '@app/invoice-core'
import {
  normalizeSellerProfile,
  validateInvoiceNumberPatterns,
  validateSellerProfile,
} from '@/lib/extraction-settings'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

type SettingsDialogProps = {
  settings: ExtractionSettings
  onSave: (settings: ExtractionSettings) => void
}

export function SettingsDialog({ settings, onSave }: SettingsDialogProps) {
  const [open, setOpen] = useState(false)
  const [patterns, setPatterns] = useState(settings.invoiceNumberPatterns)
  const [profile, setProfile] = useState<SellerProfile>(
    settings.sellerProfile ?? {},
  )
  const errors = validateInvoiceNumberPatterns(patterns)
  const profileErrors = validateSellerProfile(profile)
  const canSave =
    errors.every((error) => error === null) &&
    Object.keys(profileErrors).length === 0

  function save() {
    if (!canSave) return
    onSave({
      invoiceNumberPatterns: patterns
        .map((pattern) => pattern.trim())
        .filter(Boolean),
      sellerProfile: normalizeSellerProfile(profile),
    })
    setOpen(false)
  }

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      setPatterns(settings.invoiceNumberPatterns)
      setProfile(settings.sellerProfile ?? {})
    }
    setOpen(nextOpen)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button
          id="settings-open"
          name="settings-open"
          type="button"
          variant="ghost"
          aria-label="Einstellungen öffnen"
        >
          <Settings2 aria-hidden="true" />
          Einstellungen
        </Button>
      </DialogTrigger>
      <DialogContent
        aria-describedby="settings-description"
        className="max-h-[90dvh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>Einstellungen</DialogTitle>
          <DialogDescription id="settings-description">
            Zusätzliche Regex-Muster für Rechnungsnummern. Der erste
            Regex-Treffer wird als Rechnungsnummer übernommen. Bei einer
            Erfassungsgruppe wird die erste Gruppe verwendet, sonst der gesamte
            Treffer.
          </DialogDescription>
        </DialogHeader>

        <section aria-labelledby="invoice-number-patterns-heading">
          <h3
            id="invoice-number-patterns-heading"
            className="mb-2 text-sm font-medium"
          >
            Rechnungsnummern-Muster
          </h3>
          <div className="grid gap-3">
            {patterns.map((pattern, index) => (
              <div className="grid gap-1" key={index}>
                <div className="flex items-start gap-2">
                  <label
                    className="sr-only"
                    htmlFor={`invoice-pattern-${index}`}
                  >
                    Regex-Muster {index + 1}
                  </label>
                  <Input
                    id={`invoice-pattern-${index}`}
                    name={`invoice-pattern-${index}`}
                    value={pattern}
                    aria-invalid={Boolean(errors[index])}
                    aria-describedby={
                      errors[index]
                        ? `invoice-pattern-error-${index}`
                        : undefined
                    }
                    placeholder="z. B. \bEW-\d{4}-\d+\b"
                    onChange={(event) =>
                      setPatterns((current) =>
                        current.map((value, valueIndex) =>
                          valueIndex === index ? event.target.value : value,
                        ),
                      )
                    }
                  />
                  <Button
                    id={`invoice-pattern-remove-${index}`}
                    name={`invoice-pattern-remove-${index}`}
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Muster ${index + 1} entfernen`}
                    onClick={() =>
                      setPatterns((current) =>
                        current.filter((_, valueIndex) => valueIndex !== index),
                      )
                    }
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
                {errors[index] && (
                  <p
                    id={`invoice-pattern-error-${index}`}
                    className="text-sm text-red-700"
                    role="alert"
                  >
                    {errors[index]}
                  </p>
                )}
              </div>
            ))}
            <Button
              id="invoice-pattern-add"
              name="invoice-pattern-add"
              type="button"
              variant="outline"
              className="w-fit"
              onClick={() => setPatterns((current) => [...current, ''])}
            >
              <Plus aria-hidden="true" />
              Muster hinzufügen
            </Button>
          </div>
        </section>

        <section aria-labelledby="seller-profile-heading">
          <h3 id="seller-profile-heading" className="mb-2 text-sm font-medium">
            Rechnungssteller und Zahlungskonto
          </h3>
          <p className="mb-3 text-sm text-stone-700">
            Optional. Die Angaben werden unverschlüsselt in diesem Browser bzw.
            Desktop-Webview gespeichert und sind für andere Nutzer dieses
            Browserprofils zugänglich. Sie werden nicht synchronisiert und
            können entfernt werden; Browserdaten löschen oder privates Surfen
            kann sie entfernen. Beim Erstellen werden die geprüfte Rechnung und
            PDF an den konfigurierten, möglicherweise entfernten Dienst
            gesendet; das Profil wird nicht separat übertragen. Formatprüfung
            bestätigt kein Kontoeigentum.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ['name', 'Name'],
                ['street', 'Straße'],
                ['postalCode', 'PLZ'],
                ['city', 'Ort'],
                ['countryCode', 'Land (Ländercode)'],
                ['vatId', 'USt-IdNr.'],
                ['iban', 'IBAN'],
                ['bic', 'BIC'],
              ] satisfies Array<[keyof SellerProfile, string]>
            ).map(([key, label]) => (
              <div className="grid gap-1" key={key}>
                <label htmlFor={`settings-profile-${key}`} className="text-sm">
                  {label}
                </label>
                <Input
                  id={`settings-profile-${key}`}
                  name={`settings-profile-${key}`}
                  value={profile[key] ?? ''}
                  aria-invalid={Boolean(profileErrors[key])}
                  aria-describedby={
                    profileErrors[key]
                      ? `settings-profile-${key}-error`
                      : undefined
                  }
                  onChange={(event) =>
                    setProfile((current) => ({
                      ...current,
                      [key]: event.target.value,
                    }))
                  }
                />
                {profileErrors[key] && (
                  <p
                    id={`settings-profile-${key}-error`}
                    className="text-sm text-red-700"
                    role="alert"
                  >
                    {profileErrors[key]}
                  </p>
                )}
              </div>
            ))}
          </div>
          <Button
            id="settings-profile-clear"
            name="settings-profile-clear"
            type="button"
            variant="outline"
            className="mt-3"
            onClick={() => setProfile({})}
          >
            Profil leeren
          </Button>
          <p className="mt-1 text-xs text-stone-600">
            Zum Entfernen der gespeicherten Angaben anschließend speichern.
          </p>
        </section>

        <DialogFooter>
          <Button
            id="settings-cancel"
            name="settings-cancel"
            type="button"
            variant="outline"
            onClick={() => setOpen(false)}
          >
            Abbrechen
          </Button>
          <Button
            id="settings-save"
            name="settings-save"
            type="button"
            onClick={save}
            disabled={!canSave}
          >
            Speichern
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
