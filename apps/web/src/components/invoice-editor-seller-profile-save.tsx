import { useRef, useState } from 'react'
import type { InvoiceDraft, SellerProfile } from '@app/invoice-core'
import type { UpdateInvoiceField } from './invoice-editor-types'
import type { SellerProfileSavePlan } from '@/lib/seller-profile-save'
import { normalizeSellerProfile } from '@/lib/extraction-settings'
import { planSellerProfileSave } from '@/lib/seller-profile-save'
import { Button } from '@/components/ui/button'

export type SellerProfileSaveChoice = 'merge' | 'replace'

export type SellerProfileSaveConfirmation = {
  expectedProfile: SellerProfile
  candidate: SellerProfile
  draftSnapshot: InvoiceDraft
}

/**
 * The route must re-plan against current settings. A confirm request is valid
 * only while its expected profile and draft snapshot still match; otherwise,
 * return a fresh confirmation-required plan without applying the choice.
 */
export type SellerProfileSaveRequest =
  | { kind: 'initial'; draft: InvoiceDraft }
  | {
      kind: 'confirm'
      draft: InvoiceDraft
      choice: SellerProfileSaveChoice
      confirmation: SellerProfileSaveConfirmation
    }

export type SellerProfileSaveOutcome =
  | { kind: 'saved' }
  | { kind: 'error'; message: string }
  | Extract<SellerProfileSavePlan, { kind: 'confirmation-required' }>

type PendingProfileConfirmation = SellerProfileSaveConfirmation & {
  profileSnapshot: SellerProfile
}

function makePendingConfirmation(
  plan: Extract<SellerProfileSavePlan, { kind: 'confirmation-required' }>,
  draft: InvoiceDraft,
  profileSnapshot: SellerProfile,
): PendingProfileConfirmation {
  return {
    expectedProfile: structuredClone(plan.existingProfile),
    candidate: structuredClone(plan.candidate),
    draftSnapshot: structuredClone(draft),
    profileSnapshot: normalizeSellerProfile(profileSnapshot),
  }
}

function sameSnapshot(first: unknown, second: unknown): boolean {
  return JSON.stringify(first) === JSON.stringify(second)
}

export function useSellerProfileSaveAction({
  draft,
  sellerProfile,
  update,
  onSaveSellerProfile,
}: {
  draft: InvoiceDraft
  sellerProfile: SellerProfile
  update: UpdateInvoiceField
  onSaveSellerProfile?: (
    request: SellerProfileSaveRequest,
  ) => SellerProfileSaveOutcome | Promise<SellerProfileSaveOutcome>
}) {
  const [pendingConfirmation, setPendingConfirmation] =
    useState<PendingProfileConfirmation | null>(null)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [saveMessage, setSaveMessage] = useState<{
    kind: 'saved' | 'error'
    text: string
  } | null>(null)
  const savePlan = planSellerProfileSave(draft, sellerProfile)
  const updateSeller = (path: string, value: string) => {
    setSaveMessage(null)
    update(path, value)
  }

  function beginProfileSave() {
    if (savingRef.current) return
    setSaveMessage(null)
    if (savePlan.kind === 'confirmation-required') {
      setPendingConfirmation(
        makePendingConfirmation(savePlan, draft, sellerProfile),
      )
      return
    }
    if (savePlan.kind !== 'ready' || !onSaveSellerProfile) return
    commitInitialProfileSave()
  }

  function commitInitialProfileSave() {
    if (!onSaveSellerProfile) return
    const currentPlan = planSellerProfileSave(draft, sellerProfile)
    if (currentPlan.kind === 'confirmation-required') {
      setPendingConfirmation(
        makePendingConfirmation(currentPlan, draft, sellerProfile),
      )
      return
    }
    if (currentPlan.kind !== 'ready') {
      setPendingConfirmation(null)
      return
    }

    try {
      handleResult(onSaveSellerProfile({ kind: 'initial', draft }))
    } catch {
      setSaveMessage({
        kind: 'error',
        text: 'Das Standard-Rechnungsstellerprofil konnte nicht gespeichert werden.',
      })
    }
  }

  function refreshPendingPreview() {
    setSaveMessage(null)
    const profileChanged = Boolean(
      pendingConfirmation &&
      !sameSnapshot(
        normalizeSellerProfile(sellerProfile),
        pendingConfirmation.profileSnapshot,
      ),
    )
    const profileForRefresh = profileChanged
      ? sellerProfile
      : (pendingConfirmation?.expectedProfile ?? sellerProfile)
    const refreshedPlan = planSellerProfileSave(draft, profileForRefresh)
    if (refreshedPlan.kind === 'confirmation-required') {
      setPendingConfirmation(
        makePendingConfirmation(refreshedPlan, draft, sellerProfile),
      )
    } else {
      setPendingConfirmation(null)
      setSaveMessage({
        kind: 'error',
        text: 'Verkäuferangaben haben sich geändert. Bitte erneut prüfen.',
      })
    }
  }

  function commitConfirmedProfileSave(choice: SellerProfileSaveChoice) {
    if (savingRef.current) return
    if (!onSaveSellerProfile || !pendingConfirmation) return
    setSaveMessage(null)
    const draftChanged = !sameSnapshot(draft, pendingConfirmation.draftSnapshot)
    const profileChanged = !sameSnapshot(
      normalizeSellerProfile(sellerProfile),
      pendingConfirmation.profileSnapshot,
    )
    if (draftChanged || profileChanged) {
      refreshPendingPreview()
      return
    }

    const currentPlan = planSellerProfileSave(
      draft,
      pendingConfirmation.expectedProfile,
      choice,
    )
    if (currentPlan.kind !== 'ready') {
      refreshPendingPreview()
      return
    }

    try {
      const outcome = onSaveSellerProfile({
        kind: 'confirm',
        draft,
        choice,
        confirmation: {
          expectedProfile: pendingConfirmation.expectedProfile,
          candidate: pendingConfirmation.candidate,
          draftSnapshot: pendingConfirmation.draftSnapshot,
        },
      })
      handleResult(outcome)
    } catch {
      setSaveMessage({
        kind: 'error',
        text: 'Das Standard-Rechnungsstellerprofil konnte nicht gespeichert werden.',
      })
    }
  }

  function handleResult(
    outcome: SellerProfileSaveOutcome | Promise<SellerProfileSaveOutcome>,
  ) {
    if (outcome instanceof Promise) {
      savingRef.current = true
      setSaving(true)
      void outcome
        .then(handleSaveOutcome)
        .catch(() => {
          setSaveMessage({
            kind: 'error',
            text: 'Das Standard-Rechnungsstellerprofil konnte nicht gespeichert werden.',
          })
        })
        .finally(() => {
          savingRef.current = false
          setSaving(false)
        })
    } else {
      handleSaveOutcome(outcome)
    }
  }

  function handleSaveOutcome(outcome: SellerProfileSaveOutcome) {
    if (outcome.kind === 'saved') {
      setPendingConfirmation(null)
      setSaveMessage({
        kind: 'saved',
        text: 'Standard-Rechnungssteller gespeichert.',
      })
    } else if (outcome.kind === 'confirmation-required') {
      setSaveMessage(null)
      setPendingConfirmation(
        makePendingConfirmation(outcome, draft, sellerProfile),
      )
    } else {
      setSaveMessage({ kind: 'error', text: outcome.message })
    }
  }

  const canSaveProfile =
    Boolean(onSaveSellerProfile) &&
    (savePlan.kind === 'ready' || savePlan.kind === 'confirmation-required')
  const previewStale = Boolean(
    pendingConfirmation &&
    (!sameSnapshot(draft, pendingConfirmation.draftSnapshot) ||
      !sameSnapshot(
        normalizeSellerProfile(sellerProfile),
        pendingConfirmation.profileSnapshot,
      )),
  )

  const action = canSaveProfile ? (
    <div className="grid gap-2 border-t border-stone-200 pt-3">
      <p className="text-xs text-stone-700">
        Im Browser lokal unverschlüsselt gespeichert; bestätigt keine
        Rechnungsfelder.
      </p>
      <Button
        id="invoice-seller-profile-save"
        name="invoice-seller-profile-save"
        type="button"
        variant="outline"
        className="w-fit"
        disabled={saving}
        onClick={beginProfileSave}
      >
        Als Standard-Rechnungssteller speichern
      </Button>
      {pendingConfirmation && (
        <section
          aria-label="Vorschau zum gespeicherten Rechnungsstellerprofil"
          className="grid gap-2 border border-stone-300 bg-stone-50 p-3"
        >
          <h3 className="text-sm font-medium">
            Gespeichertes Profil überprüfen
          </h3>
          <p className="text-xs text-stone-700">
            Vergleichen Sie die vorhandenen und neuen Verkäuferangaben.
            Gespeicherte IBAN und BIC bleiben in beiden Fällen unverändert.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-stone-300">
                  <th scope="col" className="py-1 pr-2 font-medium">
                    Feld
                  </th>
                  <th scope="col" className="py-1 pr-2 font-medium">
                    Gespeichert
                  </th>
                  <th scope="col" className="py-1 font-medium">
                    Neu
                  </th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ['name', 'Name'],
                    ['street', 'Straße'],
                    ['postalCode', 'PLZ'],
                    ['city', 'Ort'],
                    ['countryCode', 'Land'],
                    ['vatId', 'USt-IdNr.'],
                  ] satisfies Array<[keyof SellerProfile, string]>
                ).map(([key, label]) => (
                  <tr className="border-b border-stone-200" key={key}>
                    <th scope="row" className="py-1 pr-2 font-medium">
                      {label}
                    </th>
                    <td className="py-1 pr-2">
                      {pendingConfirmation.expectedProfile[key] || '—'}
                    </td>
                    <td className="py-1">
                      {pendingConfirmation.candidate[key] || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-stone-700">
            Zusammenführen ersetzt angezeigte Felder und behält nicht angegebene
            Profilwerte bei. Ersetzen tauscht alle Verkäuferangaben aus; eine
            nicht angegebene USt-IdNr. wird entfernt.
          </p>
          {previewStale ? (
            <div className="grid gap-2">
              <p className="text-sm text-amber-800" role="status">
                Angaben haben sich seit der Vorschau geändert. Bitte Vorschau
                aktualisieren und erneut prüfen.
              </p>
              <Button
                id="invoice-seller-profile-refresh-preview"
                name="invoice-seller-profile-refresh-preview"
                type="button"
                size="sm"
                variant="outline"
                className="w-fit"
                onClick={refreshPendingPreview}
              >
                Vorschau aktualisieren
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button
                id="invoice-seller-profile-merge"
                name="invoice-seller-profile-merge"
                type="button"
                size="sm"
                disabled={saving}
                onClick={() => void commitConfirmedProfileSave('merge')}
              >
                Zusammenführen und speichern
              </Button>
              <Button
                id="invoice-seller-profile-replace"
                name="invoice-seller-profile-replace"
                type="button"
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => void commitConfirmedProfileSave('replace')}
              >
                Verkäuferangaben ersetzen
              </Button>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              id="invoice-seller-profile-cancel"
              name="invoice-seller-profile-cancel"
              type="button"
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                setPendingConfirmation(null)
              }}
            >
              Abbrechen
            </Button>
          </div>
        </section>
      )}
    </div>
  ) : null

  return {
    updateSeller,
    action: (
      <>
        {action}
        {saveMessage && (
          <p
            role={saveMessage.kind === 'error' ? 'alert' : 'status'}
            className={
              saveMessage.kind === 'error'
                ? 'text-sm text-red-700'
                : 'text-sm text-stone-700'
            }
          >
            {saveMessage.text}
          </p>
        )}
      </>
    ),
  }
}
