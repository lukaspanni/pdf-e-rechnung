import { useCallback, useEffect, useRef, useState } from 'react'
import { FileUp, LoaderCircle, Upload } from 'lucide-react'
import { createFileRoute } from '@tanstack/react-router'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import { applySellerProfile, invalidateExportReviews } from '@app/invoice-core'
import { useInvoiceExport } from './-use-invoice-export'
import { LocalDraftControls } from './-local-draft-controls'
import { reconcileRecoveredDraft } from './-reconcile-recovered-draft'
import { useSellerProfileSave } from './-use-seller-profile-save'
import { useUnsavedReviewWarning } from './-use-unsaved-review-warning'
import type { InvoiceDraft } from '@app/invoice-core'
import type { DocumentModel } from '@app/pdf-core'
import type { DragEvent } from 'react'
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
import { readPdfaCapability } from '@/lib/pdfa-capability'
import { InvoiceEditor } from '@/components/invoice-editor'
import { PdfViewer } from '@/components/pdf-viewer'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { validatePdfFile } from '@/lib/pdf'
import { SettingsDialog } from '@/components/settings-dialog'
import { Onboarding } from '@/components/onboarding'
import {
  applyInvoiceDefaults,
  localCalendarDate,
  reconcileInvoiceDefaults,
} from '@/lib/invoice-defaults'
import { eInvoiceGenerator } from '@/lib/configured-einvoice-generator'
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable'

export const Route = createFileRoute('/')({ component: Home })

function settingsEditSnapshot(settings: ExtractionSettings): string {
  return JSON.stringify({
    invoiceNumberPatterns: settings.invoiceNumberPatterns,
    sellerProfile: normalizeSellerProfile(settings.sellerProfile ?? {}),
    skipPdfaValidation: settings.skipPdfaValidation ?? true,
    lineDefaults: settings.lineDefaults ?? defaultLineDefaults,
  })
}

export function Home({
  generator = eInvoiceGenerator,
  loadCapability = readPdfaCapability,
}: {
  generator?: EInvoiceGenerator
  loadCapability?: () => Promise<PdfaCapability>
} = {}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const viewerRef = useRef<PdfViewerController>(null)
  const [file, setFile] = useState<File | null>(null)
  const [fileGeneration, setFileGeneration] = useState(0)
  const activeFileGeneration = useRef(0)
  const [error, setError] = useState<string | null>(null)
  const [viewerError, setViewerError] = useState(false)
  const [viewerAttempt, setViewerAttempt] = useState(0)
  const [draft, setDraft] = useState<InvoiceDraft | null>(null)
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
    void (async () => {
      try {
        const result = await runInvoiceExtraction(loadedDocument, {
          invoiceNumberPatterns: settings.invoiceNumberPatterns,
        })
        if (isCurrent() && !result.draft) {
          setExtractionError(true)
        } else if (isCurrent() && result.draft) {
          const extracted = result.draft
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

  function dropFile(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    selectFile(event.dataTransfer.files[0])
  }

  return (
    <div className="h-dvh overflow-hidden bg-stone-100 text-stone-950">
      <header className="border-b border-stone-300 bg-stone-50">
        <div className="flex h-12 items-center justify-between px-4">
          <h1 className="text-base font-semibold">PDF E-Rechnung</h1>
          <div className="flex items-center gap-2">
            <Onboarding />
            <SettingsDialog
              key={String(settings.localDraftEnabled)}
              settings={settings}
              onSave={updateSettings}
              onBeginEdit={() => {
                settingsEditBaseline.current = settingsEditSnapshot(
                  settingsRef.current,
                )
              }}
              onRestartOnboarding={() =>
                window.dispatchEvent(new Event('restart-onboarding'))
              }
              showPdfaValidationSetting={pdfaCapability.kind !== 'disabled'}
            />
          </div>
        </div>
      </header>

      <main className="h-[calc(100dvh-3rem)] w-full overflow-hidden p-3 sm:p-4">
        {settingsProblem && (
          <p role="alert" className="mb-2 text-sm text-red-700">
            {settingsProblem}
          </p>
        )}
        <input
          id="pdf-file"
          name="pdf-file"
          ref={inputRef}
          className="sr-only"
          aria-label="PDF-Datei"
          type="file"
          accept="application/pdf,.pdf"
          onChange={(event) => {
            selectFile(event.target.files?.[0])
            event.currentTarget.value = ''
          }}
        />

        {!file ? (
          <Card className="mx-auto mt-8 max-w-2xl rounded-md bg-white">
            <CardHeader>
              <CardTitle>PDF öffnen</CardTitle>
            </CardHeader>
            <CardContent>
              <div
                className="flex min-h-56 flex-col items-center justify-center gap-4 border border-dashed border-stone-400 bg-stone-50 p-6 text-center"
                onDragOver={(event) => event.preventDefault()}
                onDrop={dropFile}
              >
                <FileUp className="size-8 text-stone-600" aria-hidden="true" />
                <p className="text-sm text-stone-700">
                  Digitale PDF-Datei hier ablegen
                </p>
                <Button
                  id="pdf-file-open"
                  name="pdf-file-open"
                  type="button"
                  onClick={() => inputRef.current?.click()}
                >
                  <Upload aria-hidden="true" />
                  PDF öffnen
                </Button>
              </div>
              {error && (
                <p className="mt-3 text-sm text-red-700" role="alert">
                  {error}
                </p>
              )}
            </CardContent>
          </Card>
        ) : (
          <section
            aria-label="PDF-Ansicht"
            className="flex h-full min-h-0 flex-col"
          >
            <div className="mb-2 flex h-9 items-center justify-between gap-3">
              <p className="truncate text-sm font-medium">{file.name}</p>
              <div className="flex shrink-0 items-center gap-2">
                {loadedDocument && (
                  <Button
                    id="retry-extraction"
                    name="retry-extraction"
                    type="button"
                    variant="outline"
                    disabled={extracting}
                    onClick={() => {
                      invalidateExport()
                      extractionGeneration.current += 1
                      setExtracting(true)
                      setExtractionRun((run) => run + 1)
                    }}
                  >
                    {extracting
                      ? 'Erkennung läuft …'
                      : 'Erkennung erneut ausführen'}
                  </Button>
                )}
                <Button
                  id="pdf-file-change"
                  name="pdf-file-change"
                  type="button"
                  variant="outline"
                  onClick={() => inputRef.current?.click()}
                >
                  Andere PDF öffnen
                </Button>
              </div>
            </div>
            <LocalDraftControls
              key={fileGeneration}
              enabled={settings.localDraftEnabled}
              file={file}
              draft={draft}
              ready={
                !extracting &&
                !extractionError &&
                !viewerError &&
                Boolean(loadedDocument)
              }
              isCurrent={(snapshot) =>
                activeFileRef.current === file &&
                activeFileGeneration.current === fileGeneration &&
                extractionGeneration.current === recoveryExtractionGeneration &&
                recoveryRevision.current === currentRecoveryRevision &&
                draftRef.current === snapshot
              }
              onRestore={(restored) => {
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
              }}
            />
            {draft && extractionError && (
              <p className="mb-2 text-sm text-red-700" role="alert">
                Die erneute Auswertung ist fehlgeschlagen. Bitte erneut
                versuchen.
              </p>
            )}
            {viewerError ? (
              <div
                className="mt-3 border border-stone-300 bg-white p-6"
                role="alert"
              >
                <p className="text-sm text-red-700">
                  Diese PDF-Datei konnte nicht geöffnet werden.
                </p>
                <div className="mt-4 flex gap-2">
                  <Button
                    id="pdf-retry"
                    name="pdf-retry"
                    type="button"
                    onClick={() => {
                      setViewerError(false)
                      setViewerAttempt((attempt) => attempt + 1)
                    }}
                  >
                    Erneut versuchen
                  </Button>
                  <Button
                    id="pdf-file-change-after-error"
                    name="pdf-file-change-after-error"
                    type="button"
                    variant="outline"
                    onClick={() => inputRef.current?.click()}
                  >
                    Andere PDF öffnen
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
                  <ResizablePanelGroup
                    key={narrowWorkspace ? 'vertical' : 'horizontal'}
                    orientation={narrowWorkspace ? 'vertical' : 'horizontal'}
                    id="invoice-workspace"
                    defaultLayout={
                      narrowWorkspace
                        ? { 'pdf-panel': 50, 'invoice-panel': 50 }
                        : { 'pdf-panel': 62, 'invoice-panel': 38 }
                    }
                    className="h-full min-h-0 min-w-0 overflow-hidden border border-stone-300 bg-white"
                  >
                    <ResizablePanel
                      id="pdf-panel"
                      minSize={narrowWorkspace ? 35 : '45%'}
                      maxSize={narrowWorkspace ? 65 : '68%'}
                      className="min-h-0 min-w-0"
                    >
                      <div className="h-full min-w-0 overflow-hidden bg-stone-200">
                        <PdfViewer
                          key={`${fileGeneration}-${viewerAttempt}`}
                          ref={viewerRef}
                          file={file}
                          onDocumentLoaded={extractCandidates}
                          onError={handleViewerError}
                        />
                      </div>
                    </ResizablePanel>
                    <ResizableHandle withHandle />
                    <ResizablePanel
                      id="invoice-panel"
                      minSize={narrowWorkspace ? 35 : '32%'}
                      maxSize={narrowWorkspace ? 65 : '42%'}
                      className="min-h-0 min-w-0"
                    >
                      <div className="h-full min-w-0 overflow-hidden">
                        {draft ? (
                          <InvoiceEditor
                            key={fileGeneration}
                            draft={draft}
                            onChange={(next) => {
                              recoveryRevision.current += 1
                              invalidateExport()
                              setDraft(next)
                            }}
                            onUpdate={(update) => {
                              recoveryRevision.current += 1
                              invalidateExport()
                              const today = localCalendarDate(new Date())
                              setDraft((current) =>
                                current
                                  ? invalidateExportReviews(
                                      applySellerProfile(
                                        applyInvoiceDefaults(
                                          update(current),
                                          settingsRef.current,
                                          today,
                                        ),
                                        settingsRef.current.sellerProfile ?? {},
                                      ),
                                    )
                                  : current,
                              )
                            }}
                            sellerProfile={settings.sellerProfile ?? {}}
                            onSaveSellerProfile={saveSellerProfile}
                            viewerController={viewerRef.current}
                            canGenerate={Boolean(verifiedInvoice)}
                            generating={exporting}
                            exportAlert={exportAlert}
                            onGenerate={() => void generateZugferd()}
                          />
                        ) : (
                          <div className="flex h-full items-start bg-stone-50 p-4">
                            {extractionError ? (
                              <div
                                className="w-full border border-red-300 bg-white p-4 text-sm text-red-800"
                                role="alert"
                              >
                                <p>
                                  Die Rechnung konnte nicht ausgewertet werden.
                                </p>
                                <Button
                                  className="mt-3"
                                  variant="outline"
                                  onClick={() => {
                                    extractionGeneration.current += 1
                                    setExtracting(true)
                                    setExtractionRun((run) => run + 1)
                                  }}
                                >
                                  Erneut versuchen
                                </Button>
                              </div>
                            ) : (
                              <div
                                className="flex w-full items-center gap-3 border border-stone-300 bg-white px-3 py-3 text-sm text-stone-700"
                                role="status"
                              >
                                <LoaderCircle
                                  className="size-4 animate-spin text-stone-500"
                                  aria-hidden="true"
                                />
                                <span>
                                  {extracting
                                    ? 'Rechnung wird ausgewertet …'
                                    : 'PDF-Text wird gelesen …'}
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </ResizablePanel>
                  </ResizablePanelGroup>
                </div>
              </>
            )}
          </section>
        )}
      </main>
    </div>
  )
}
