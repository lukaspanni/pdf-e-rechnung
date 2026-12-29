import { useState } from 'react'
import { Plus, Settings2, Trash2 } from 'lucide-react'
import { UnitCodeControl } from './unit-code-control'
import type { ExtractionSettings } from '@/lib/extraction-settings'
import type { SellerProfile } from '@app/invoice-core'
import {
  defaultLineDefaults,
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
  showPdfaValidationSetting?: boolean
  onRestartOnboarding?: () => void
}

type Category = 'export' | 'patterns' | 'defaults' | 'profile' | 'help'

const formatVatInput = (basisPoints: number) =>
  new Intl.NumberFormat('de-DE', {
    maximumFractionDigits: 2,
    useGrouping: false,
  }).format(basisPoints / 100)

export function SettingsDialog({
  settings,
  onSave,
  showPdfaValidationSetting = true,
  onRestartOnboarding,
}: SettingsDialogProps) {
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState<Category>('export')
  const [patterns, setPatterns] = useState(settings.invoiceNumberPatterns)
  const [profile, setProfile] = useState<SellerProfile>(
    settings.sellerProfile ?? {},
  )
  const [skipPdfaValidation, setSkipPdfaValidation] = useState(
    settings.skipPdfaValidation ?? true,
  )
  const [unit, setUnit] = useState(
    settings.lineDefaults?.unitCode ??
      (settings.lineDefaults ? '' : (defaultLineDefaults.unitCode ?? '')),
  )
  const [vat, setVat] = useState(
    settings.lineDefaults?.vatRateBasisPoints === null
      ? ''
      : formatVatInput(
          settings.lineDefaults?.vatRateBasisPoints ??
            defaultLineDefaults.vatRateBasisPoints ??
            0,
        ),
  )
  const normalizedUnit = unit.trim().toUpperCase()
  const vatText = vat.trim().replace(',', '.')
  const validUnit = !normalizedUnit || /^[A-Z0-9]{1,3}$/.test(normalizedUnit)
  const validVat =
    !vatText ||
    (/^\d{1,3}(?:\.\d{1,2})?$/.test(vatText) && Number(vatText) <= 100)
  const errors = validateInvoiceNumberPatterns(patterns)
  const profileErrors = validateSellerProfile(profile)
  const canSave =
    errors.every((error) => error === null) &&
    Object.keys(profileErrors).length === 0 &&
    validUnit &&
    validVat

  function save() {
    if (!canSave) return
    const lineDefaults = {
      unitCode: normalizedUnit || null,
      vatRateBasisPoints: vatText ? Math.round(Number(vatText) * 100) : null,
    }
    onSave({
      ...settings,
      invoiceNumberPatterns: patterns
        .map((pattern) => pattern.trim())
        .filter(Boolean),
      sellerProfile: normalizeSellerProfile(profile),
      skipPdfaValidation,
      ...(settings.lineDefaults ||
      lineDefaults.unitCode !== defaultLineDefaults.unitCode ||
      lineDefaults.vatRateBasisPoints !== defaultLineDefaults.vatRateBasisPoints
        ? { lineDefaults }
        : {}),
    })
    setOpen(false)
  }

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      setCategory(showPdfaValidationSetting ? 'export' : 'patterns')
      setPatterns(settings.invoiceNumberPatterns)
      setProfile(settings.sellerProfile ?? {})
      setSkipPdfaValidation(settings.skipPdfaValidation ?? true)
      const defaults = settings.lineDefaults ?? defaultLineDefaults
      setUnit(defaults.unitCode ?? '')
      setVat(
        defaults.vatRateBasisPoints === null
          ? ''
          : formatVatInput(defaults.vatRateBasisPoints),
      )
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
        className="max-h-[90dvh] w-[min(52rem,calc(100%-2rem))] gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="border-b border-stone-200 px-5 py-4">
          <DialogTitle>Einstellungen</DialogTitle>
          <DialogDescription id="settings-description">
            Einstellungen für Erkennung, Rechnung und Export.
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-col sm:flex-row">
          <nav
            aria-label="Einstellungskategorien"
            className="flex gap-1 overflow-x-auto border-b border-stone-200 bg-stone-100 p-3 sm:w-52 sm:shrink-0 sm:flex-col sm:border-r sm:border-b-0"
          >
            {(
              [
                ...(showPdfaValidationSetting
                  ? [['export', 'Export'] as const]
                  : []),
                ['patterns', 'Rechnungsnummern'],
                ['defaults', 'Positionsvorschläge'],
                ['profile', 'Rechnungssteller'],
                ['help', 'Hilfe'],
              ] satisfies Array<readonly [Category, string]>
            ).map(([id, label]) => (
              <Button
                key={id}
                type="button"
                variant={category === id ? 'secondary' : 'ghost'}
                aria-current={category === id ? 'page' : undefined}
                className="justify-start whitespace-nowrap"
                onClick={() => setCategory(id)}
              >
                {label}
                {((id === 'patterns' && errors.some(Boolean)) ||
                  (id === 'defaults' && (!validUnit || !validVat)) ||
                  (id === 'profile' &&
                    Object.keys(profileErrors).length > 0)) && (
                  <span className="text-red-700"> (Fehler)</span>
                )}
              </Button>
            ))}
          </nav>
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            <div hidden={category !== 'export'}>
              {showPdfaValidationSetting && (
                <section
                  aria-labelledby="pdfa-validation-heading"
                  className="border-b border-stone-200 pb-4"
                >
                  <h3
                    id="pdfa-validation-heading"
                    className="mb-2 text-sm font-medium"
                  >
                    PDF/A-Prüfung
                  </h3>
                  <div className="flex items-start gap-2">
                    <input
                      id="settings-skip-pdfa-validation"
                      name="settings-skip-pdfa-validation"
                      type="checkbox"
                      className="mt-1 size-4 accent-stone-800"
                      checked={skipPdfaValidation}
                      aria-describedby="settings-pdfa-validation-description"
                      onChange={(event) =>
                        setSkipPdfaValidation(event.currentTarget.checked)
                      }
                    />
                    <div className="grid gap-1">
                      <label
                        htmlFor="settings-skip-pdfa-validation"
                        className="text-sm font-medium"
                      >
                        PDF/A-3b-Prüfung beim Export überspringen
                      </label>
                      <p
                        id="settings-pdfa-validation-description"
                        className="text-sm text-stone-700"
                      >
                        Aktiviert (Standard): Die PDF/A-3b-Prüfung läuft nicht.
                        PDF/A- und ZUGFeRD-Konformität sind damit nicht
                        nachgewiesen; die Rechnungsdaten- und XML-Prüfungen
                        bleiben aktiv. Deaktiviert: Die PDF/A-Prüfung wird
                        angefordert. Ist sie nicht verfügbar oder nicht
                        bestanden, wird kein PDF heruntergeladen.
                      </p>
                    </div>
                  </div>
                </section>
              )}
            </div>

            <div hidden={category !== 'patterns'}>
              <section aria-labelledby="invoice-number-patterns-heading">
                <h3
                  id="invoice-number-patterns-heading"
                  className="mb-2 text-sm font-medium"
                >
                  Rechnungsnummern-Muster
                </h3>
                <p className="mb-3 text-sm text-stone-700">
                  Zusätzliche Regex-Muster für Rechnungsnummern. Der erste
                  Regex-Treffer wird übernommen. Bei einer Erfassungsgruppe wird
                  die erste Gruppe verwendet, sonst der gesamte Treffer.
                </p>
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
                                valueIndex === index
                                  ? event.target.value
                                  : value,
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
                              current.filter(
                                (_, valueIndex) => valueIndex !== index,
                              ),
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
            </div>

            <div hidden={category !== 'defaults'}>
              <section aria-labelledby="line-defaults-heading">
                <h3
                  id="line-defaults-heading"
                  className="mb-2 text-sm font-medium"
                >
                  Vorschläge für fehlende Positionsangaben
                </h3>
                <p className="mb-3 text-sm text-stone-700">
                  Diese Werte stehen nicht im PDF und müssen für jede Position
                  geprüft werden. Feld leer lassen, um den jeweiligen Vorschlag
                  auszuschalten.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1">
                    <label htmlFor="settings-default-unit" className="text-sm">
                      Einheit (Code)
                    </label>
                    <UnitCodeControl
                      id="settings-default-unit"
                      name="settings-default-unit"
                      label="Einheit (Code)"
                      value={unit}
                      invalid={!validUnit}
                      allowNone
                      describedBy={
                        validUnit ? undefined : 'settings-default-unit-error'
                      }
                      onChange={setUnit}
                    />
                    {!validUnit && (
                      <p
                        id="settings-default-unit-error"
                        className="text-sm text-red-700"
                        role="alert"
                      >
                        Bitte einen Code mit bis zu drei Buchstaben oder Ziffern
                        eingeben.
                      </p>
                    )}
                  </div>
                  <div className="grid gap-1">
                    <label htmlFor="settings-default-vat" className="text-sm">
                      Umsatzsteuersatz (%)
                    </label>
                    <Input
                      id="settings-default-vat"
                      name="settings-default-vat"
                      inputMode="decimal"
                      value={vat}
                      aria-invalid={!validVat}
                      onChange={(event) => setVat(event.target.value)}
                    />
                    {!validVat && (
                      <p className="text-sm text-red-700" role="alert">
                        Bitte einen Satz von 0 bis 100 mit höchstens zwei
                        Nachkommastellen eingeben.
                      </p>
                    )}
                  </div>
                </div>
              </section>
            </div>

            <div hidden={category !== 'profile'}>
              <section aria-labelledby="seller-profile-heading">
                <h3
                  id="seller-profile-heading"
                  className="mb-2 text-sm font-medium"
                >
                  Rechnungssteller und Zahlungskonto
                </h3>
                <p className="mb-3 text-sm text-stone-700">
                  Optional. Die Angaben werden unverschlüsselt in diesem Browser
                  bzw. Desktop-Webview gespeichert und sind für andere Nutzer
                  dieses Browserprofils zugänglich. Sie werden nicht
                  synchronisiert und können entfernt werden; Browserdaten
                  löschen oder privates Surfen kann sie entfernen. Beim
                  Erstellen werden die geprüfte Rechnung und PDF an den
                  konfigurierten, möglicherweise entfernten Dienst gesendet; das
                  Profil wird nicht separat übertragen. Formatprüfung bestätigt
                  kein Kontoeigentum.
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
                      <label
                        htmlFor={`settings-profile-${key}`}
                        className="text-sm"
                      >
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
                  Zum Entfernen der gespeicherten Angaben anschließend
                  speichern.
                </p>
              </section>
            </div>
            <section
              hidden={category !== 'help'}
              aria-labelledby="settings-help-heading"
            >
              <h3
                id="settings-help-heading"
                className="mb-2 text-sm font-medium"
              >
                Einführung
              </h3>
              <p className="mb-3 text-sm text-stone-700">
                Die Einführung erneut von Anfang an öffnen. Ungespeicherte
                Einstellungen werden verworfen.
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setOpen(false)
                  window.setTimeout(() => onRestartOnboarding?.(), 0)
                }}
              >
                Einführung erneut starten
              </Button>
            </section>
          </div>
        </div>

        <DialogFooter className="border-t border-stone-200 px-5 py-4">
          {!canSave && (
            <p role="status" className="mr-auto text-sm text-red-700">
              Bitte Eingabefehler in den markierten Kategorien korrigieren.
            </p>
          )}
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
