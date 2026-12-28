import { invoke } from '@tauri-apps/api/core'
import {
  EInvoiceGenerationError,
  parsePdfaValidationStatus,
  throwGenerationError,
} from './http-einvoice-generator'
import type { EInvoiceGenerator } from './einvoice-generator'

const unavailable =
  'Der lokale Rechnungsdienst ist nicht verfügbar. Bitte starten Sie die Desktop-App neu und versuchen Sie es erneut.'

export function createDesktopEInvoiceGenerator(): EInvoiceGenerator {
  return {
    async generate(pdf, invoice, options) {
      let raw: unknown
      try {
        raw = await invoke<unknown>('generate_einvoice', {
          pdf: Array.from(pdf),
          invoice: JSON.stringify({
            desktopExport: {
              invoice,
              skipPdfaValidation: options?.skipPdfaValidation === true,
              responseWithPdfaStatus: true,
            },
          }),
        })
      } catch (error) {
        throw new EInvoiceGenerationError(
          typeof error === 'string' ? error : unavailable,
          'DESKTOP_UNAVAILABLE',
        )
      }
      if (
        !Array.isArray(raw) ||
        !raw.every(
          (byte: unknown) =>
            typeof byte === 'number' &&
            Number.isInteger(byte) &&
            byte >= 0 &&
            byte <= 255,
        )
      ) {
        throw new EInvoiceGenerationError(unavailable, 'DESKTOP_UNAVAILABLE')
      }
      const bytes = Uint8Array.from(raw)
      if (bytes.length < 2)
        throw new EInvoiceGenerationError(unavailable, 'DESKTOP_UNAVAILABLE')
      const status = new DataView(bytes.buffer).getUint16(0)
      if (status !== 200) {
        if (status < 200 || status > 599)
          throw new EInvoiceGenerationError(unavailable, 'DESKTOP_UNAVAILABLE')
        const body = bytes.slice(2)
        const responseBody =
          status === 204 || status === 205 || status === 304 ? null : body
        await throwGenerationError(new Response(responseBody, { status }))
      }
      // EINV2 + one status byte is only emitted when explicitly requested.
      if (
        bytes.length < 14 ||
        new TextDecoder().decode(bytes.slice(2, 8)) !== 'EINV2\n'
      ) {
        throw new EInvoiceGenerationError(unavailable, 'DESKTOP_UNAVAILABLE')
      }
      const pdfaValidation = parsePdfaValidationStatus(
        bytes[8] === 1
          ? 'passed'
          : bytes[8] === 2
            ? 'skipped'
            : bytes[8] === 3
              ? 'disabled'
              : undefined,
        options?.skipPdfaValidation === true,
      )
      const resultPdf = bytes.slice(9)
      if (new TextDecoder().decode(resultPdf.slice(0, 5)) !== '%PDF-')
        throw new EInvoiceGenerationError(unavailable, 'DESKTOP_UNAVAILABLE')
      return { pdf: resultPdf, pdfaValidation }
    },
  }
}
