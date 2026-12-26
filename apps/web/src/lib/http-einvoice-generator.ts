import type { VerifiedInvoice } from '@app/invoice-core'
import type {
  EInvoiceGenerator,
  PdfaValidationStatus,
} from './einvoice-generator'

export class EInvoiceGenerationError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message)
    this.name = 'EInvoiceGenerationError'
  }
}

export function parsePdfaValidationStatus(
  value: unknown,
  skipRequested: boolean,
): PdfaValidationStatus {
  if (
    value === 'passed' ||
    value === 'disabled' ||
    (value === 'skipped' && skipRequested)
  )
    return value
  throw new EInvoiceGenerationError(
    'Der PDF/A-Prüfstatus konnte nicht zuverlässig ermittelt werden. Die Datei wurde nicht heruntergeladen. Bitte Dienst und App aktualisieren.',
    'PDFA_STATUS_UNAVAILABLE',
  )
}

export async function throwGenerationError(response: Response): Promise<never> {
  let message = 'Die ZUGFeRD-Rechnung konnte nicht erstellt werden.'
  let code: string | undefined
  try {
    const body: unknown = await response.json()
    if (body && typeof body === 'object' && 'error' in body) {
      const error = body.error
      if (error && typeof error === 'object') {
        if ('message' in error && typeof error.message === 'string')
          message = error.message
        if ('code' in error && typeof error.code === 'string') code = error.code
        if ('details' in error && Array.isArray(error.details)) {
          const details = error.details
            .filter(
              (detail: unknown): detail is string => typeof detail === 'string',
            )
            .slice(0, 5)
            .map((detail: string) => detail.slice(0, 200))
          if (details.length) message += ` ${details.join('; ')}`
        }
      }
    }
  } catch {
    // Keep the user-facing fallback if the server response isn't JSON.
  }
  throw new EInvoiceGenerationError(message, code)
}

export function createHttpEInvoiceGenerator(
  baseUrl = import.meta.env['VITE_EINVOICE_API_BASE_URL'] ?? '',
  fetcher: typeof fetch = fetch,
): EInvoiceGenerator {
  return {
    async generate(pdf: Uint8Array, invoice: VerifiedInvoice, options) {
      const form = new FormData()
      form.append(
        'pdf',
        new Blob([Uint8Array.from(pdf).buffer], { type: 'application/pdf' }),
        'invoice.pdf',
      )
      form.append('invoice', JSON.stringify(invoice))
      if (options?.skipPdfaValidation === true)
        form.append('skipPdfaValidation', 'true')
      const endpoint = `${baseUrl.replace(/\/$/, '')}/api/einvoices/generate`
      const response = await fetcher(endpoint, { method: 'POST', body: form })
      if (!response.ok) {
        await throwGenerationError(response)
      }
      const pdfaValidation = parsePdfaValidationStatus(
        response.headers.get('x-pdfa-validation'),
        options?.skipPdfaValidation === true,
      )
      return {
        pdf: new Uint8Array(await response.arrayBuffer()),
        pdfaValidation,
      }
    },
  }
}
