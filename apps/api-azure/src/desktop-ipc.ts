import { handleGenerateEInvoiceForm } from './http/generate-einvoice-endpoint'
import { maxUploadBytes, uploadTooLargeResponse } from './http/upload-limit'
import type { Logger } from '@app/einvoice-service'

const maxInvoiceBytes = 2 * 1024 * 1024
const logger: Logger = {
  info() {},
  error() {
    // Keep diagnostics off stdout, which is reserved for the private protocol.
    console.error('Desktop invoice generation failed')
  },
}

/** One request per process; stdin/stdout are private pipes owned by Tauri. */
export async function serveDesktopIpc(): Promise<void> {
  process.stdout.write('EINV1\n')
  try {
    const chunks: Array<Buffer> = []
    let size = 0
    for await (const chunk of process.stdin) {
      const bytes = Buffer.from(chunk)
      size += bytes.length
      if (size > 8 + maxInvoiceBytes + maxUploadBytes) {
        writeResponse(413, JSON.stringify(uploadTooLargeResponse))
        return
      }
      chunks.push(bytes)
    }
    const input = Buffer.concat(chunks)
    if (input.length < 8) throw new Error('Invalid request')
    const invoiceLength = input.readUInt32BE(0)
    const pdfLength = input.readUInt32BE(4)
    if (
      invoiceLength > maxInvoiceBytes ||
      pdfLength > maxUploadBytes ||
      input.length !== 8 + invoiceLength + pdfLength
    ) {
      throw new Error('Invalid request')
    }
    const form = new FormData()
    form.set('invoice', input.subarray(8, 8 + invoiceLength).toString('utf8'))
    form.set(
      'pdf',
      new Blob([input.subarray(8 + invoiceLength)], {
        type: 'application/pdf',
      }),
      'invoice.pdf',
    )
    const result = await handleGenerateEInvoiceForm(
      form,
      logger,
      undefined,
      process.env['EINVOICE_PDFA_ENABLED'] === 'true' ? undefined : null,
    )
    writeResponse(result.status, result.body)
  } catch {
    writeResponse(
      400,
      JSON.stringify({
        error: { code: 'INVALID_REQUEST', message: 'Invalid desktop request.' },
      }),
    )
  }
}

function writeResponse(status: number, body: Uint8Array | string): void {
  const header = Buffer.alloc(2)
  header.writeUInt16BE(status)
  process.stdout.write(header)
  process.stdout.write(body)
}
