import { invoke } from '@tauri-apps/api/core'
import {
  EInvoiceGenerationError,
  throwGenerationError,
} from './http-einvoice-generator'
import type { EInvoiceGenerator } from './einvoice-generator'

const unavailable =
  'Der lokale Rechnungsdienst ist nicht verfügbar. Bitte starten Sie die Desktop-App neu und versuchen Sie es erneut.'

export function createDesktopEInvoiceGenerator(): EInvoiceGenerator {
  return {
    async generate(pdf, invoice) {
      let raw: unknown
      try {
        raw = await invoke<unknown>('generate_einvoice', {
          pdf: Array.from(pdf),
          invoice: JSON.stringify(invoice),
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
        await throwGenerationError(
          new Response(bytes.slice(2), { status: 400 }),
        )
      }
      if (
        bytes.length < 7 ||
        bytes[2] !== 0x25 ||
        bytes[3] !== 0x50 ||
        bytes[4] !== 0x44 ||
        bytes[5] !== 0x46 ||
        bytes[6] !== 0x2d
      ) {
        throw new EInvoiceGenerationError(unavailable, 'DESKTOP_UNAVAILABLE')
      }
      return bytes.slice(2)
    },
  }
}
