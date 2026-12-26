import { generateEInvoiceRequestSchema } from '@app/api-contract'
import { assertSourcePdfIdentity } from '@app/invoice-core'
import {
  ZugferdRepresentationError,
  ZugferdValidationError,
  createZugferdXml,
  extractZugferdXml,
  generateZugferdPdf,
  validateZugferdXml,
} from '@app/zugferd-adapter'
import type {
  EInvoiceErrorCode,
  GenerateEInvoiceRequest,
  GenerateEInvoiceResult,
} from '@app/api-contract'

export interface Logger {
  info: (message: string, context?: Record<string, unknown>) => void
  error: (message: string, context?: Record<string, unknown>) => void
}

export type PdfaValidationResult =
  | { kind: 'compliant' }
  | { kind: 'noncompliant'; clauses: Array<string> }
  | { kind: 'unavailable' }

export type PdfaValidator = (pdf: Uint8Array) => Promise<PdfaValidationResult>

function normalizePdfaResult(value: unknown): PdfaValidationResult {
  if (!value || typeof value !== 'object' || !('kind' in value))
    return { kind: 'unavailable' }
  if (value.kind === 'compliant') return { kind: 'compliant' }
  if (
    value.kind === 'noncompliant' &&
    'clauses' in value &&
    Array.isArray(value.clauses) &&
    value.clauses.every((clause: unknown) => typeof clause === 'string')
  )
    return { kind: 'noncompliant', clauses: value.clauses }
  return { kind: 'unavailable' }
}

export class EInvoiceServiceError extends Error {
  constructor(
    readonly code: EInvoiceErrorCode,
    message: string,
    readonly details?: Array<string>,
  ) {
    super(message)
    this.name = 'EInvoiceServiceError'
  }
}

export async function generateEInvoice(
  request: GenerateEInvoiceRequest,
  logger: Logger,
  now: () => Date = () => new Date(),
  validatePdfa: PdfaValidator | null = () =>
    Promise.resolve({ kind: 'unavailable' }),
): Promise<GenerateEInvoiceResult> {
  const parsed = generateEInvoiceRequestSchema.safeParse(request)
  if (!parsed.success) {
    throw new EInvoiceServiceError(
      'INVALID_REQUEST',
      'The invoice generation request is invalid.',
      parsed.error.issues.map(
        (issue) => `${issue.path.join('.')}: ${issue.message}`,
      ),
    )
  }

  // Keep the checked bytes stable across asynchronous validation and generation.
  const sourcePdf = Uint8Array.from(parsed.data.pdf)
  try {
    await assertSourcePdfIdentity(sourcePdf, parsed.data.invoice)
  } catch {
    throw new EInvoiceServiceError(
      'INVALID_INVOICE',
      'Die PDF stimmt nicht mit der geprüften Quelldatei überein oder ihre Identität ist nicht verfügbar. PDF erneut öffnen und prüfen.',
    )
  }
  const startedAt = now()
  // Keep invoice identifiers out of operational logs.
  logger.info('Generating EN 16931 e-invoice')

  try {
    const pdf = await generateZugferdPdf(sourcePdf, parsed.data.invoice)
    const xml = await extractZugferdXml(pdf)
    const validation = await validateZugferdXml(xml)
    if (!validation.valid) {
      throw new EInvoiceServiceError(
        'VALIDATION_FAILED',
        'Generated invoice failed EN 16931 validation.',
        validation.errors,
      )
    }
    // Compare the entire embedded XML with the deterministic serialization, not
    // raw substring matches (which fail for escaped text and miss wrong paths).
    if (xml !== (await createZugferdXml(parsed.data.invoice))) {
      throw new EInvoiceServiceError(
        'VALIDATION_FAILED',
        'Generated invoice values did not survive the PDF round trip.',
      )
    }
    let pdfa: PdfaValidationResult | undefined
    if (validatePdfa && !parsed.data.skipPdfaValidation) {
      try {
        pdfa = normalizePdfaResult(await validatePdfa(pdf))
      } catch {
        pdfa = { kind: 'unavailable' }
      }
    }
    if (pdfa?.kind === 'unavailable') {
      throw new EInvoiceServiceError(
        'PDFA_VALIDATION_UNAVAILABLE',
        'Die PDF/A-3b-Prüfung ist nicht verfügbar. Die Rechnung wurde nicht exportiert.',
      )
    }
    if (pdfa?.kind === 'noncompliant') {
      throw new EInvoiceServiceError(
        'VALIDATION_FAILED',
        'Die erzeugte Rechnung ist nicht PDF/A-3b-konform. Bitte verwenden Sie eine geeignete PDF/A-Vorlage.',
        pdfa.clauses.map((clause) => `PDF/A-3b: ${clause}`),
      )
    }
    logger.info('Generated EN 16931 e-invoice', {
      durationMs: now().getTime() - startedAt.getTime(),
      pdfaValidation: !validatePdfa
        ? 'disabled'
        : parsed.data.skipPdfaValidation
          ? 'skipped-by-request'
          : 'passed',
    })
    return {
      pdf,
      profile: 'EN16931',
      pdfaValidation: !validatePdfa
        ? 'disabled'
        : parsed.data.skipPdfaValidation
          ? 'skipped'
          : 'passed',
    }
  } catch (error) {
    if (error instanceof EInvoiceServiceError) throw error
    if (error instanceof ZugferdValidationError) {
      throw new EInvoiceServiceError(
        'VALIDATION_FAILED',
        'Invoice XML failed EN 16931 validation.',
        error.errors,
      )
    }
    if (error instanceof ZugferdRepresentationError)
      throw new EInvoiceServiceError('VALIDATION_FAILED', error.message)
    // Third-party error messages can contain invoice or PDF content.
    logger.error('E-invoice generation failed', {
      diagnostic: 'Unexpected generation error',
    })
    throw new EInvoiceServiceError(
      'GENERATION_FAILED',
      'Invoice generation failed.',
    )
  }
}
