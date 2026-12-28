import { useCallback } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { InvoiceDraft } from '@app/invoice-core'
import type { ExtractionSettings } from '@/lib/extraction-settings'
import type {
  SellerProfileSaveOutcome,
  SellerProfileSaveRequest,
} from '@/components/invoice-editor-parties'
import {
  loadExtractionSettingsState,
  normalizeSellerProfile,
  saveExtractionSettings,
} from '@/lib/extraction-settings'
import { planSellerProfileSave } from '@/lib/seller-profile-save'

type DraftRef = { current: InvoiceDraft | null }
type SettingsRef = { current: ExtractionSettings }

export function useSellerProfileSave({
  draftRef,
  settingsRef,
  setSettings,
  setSettingsProblem,
}: {
  draftRef: DraftRef
  settingsRef: SettingsRef
  setSettings: Dispatch<SetStateAction<ExtractionSettings>>
  setSettingsProblem: Dispatch<SetStateAction<string | null>>
}) {
  return useCallback(
    (request: SellerProfileSaveRequest): SellerProfileSaveOutcome => {
      const loaded = loadExtractionSettingsState()
      if (loaded.problem) return { kind: 'error', message: loaded.problem }

      const currentDraft = draftRef.current
      if (!currentDraft)
        return {
          kind: 'error',
          message:
            'Die Rechnung ist nicht mehr verfügbar. Bitte erneut prüfen.',
        }

      const latestSettings = loaded.settings
      const latestProfile = normalizeSellerProfile(
        latestSettings.sellerProfile ?? {},
      )
      const latestPlan = planSellerProfileSave(currentDraft, latestProfile)
      const changedRequest =
        JSON.stringify(request.draft) !== JSON.stringify(currentDraft) ||
        (request.kind === 'confirm' &&
          (JSON.stringify(request.draft) !==
            JSON.stringify(request.confirmation.draftSnapshot) ||
            JSON.stringify(latestProfile) !==
              JSON.stringify(
                normalizeSellerProfile(request.confirmation.expectedProfile),
              ) ||
            JSON.stringify(
              latestPlan.kind === 'confirmation-required'
                ? latestPlan.candidate
                : latestPlan.kind === 'ready'
                  ? latestPlan.profile
                  : {},
            ) !==
              JSON.stringify(
                normalizeSellerProfile(request.confirmation.candidate),
              )))

      if (changedRequest) {
        if (latestPlan.kind === 'confirmation-required') return latestPlan
        if (latestPlan.kind === 'ready')
          return {
            kind: 'confirmation-required',
            candidate: latestPlan.profile,
            existingProfile: latestProfile,
          }
        return {
          kind: 'error',
          message:
            'Verkäuferangaben haben sich geändert. Bitte prüfen und erneut speichern.',
        }
      }

      const plan =
        request.kind === 'confirm'
          ? planSellerProfileSave(currentDraft, latestProfile, request.choice)
          : latestPlan
      if (plan.kind === 'confirmation-required') return plan
      if (plan.kind === 'ineligible')
        return {
          kind: 'error',
          message:
            'Verkäuferangaben sind nicht mehr speicherbereit. Bitte erneut prüfen.',
        }

      const savedSettings = {
        ...latestSettings,
        sellerProfile: plan.profile,
      }
      const problem = saveExtractionSettings(savedSettings)
      if (problem) return { kind: 'error', message: problem }

      const nextSettings = {
        ...settingsRef.current,
        sellerProfile: plan.profile,
      }
      settingsRef.current = nextSettings
      setSettings(nextSettings)
      setSettingsProblem(null)
      return { kind: 'saved' }
    },
    [draftRef, settingsRef, setSettings, setSettingsProblem],
  )
}
