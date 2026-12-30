import { useCallback, useEffect, useRef, useState } from 'react'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import { applySellerProfile, invalidateExportReviews } from '@app/invoice-core'
import { useInvoiceExport } from './-use-invoice-export'
import { reconcileRecoveredDraft } from './-reconcile-recovered-draft'
import { useSellerProfileSave } from './-use-seller-profile-save'
import { useUnsavedReviewWarning } from './-use-unsaved-review-warning'
import type { DraftParty, InvoiceDraft } from '@app/invoice-core'
import type { DocumentModel } from '@app/pdf-core'
import type { PdfViewerController } from '@/lib/pdf-source'
import type { ExtractionSettings } from '@/lib/extraction-settings'
import type { EInvoiceGenerator } from '@/lib/einvoice-generator'
import type { PdfaCapability } from '@/lib/pdfa-capability'
import {
  defaultLineDefaults,
  loadExtractionSettingsState,
  normalizeSellerProfile,
  saveCoordinatedSettings,
  settingsLoadFailure,
  withSettingsLock,
} from '@/lib/extraction-settings'
import { validatePdfFile } from '@/lib/pdf'
import {
  applyInvoiceDefaults,
  localCalendarDate,
  reconcileInvoiceDefaults,
} from '@/lib/invoice-defaults'

function settingsEditSnapshot(settings: ExtractionSettings): string {
  return JSON.stringify({
    invoiceNumberPatterns: settings.invoiceNumberPatterns,
    sellerProfile: normalizeSellerProfile(settings.sellerProfile ?? {}),
    skipPdfaValidation: settings.skipPdfaValidation ?? true,
    lineDefaults: settings.lineDefaults ?? defaultLineDefaults,
  })
}

export function useReviewSession({
  generator,
  loadCapability,
}: {
  generator: EInvoiceGenerator
  loadCapability: () => Promise<PdfaCapability>
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const viewerRef = useRef<PdfViewerController>(null)
  const [file, setFile] = useState<File | null>(null)
  const [fileGeneration, setFileGeneration] = useState(0)
  const activeFileGeneration = useRef(0)
  const [error, setError] = useState<string | null>(null)
  const [viewerError, setViewerError] = useState(false)
  const [viewerAttempt, setViewerAttempt] = useState(0)
  const [draft, setDraft] = useState<InvoiceDraft | null>(null)
  const [detectedBuyer, setDetectedBuyer] = useState<DraftParty | null>(null)
  useUnsavedReviewWarning(draft !== null)
  const draftRef = useRef(draft)
  draftRef.current = draft
  const [initialSettings] = useState(loadExtractionSettingsState)
  const [settings, setSettings] = useState<ExtractionSettings>(
    initialSettings.settings,
  )
  const [settingsProblem, setSettingsProblem] = useState<string | null>(
    initialSettings.problem,
  )
  const [pdfaCapability, setPdfaCapability] = useState<PdfaCapability>({
    kind: 'unknown',
  })
  const settingsRef = useRef(settings)
  const settingsEditBaseline = useRef(settingsEditSnapshot(settings))
  const consentSaveFailed = useRef(false)
  const settingsSaveVersion = useRef(0)
  const settingsMounted = useRef(true)
  useEffect(() => {
    settingsMounted.current = true
    return () => {
      settingsMounted.current = false
    }
  }, [])
  settingsRef.current = settings
  const [loadedDocument, setLoadedDocument] = useState<DocumentModel | null>(
    null,
  )
  const [extracting, setExtracting] = useState(false)
  const [extractionError, setExtractionError] = useState(false)
  const [extractionRun, setExtractionRun] = useState(0)
  const [narrowWorkspace, setNarrowWorkspace] = useState(false)
  const activeFileRef = useRef<File | null>(null)
  const extractionGeneration = useRef(0)
  const latestExtraction = useRef<InvoiceDraft | null>(null)
  const recoveryExtractionGeneration = extractionGeneration.current
  const recoveryRevision = useRef(0)
  const currentRecoveryRevision = recoveryRevision.current
  const {
    verifiedInvoice,
    exporting,
    exportAlert,
    invalidateExport,
    generateZugferd,
  } = useInvoiceExport({
    draft,
    file,
    extracting,
    extractionError,
    generator,
    pdfaCapability,
    skipPdfaValidation: settings.skipPdfaValidation,
    onExportStart: () => setError(null),
  })
  const saveSellerProfile = useSellerProfileSave({
    draftRef,
    settingsRef,
    setSettings,
    setSettingsProblem,
  })
  useEffect(() => {
    let active = true
    void loadCapability()
      .then((capability) => {
        if (active) setPdfaCapability(capability)
      })
      .catch(() => {
        if (active) setPdfaCapability({ kind: 'unknown' })
      })
    return () => {
      active = false
    }
  }, [loadCapability])
  useEffect(() => {
    const updateLayout = () => setNarrowWorkspace(window.innerWidth < 900)
    updateLayout()
    window.addEventListener('resize', updateLayout)
    return () => window.removeEventListener('resize', updateLayout)
  }, [])
  useEffect(() => {
    const syncConsent = (event: StorageEvent) => {
      if (
        event.key !== null &&
        !/^pdf-e-rechnung\.settings\.v[123]$/.test(event.key)
      )
        return
      const persisted = loadExtractionSettingsState()
      if (persisted.problem || !persisted.settings.localDraftEnabled)
        settingsSaveVersion.current += 1
      const enabled =
        settingsRef.current.localDraftEnabled &&
        !consentSaveFailed.current &&
        !persisted.problem &&
        persisted.settings.localDraftEnabled
      if (settingsRef.current.localDraftEnabled === enabled) return
      recoveryRevision.current += 1
      const next = { ...settingsRef.current, localDraftEnabled: enabled }
      settingsRef.current = next
      setSettings(next)
      if (persisted.problem) setSettingsProblem(persisted.problem)
    }
    window.addEventListener('storage', syncConsent)
    return () => window.removeEventListener('storage', syncConsent)
  }, [])
  const extractCandidates = useCallback(
    (document: DocumentModel) => {
      if (
        file &&
        activeFileRef.current === file &&
        activeFileGeneration.current === fileGeneration
      )
        setLoadedDocument(document)
    },
    [file, fileGeneration],
  )

  useEffect(() => {
    if (!loadedDocument) return
    recoveryRevision.current += 1
    const generation = ++extractionGeneration.current
    const isCurrent = () => generation === extractionGeneration.current
    invalidateExport()
    setExtracting(true)
    setExtractionError(false)
    setDetectedBuyer(null)
    void (async () => {
      try {
        const result = await runInvoiceExtraction(loadedDocument, {
          invoiceNumberPatterns: settings.invoiceNumberPatterns,
        })
        if (isCurrent() && !result.draft) {
          setExtractionError(true)
        } else if (isCurrent() && result.draft) {
          const extracted = result.draft
          setDetectedBuyer(structuredClone(extracted.buyer))
          latestExtraction.current = extracted
          const today = localCalendarDate(new Date())
          setDraft((current) =>
            isCurrent()
              ? applySellerProfile(
                  reconcileInvoiceDefaults(
                    extracted,
                    current,
                    settingsRef.current,
                    today,
                  ),
                  settingsRef.current.sellerProfile ?? {},
                )
              : current,
          )
        }
      } catch {
        if (isCurrent()) setExtractionError(true)
      }
    })().finally(() => {
      if (isCurrent()) {
        setExtracting(false)
      }
    })
    return () => {
      if (isCurrent()) extractionGeneration.current += 1
    }
  }, [
    loadedDocument,
    settings.invoiceNumberPatterns,
    extractionRun,
    invalidateExport,
  ])

  const updateSettings = useCallback(
    (next: ExtractionSettings) => {
      recoveryRevision.current += 1
      invalidateExport()
      const previous = settingsRef.current
      const editBaseline = settingsEditBaseline.current
      const version = ++settingsSaveVersion.current
      const consentChange =
        previous.localDraftEnabled !== next.localDraftEnabled
      if (consentChange && !next.localDraftEnabled) {
        settingsRef.current = { ...previous, localDraftEnabled: false }
        setSettings(settingsRef.current)
      }
      void withSettingsLock((locked) => {
        if (
          (!settingsMounted.current ||
            version !== settingsSaveVersion.current) &&
          !(consentChange && !next.localDraftEnabled)
        )
          return
        const persisted = loadExtractionSettingsState()
        const withdrawal = consentChange && !next.localDraftEnabled
        if (
          !persisted.problem &&
          settingsEditSnapshot(persisted.settings) !== editBaseline
        ) {
          const conflict =
            'Einstellungen wurden zwischenzeitlich geändert. Bitte den Dialog erneut öffnen und die Änderungen überprüfen.'
          const withdrawalProblem = withdrawal
            ? saveCoordinatedSettings(
                { ...persisted.settings, localDraftEnabled: false },
                locked,
                true,
              )
            : null
          if (
            settingsMounted.current &&
            version === settingsSaveVersion.current
          ) {
            consentSaveFailed.current = Boolean(withdrawalProblem)
            const latest = {
              ...persisted.settings,
              localDraftEnabled:
                !withdrawal &&
                settingsRef.current.localDraftEnabled &&
                persisted.settings.localDraftEnabled,
            }
            if (
              JSON.stringify(settingsRef.current.invoiceNumberPatterns) !==
              JSON.stringify(latest.invoiceNumberPatterns)
            ) {
              extractionGeneration.current += 1
              setDetectedBuyer(null)
              if (activeFileRef.current) setExtracting(true)
            }
            settingsRef.current = latest
            setSettings(latest)
            setSettingsProblem(
              withdrawalProblem ? `${conflict} ${withdrawalProblem}` : conflict,
            )
          }
          return
        }
        const localDraftEnabled = consentChange
          ? next.localDraftEnabled
          : persisted.settings.localDraftEnabled
        const candidate = { ...next, localDraftEnabled }
        const problem =
          (persisted.problem
            ? settingsLoadFailure(persisted.problem, withdrawal, locked)
            : null) ?? saveCoordinatedSettings(candidate, locked, consentChange)
        if (!settingsMounted.current || version !== settingsSaveVersion.current)
          return
        consentSaveFailed.current = Boolean(problem)
        setSettingsProblem(problem)
        const patternsChanged =
          JSON.stringify(previous.invoiceNumberPatterns) !==
          JSON.stringify(next.invoiceNumberPatterns)
        if (patternsChanged) {
          extractionGeneration.current += 1
          setDetectedBuyer(null)
          if (activeFileRef.current) setExtracting(true)
        }
        const normalized = {
          ...candidate,
          localDraftEnabled:
            locked &&
            !problem &&
            candidate.localDraftEnabled &&
            (previous.localDraftEnabled ||
              (consentChange && next.localDraftEnabled)),
          invoiceNumberPatterns: patternsChanged
            ? next.invoiceNumberPatterns
            : previous.invoiceNumberPatterns,
        }
        settingsRef.current = normalized
        setSettings(normalized)
        const today = localCalendarDate(new Date())
        setDraft((current) =>
          current
            ? invalidateExportReviews(
                applySellerProfile(
                  applyInvoiceDefaults(current, normalized, today),
                  normalized.sellerProfile ?? {},
                ),
              )
            : null,
        )
      })
    },
    [invalidateExport],
  )

  const handleViewerError = useCallback(() => {
    if (
      file &&
      activeFileRef.current === file &&
      activeFileGeneration.current === fileGeneration
    )
      setViewerError(true)
  }, [file, fileGeneration])

  function selectFile(candidate: File | undefined) {
    if (!candidate) return
    if (
      draftRef.current &&
      !window.confirm(
        'Beim Öffnen einer anderen PDF gehen die aktuellen Prüfungen und Änderungen verloren. Fortfahren?',
      )
    )
      return
    invalidateExport()
    recoveryRevision.current += 1
    activeFileGeneration.current += 1
    setFileGeneration(activeFileGeneration.current)
    extractionGeneration.current += 1
    setDetectedBuyer(null)
    latestExtraction.current = null
    activeFileRef.current = null
    const validationError = validatePdfFile(candidate)
    if (validationError) {
      setFile(null)
      setLoadedDocument(null)
      setDraft(null)
      setExtracting(false)
      setError(validationError)
      return
    }

    setError(null)
    setExtractionError(false)
    setViewerError(false)
    setDraft(null)
    setLoadedDocument(null)
    setExtracting(false)
    activeFileRef.current = candidate
    setFile(candidate)
  }

  const isCurrentRecovery = (snapshot: InvoiceDraft | null) =>
    activeFileRef.current === file &&
    activeFileGeneration.current === fileGeneration &&
    extractionGeneration.current === recoveryExtractionGeneration &&
    recoveryRevision.current === currentRecoveryRevision &&
    draftRef.current === snapshot
  const restoreDraft = (restored: InvoiceDraft) => {
    const reconciled = reconcileRecoveredDraft(
      latestExtraction.current,
      restored,
      settingsRef.current,
    )
    if (!reconciled) return false
    extractionGeneration.current += 1
    recoveryRevision.current += 1
    invalidateExport()
    setDraft(reconciled)
    return true
  }
  const beginSettingsEdit = () => {
    settingsEditBaseline.current = settingsEditSnapshot(settingsRef.current)
  }
  const retryExtraction = (invalidate = false) => {
    if (invalidate) invalidateExport()
    extractionGeneration.current += 1
    setDetectedBuyer(null)
    setExtracting(true)
    setExtractionRun((run) => run + 1)
  }
  const changeDraft = (next: InvoiceDraft) => {
    recoveryRevision.current += 1
    invalidateExport()
    setDraft(next)
  }
  const updateDraft = (update: (draft: InvoiceDraft) => InvoiceDraft) => {
    recoveryRevision.current += 1
    invalidateExport()
    const today = localCalendarDate(new Date())
    setDraft((current) =>
      current
        ? invalidateExportReviews(
            applySellerProfile(
              applyInvoiceDefaults(update(current), settingsRef.current, today),
              settingsRef.current.sellerProfile ?? {},
            ),
          )
        : current,
    )
  }
  const retryViewer = () => {
    setViewerError(false)
    setViewerAttempt((attempt) => attempt + 1)
  }
  return {
    inputRef,
    viewerRef,
    file,
    fileGeneration,
    error,
    viewerError,
    viewerAttempt,
    draft,
    detectedBuyer,
    settings,
    settingsProblem,
    pdfaCapability,
    loadedDocument,
    extracting,
    extractionError,
    narrowWorkspace,
    verifiedInvoice,
    exporting,
    exportAlert,
    generateZugferd,
    saveSellerProfile,
    extractCandidates,
    updateSettings,
    handleViewerError,
    selectFile,
    beginSettingsEdit,
    retryExtraction,
    retryViewer,
    isCurrentRecovery,
    restoreDraft,
    changeDraft,
    updateDraft,
  }
}
