import type { VerifiedInvoice } from '@app/invoice-core'
import type {
  EInvoiceGenerator,
  PdfaValidationStatus,
} from './einvoice-generator'

export type EInvoiceGenerationErrorKind = 'transport' | 'http' | 'protocol'

type EInvoiceGenerationErrorContext =
  | { kind: 'transport' }
  | { kind: 'http'; status: number }
  | { kind: 'protocol'; status?: number }

export class EInvoiceGenerationError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    context: EInvoiceGenerationErrorContext = { kind: 'protocol' },
  ) {
    super(message)
    this.name = 'EInvoiceGenerationError'
    this.kind = context.kind
    this.status =
      context.kind === 'http' || context.kind === 'protocol'
        ? context.status
        : undefined
  }

  readonly kind: EInvoiceGenerationErrorKind
  readonly status: number | undefined
}

const maxErrorBodyBytes = 16 * 1024
const maxErrorMessageLength = 500
const maxErrorDetailLength = 200
const maxErrorDetailCount = 5
const maxParsedServerErrorLength =
  maxErrorMessageLength +
  1 +
  maxErrorDetailCount * maxErrorDetailLength +
  (maxErrorDetailCount - 1) * 2
const validationErrorContext =
  'Der Rechnungsdienst hat die Rechnung wegen eines Validierungsfehlers (HTTP 422) abgelehnt. Es wurde keine Datei heruntergeladen. Prüfen Sie die Rechnungsdaten und die PDF/A-Vorlage.'

export function ensureValidationErrorContext(message: string): string {
  if (message.startsWith(validationErrorContext)) return message
  const details = message.trim().slice(0, maxParsedServerErrorLength)
  return details
    ? `${validationErrorContext} Details vom Dienst: ${details}`
    : `${validationErrorContext} Der Dienst hat keine lesbaren Validierungsdetails zurückgegeben.`
}

type BoundedBody = { text: string; truncated: boolean }

async function readBoundedBody(response: Response): Promise<BoundedBody> {
  const reader = response.body?.getReader()
  if (!reader) return { text: '', truncated: false }

  const chunks: Array<Uint8Array> = []
  let byteLength = 0
  let truncated = false
  let done = false
  try {
    while (!done) {
      const result = await reader.read()
      if (result.done) {
        done = true
        continue
      }
      const { value } = result

      const remaining = maxErrorBodyBytes - byteLength
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining))
        byteLength = maxErrorBodyBytes
        truncated = true
        await reader.cancel()
        done = true
        continue
      }

      chunks.push(value)
      byteLength += value.byteLength
      if (byteLength === maxErrorBodyBytes) {
        truncated = true
        await reader.cancel()
        done = true
      }
    }
  } finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(byteLength)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { text: new TextDecoder().decode(bytes), truncated }
}

function fallbackHttpMessage(status: number, localProxy: boolean): string {
  if (status === 422)
    return `${validationErrorContext} Der Dienst hat keine lesbaren Validierungsdetails zurückgegeben.`
  if (status === 503)
    return 'Der Rechnungsdienst ist derzeit nicht verfügbar (HTTP 503). Es wurde keine Datei heruntergeladen. Bitte versuchen Sie es später erneut.'
  if (localProxy)
    return `Der Rechnungsdienst antwortete mit HTTP ${status}, aber ohne lesbare Fehlerdetails. Es wurde keine Datei heruntergeladen. Starten Sie den lokalen Dienst bei Bedarf mit pnpm dev:api und prüfen Sie das Terminal des Entwicklungsservers.`
  return `Der Rechnungsdienst antwortete mit HTTP ${status}, aber ohne lesbare Fehlerdetails. Es wurde keine Datei heruntergeladen. Bitte prüfen Sie den Dienststatus und versuchen Sie es erneut.`
}

function errorText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, maxLength) : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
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

export async function throwGenerationError(
  response: Response,
  localProxy = false,
): Promise<never> {
  let message: string | undefined
  let code: string | undefined
  try {
    const body = await readBoundedBody(response)
    if (!body.truncated && body.text) {
      const value: unknown = JSON.parse(body.text)
      if (isRecord(value) && isRecord(value['error'])) {
        const error = value['error']
        message = errorText(error['message'], maxErrorMessageLength)
        code = errorText(error['code'], 80)
        if (Array.isArray(error['details'])) {
          const details = error['details']
            .map((detail) => errorText(detail, maxErrorDetailLength))
            .filter((detail): detail is string => detail !== undefined)
            .slice(0, maxErrorDetailCount)
          if (details.length) {
            const detailText = details.join('; ')
            message = message ? `${message} ${detailText}` : detailText
          }
        }
      }
    }
  } catch {
    // Error responses can be empty, non-JSON, malformed, or unreadable.
  }
  if (response.status === 422) {
    message = message
      ? ensureValidationErrorContext(message)
      : fallbackHttpMessage(response.status, localProxy)
  }
  throw new EInvoiceGenerationError(
    message ?? fallbackHttpMessage(response.status, localProxy),
    code,
    { kind: 'http', status: response.status },
  )
}

export function createHttpEInvoiceGenerator(
  baseUrl = import.meta.env['VITE_EINVOICE_API_BASE_URL'] ?? '',
  fetcher: typeof fetch = fetch,
  isDevelopment = import.meta.env.DEV,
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
      const normalizedBaseUrl = baseUrl.replace(/\/$/, '')
      const endpoint = `${normalizedBaseUrl}/api/einvoices/generate`
      const localProxy = isDevelopment && normalizedBaseUrl === ''
      let response: Response
      try {
        response = await fetcher(endpoint, { method: 'POST', body: form })
      } catch {
        const message = localProxy
          ? 'Keine Antwort vom Rechnungsdienst. Prüfen Sie Ihre Verbindung und starten Sie den lokalen Dienst mit pnpm dev:api. Prüfen Sie außerdem das Terminal des Entwicklungsservers.'
          : 'Keine Antwort vom Rechnungsdienst. Prüfen Sie Ihre Verbindung und ob der Dienst erreichbar ist.'
        throw new EInvoiceGenerationError(message, undefined, {
          kind: 'transport',
        })
      }
      if (!response.ok) {
        await throwGenerationError(response, localProxy)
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
