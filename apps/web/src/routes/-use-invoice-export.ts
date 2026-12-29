import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { effectiveInvoiceLines, verifyInvoiceDraft } from '@app/invoice-core'
import type { InvoiceDraft, VerifiedInvoice } from '@app/invoice-core'
import type { EInvoiceGenerator } from '@/lib/einvoice-generator'
import type { PdfaCapability } from '@/lib/pdfa-capability'
import type { InvoiceExportAlert } from '@/components/invoice-editor-review'
import { effectiveSkipPdfaValidation } from '@/lib/pdfa-capability'
import {
  EInvoiceGenerationError,
  ensureValidationErrorContext,
} from '@/lib/http-einvoice-generator'

const exportErrorToastId = 'export-generation-error'

function reviewComplete(value: unknown): boolean {
  if (!value || typeof value !== 'object') return true
  if ('status' in value) {
    const status = value['status']
    return (
      !(
      typeof status === 'string' &&
        ['extracted', 'uncertain', 'profile-suggested'].includes(status)
      ) &&
      !('competingEvidence' in value && value['competingEvidence']) &&
      !('reviewRequired' in value && value['reviewRequired'])
    )
  }
  return Object.values(value).every(reviewComplete)
}

export function useInvoiceExport({
  draft,
  file,
  extracting,
  extractionError,
  generator,
  pdfaCapability,
  skipPdfaValidation,
  onExportStart,
}: {
  draft: InvoiceDraft | null
  file: File | null
  extracting: boolean
  extractionError: boolean
  generator: EInvoiceGenerator
  pdfaCapability: PdfaCapability
  skipPdfaValidation: boolean | undefined
  onExportStart: () => void
}) {
  const [exporting, setExporting] = useState(false)
  const [exportAlert, setExportAlert] = useState<InvoiceExportAlert | null>(
    null,
  )
  const exportGeneration = useRef(0)
  let verifiedInvoice: VerifiedInvoice | null = null

  if (draft) {
    try {
      verifiedInvoice = verifyInvoiceDraft(draft)
    } catch {
      verifiedInvoice = null
    }
  }
  if (extracting || extractionError) verifiedInvoice = null
  if (
    verifiedInvoice &&
    draft &&
    !reviewComplete({ ...draft, lines: effectiveInvoiceLines(draft) })
  )
    verifiedInvoice = null

  const invalidateExport = useCallback(() => {
    exportGeneration.current += 1
    setExporting(false)
    setExportAlert(null)
    toast.dismiss(exportErrorToastId)
  }, [])

  useEffect(
    () => () => {
      exportGeneration.current += 1
      toast.dismiss(exportErrorToastId)
    },
    [],
  )

  async function generateZugferd() {
    if (!file || !verifiedInvoice) return
    const activeFile = file
    const activeInvoice = verifiedInvoice
    const generation = ++exportGeneration.current
    const skipValidation = effectiveSkipPdfaValidation(
      pdfaCapability,
      skipPdfaValidation,
    )
    setExporting(true)
    setExportAlert(null)
    toast.dismiss(exportErrorToastId)
    onExportStart()
    try {
      const sourcePdf = new Uint8Array(await activeFile.arrayBuffer())
      if (generation !== exportGeneration.current) return
      const result = await generator.generate(
        sourcePdf,
        activeInvoice,
        ...(skipValidation ? [{ skipPdfaValidation: true }] : []),
      )
      if (generation !== exportGeneration.current) return
      if (!skipValidation && result.pdfaValidation !== 'passed') {
        throw new EInvoiceGenerationError(
          result.pdfaValidation === 'disabled'
            ? 'Die PDF/A-Prüfung ist in diesem Dienst deaktiviert. Die Rechnung wurde nicht heruntergeladen. Aktivieren Sie das Überspringen in den Einstellungen oder verwenden Sie einen Dienst mit aktiver PDF/A-Prüfung.'
            : 'Die PDF/A-Prüfung wurde nicht bestätigt. Die Rechnung wurde nicht heruntergeladen.',
          'PDFA_STATUS_UNAVAILABLE',
        )
      }
      const url = URL.createObjectURL(
        new Blob([Uint8Array.from(result.pdf).buffer], {
          type: 'application/pdf',
        }),
      )
      const download = document.createElement('a')
      download.href = url
      download.download = `${activeFile.name.replace(/\.pdf$/i, '')}-${result.pdfaValidation === 'passed' ? 'zugferd' : 'pdfa-ungeprueft'}.pdf`
      try {
        download.click()
      } finally {
        URL.revokeObjectURL(url)
      }
      if (result.pdfaValidation !== 'passed') {
        if (generation === exportGeneration.current)
          setExportAlert({
            kind: 'warning',
            message: `${result.pdfaValidation === 'disabled' ? 'Die PDF/A-Prüfung ist in diesem Dienst deaktiviert.' : 'Die PDF/A-Prüfung wurde für diesen Export übersprungen.'} Die heruntergeladene Datei ist nicht auf PDF/A-Konformität geprüft und nicht als ZUGFeRD-konform nachgewiesen, auch wenn ihre Metadaten etwas anderes ausweisen.`,
          })
      }
    } catch (caught) {
      if (generation === exportGeneration.current)
        toast.error(
          caught instanceof EInvoiceGenerationError
            ? caught.kind === 'http' && caught.status === 422
              ? ensureValidationErrorContext(caught.message)
              : caught.message
            : 'Der Export ist fehlgeschlagen. Prüfen Sie den Rechnungsdienst und versuchen Sie es erneut.',
          {
            id: exportErrorToastId,
            duration: Infinity,
            closeButton: true,
          },
        )
    } finally {
      if (generation === exportGeneration.current) setExporting(false)
    }
  }

  return {
    verifiedInvoice,
    exporting,
    exportAlert,
    invalidateExport,
    generateZugferd,
  }
}
