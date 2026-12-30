import { FileUp, LoaderCircle, Upload } from 'lucide-react'
import { createFileRoute } from '@tanstack/react-router'
import { LocalDraftControls } from './-local-draft-controls'
import { useReviewSession } from './-use-review-session'
import type { DragEvent } from 'react'
import type { EInvoiceGenerator } from '@/lib/einvoice-generator'
import type { PdfaCapability } from '@/lib/pdfa-capability'
import { readPdfaCapability } from '@/lib/pdfa-capability'
import { InvoiceEditor } from '@/components/invoice-editor'
import { PdfViewer } from '@/components/pdf-viewer'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { SettingsDialog } from '@/components/settings-dialog'
import { Onboarding } from '@/components/onboarding'
import { eInvoiceGenerator } from '@/lib/configured-einvoice-generator'
import { useRecipientDirectory } from '@/lib/use-recipient-directory'
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable'

export const Route = createFileRoute('/')({ component: Home })

export function Home({
  generator = eInvoiceGenerator,
  loadCapability = readPdfaCapability,
}: {
  generator?: EInvoiceGenerator
  loadCapability?: () => Promise<PdfaCapability>
} = {}) {
  const {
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
  } = useReviewSession({ generator, loadCapability })
  const directoryState = useRecipientDirectory()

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
              onBeginEdit={beginSettingsEdit}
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
                    onClick={() => retryExtraction(true)}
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
              isCurrent={isCurrentRecovery}
              onRestore={restoreDraft}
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
                    onClick={retryViewer}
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
                            onChange={changeDraft}
                            onUpdate={updateDraft}
                            sellerProfile={settings.sellerProfile ?? {}}
                            onSaveSellerProfile={saveSellerProfile}
                            recipientDirectory={{
                              ...directoryState,
                              detectedBuyer,
                              onAdd: directoryState.add,
                              onDelete: directoryState.remove,
                              onImportLegacy: directoryState.importLegacy,
                            }}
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
                                  onClick={() => retryExtraction()}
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
