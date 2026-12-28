import { z } from 'zod'
import { handleGenerateEInvoiceForm } from './http/generate-einvoice-endpoint'
import { maxUploadBytes, uploadTooLargeResponse } from './http/upload-limit'
import type { Logger } from '@app/einvoice-service'

const maxInvoiceBytes = 2 * 1024 * 1024
const desktopExportSchema = z
  .object({
    invoice: z.unknown(),
    skipPdfaValidation: z.boolean(),
    responseWithPdfaStatus: z.boolean().optional(),
  })
  .strict()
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
    const invoiceJson = input.subarray(8, 8 + invoiceLength).toString('utf8')
    const payload: unknown = JSON.parse(invoiceJson)
    let responseWithPdfaStatus = false
    if (payload && typeof payload === 'object' && 'desktopExport' in payload) {
      const envelope = z
        .object({ desktopExport: desktopExportSchema })
        .strict()
        .parse(payload)
      form.set('invoice', JSON.stringify(envelope.desktopExport.invoice))
      responseWithPdfaStatus =
        envelope.desktopExport.responseWithPdfaStatus === true
      form.set(
        'skipPdfaValidation',
        String(envelope.desktopExport.skipPdfaValidation),
      )
    } else {
      // Older desktop clients send the invoice directly; never infer a skip.
      form.set('invoice', invoiceJson)
    }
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
    if (responseWithPdfaStatus && result.status === 200) {
      const validation = result.headers['x-pdfa-validation']
      const status =
        validation === 'passed'
          ? 1
          : validation === 'skipped'
            ? 2
            : validation === 'disabled'
              ? 3
              : undefined
      if (status === undefined || typeof result.body === 'string') {
        writeResponse(
          500,
          JSON.stringify({
            error: {
              code: 'GENERATION_FAILED',
              message: 'PDF/A status unavailable.',
            },
          }),
        )
      } else {
        const header = Buffer.alloc(2)
        header.writeUInt16BE(200)
        process.stdout.write(header)
        process.stdout.write(Buffer.from('EINV2\n'))
        process.stdout.write(Buffer.from([status]))
        process.stdout.write(result.body)
      }
    } else {
      // Preserve the original frame for legacy desktop clients and errors.
      writeResponse(result.status, result.body)
    }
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
