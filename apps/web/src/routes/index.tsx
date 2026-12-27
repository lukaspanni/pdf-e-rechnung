import { useCallback, useEffect, useRef, useState } from 'react'
import { FileUp, LoaderCircle, Upload } from 'lucide-react'
import { createFileRoute } from '@tanstack/react-router'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import {
  applySellerProfile,
  effectiveInvoiceLines,
  invalidateExportReviews,
  verifyInvoiceDraft,
} from '@app/invoice-core'
import type { InvoiceDraft, VerifiedInvoice } from '@app/invoice-core'
import type { DocumentModel } from '@app/pdf-core'
import type { DragEvent } from 'react'
import type { PdfViewerController } from '@/lib/pdf-source'
import type { ExtractionSettings } from '@/lib/extraction-settings'
import type { EInvoiceGenerator } from '@/lib/einvoice-generator'
import {
  loadExtractionSettingsState,
  saveExtractionSettings,
} from '@/lib/extraction-settings'
import { InvoiceEditor } from '@/components/invoice-editor'
import { PdfViewer } from '@/components/pdf-viewer'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { validatePdfFile } from '@/lib/pdf'
import { SettingsDialog } from '@/components/settings-dialog'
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

export function Home({
  generator = eInvoiceGenerator,
}: {
  generator?: EInvoiceGenerator
} = {}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const viewerRef = useRef<PdfViewerController>(null)
  const [file, setFile] = useState<File | null>(null)
  const [fileGeneration, setFileGeneration] = useState(0)
  const activeFileGeneration = useRef(0)
  const [error, setError] = useState<string | null>(null)
  const [exportWarning, setExportWarning] = useState<string | null>(null)
  const [viewerError, setViewerError] = useState(false)
  const [viewerAttempt, setViewerAttempt] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [draft, setDraft] = useState<InvoiceDraft | null>(null)
  const [initialSettings] = useState(loadExtractionSettingsState)
  const [settings, setSettings] = useState<ExtractionSettings>(
    initialSettings.settings,
  )
  const [settingsProblem, setSettingsProblem] = useState<string | null>(
    initialSettings.problem,
  )
  const settingsRef = useRef(settings)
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
  const exportGeneration = useRef(0)
  useEffect(() => {
    const updateLayout = () => setNarrowWorkspace(window.innerWidth < 900)
    updateLayout()
    window.addEventListener('resize', updateLayout)
    return () => window.removeEventListener('resize', updateLayout)
  }, [])
  let verifiedInvoice: VerifiedInvoice | null = null
  if (draft) {
    try {
      verifiedInvoice = verifyInvoiceDraft(draft)
    } catch {
      verifiedInvoice = null
    }
  }
  if (extracting || extractionError) verifiedInvoice = null
  if (draft) {
    const reviewComplete = (value: unknown): boolean => {
      if (!value || typeof value !== 'object') return true
      if ('status' in value) {
        const field = value as { status: string; value?: unknown }
        return (
          !['extracted', 'uncertain', 'profile-suggested'].includes(
            field.status,
          ) && !('competingEvidence' in value && value.competingEvidence)
        )
      }
      return Object.values(value).every(reviewComplete)
    }
    if (
      verifiedInvoice &&
      !reviewComplete({ ...draft, lines: effectiveInvoiceLines(draft) })
    ) {
      verifiedInvoice = null
    }
  }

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
    const generation = ++extractionGeneration.current
    const isCurrent = () => generation === extractionGeneration.current
    exportGeneration.current += 1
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
  }, [loadedDocument, settings.invoiceNumberPatterns, extractionRun])

  const updateSettings = useCallback((next: ExtractionSettings) => {
    exportGeneration.current += 1
    setSettingsProblem(saveExtractionSettings(next))
    const previous = settingsRef.current
    const patternsChanged =
      JSON.stringify(previous.invoiceNumberPatterns) !==
      JSON.stringify(next.invoiceNumberPatterns)
    if (patternsChanged) {
      extractionGeneration.current += 1
      if (activeFileRef.current) setExtracting(true)
    }
    const normalized = {
      ...next,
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
  }, [])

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
    setExportWarning(null)
    exportGeneration.current += 1
    activeFileGeneration.current += 1
    setFileGeneration(activeFileGeneration.current)
    extractionGeneration.current += 1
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

  async function generateZugferd() {
    if (!file || !verifiedInvoice) return
    const generation = exportGeneration.current
    const skipPdfaValidation = settings.skipPdfaValidation ?? true
    setExporting(true)
    setError(null)
    setExportWarning(null)
    try {
      const result = await generator.generate(
        new Uint8Array(await file.arrayBuffer()),
        verifiedInvoice,
        ...(skipPdfaValidation ? [{ skipPdfaValidation: true }] : []),
      )
      if (generation !== exportGeneration.current) return
      if (!skipPdfaValidation && result.pdfaValidation !== 'passed') {
        throw new Error(
          result.pdfaValidation === 'disabled'
            ? 'Die PDF/A-Prüfung ist in diesem Dienst deaktiviert. Die Rechnung wurde nicht heruntergeladen. Aktivieren Sie das Überspringen in den Einstellungen oder verwenden Sie einen Dienst mit aktiver PDF/A-Prüfung.'
            : 'Die PDF/A-Prüfung wurde nicht bestätigt. Die Rechnung wurde nicht heruntergeladen.',
        )
      }
      const url = URL.createObjectURL(
        new Blob([Uint8Array.from(result.pdf).buffer], {
          type: 'application/pdf',
        }),
      )
      const download = document.createElement('a')
      download.href = url
      download.download = `${file.name.replace(/\.pdf$/i, '')}-${result.pdfaValidation === 'passed' ? 'zugferd' : 'pdfa-ungeprueft'}.pdf`
      download.click()
      URL.revokeObjectURL(url)
      if (result.pdfaValidation !== 'passed') {
        setExportWarning(
          `${result.pdfaValidation === 'disabled' ? 'Die PDF/A-Prüfung ist in diesem Dienst deaktiviert.' : 'Die PDF/A-Prüfung wurde für diesen Export übersprungen.'} Die heruntergeladene Datei ist nicht auf PDF/A-Konformität geprüft und nicht als ZUGFeRD-konform nachgewiesen, auch wenn ihre Metadaten etwas anderes ausweisen.`,
        )
      }
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Der ZUGFeRD-Export ist fehlgeschlagen.',
      )
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="h-dvh overflow-hidden bg-stone-100 text-stone-950">
      <header className="border-b border-stone-300 bg-stone-50">
        <div className="flex h-12 items-center justify-between px-4">
          <h1 className="text-base font-semibold">PDF E-Rechnung</h1>
          <div className="flex items-center gap-2">
            <p
              role="status"
              className="max-w-40 text-right text-xs text-stone-700"
            >
              PDF/A-Prüfung:{' '}
              {(settings.skipPdfaValidation ?? true)
                ? 'wird übersprungen'
                : 'angefordert'}
            </p>
            <SettingsDialog settings={settings} onSave={updateSettings} />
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
                      exportGeneration.current += 1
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
            {exportWarning && (
              <p
                role="alert"
                className="mb-2 border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-stone-950"
              >
                {exportWarning}
              </p>
            )}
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
                            onChange={setDraft}
                            onUpdate={(update) => {
                              exportGeneration.current += 1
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
                            viewerController={viewerRef.current}
                            canGenerate={Boolean(verifiedInvoice)}
                            generating={exporting}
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
        {error && file && (
          <p className="mt-3 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
      </main>
    </div>
  )
}
