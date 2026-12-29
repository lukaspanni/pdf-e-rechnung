import { spawn } from 'node:child_process'
import { mkdtemp, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { reviewSyntheticPdf } from '../../../packages/invoice-core/test/reviewed-payload-fixture'
import { reviewedProfileInvoice } from '../../../packages/invoice-core/test/reviewed-profile-fixture'

const entry = fileURLToPath(
  new URL('../src/start-local-server.ts', import.meta.url),
)

function request(invoice: string, pdf: Uint8Array): Buffer {
  const json = Buffer.from(invoice)
  const header = Buffer.alloc(8)
  header.writeUInt32BE(json.length)
  header.writeUInt32BE(pdf.length, 4)
  return Buffer.concat([header, json, pdf])
}

function runSidecar(
  input: Buffer,
  resourceDirectory?: string,
  missingValidator = false,
  enabled?: boolean,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const executable = process.env['DESKTOP_TEST_EXECUTABLE']
    const bundle = process.env['DESKTOP_TEST_BUNDLE']
    const args = executable
      ? ['--desktop-ipc']
      : bundle
        ? [bundle, '--desktop-ipc']
        : ['--import', import.meta.resolve('tsx'), entry, '--desktop-ipc']
    const child = spawn(
      executable ?? process.env['DESKTOP_TEST_NODE'] ?? process.execPath,
      args,
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...process.env,
          EINVOICE_PDFA_ENABLED:
            enabled === undefined
              ? (process.env['EINVOICE_PDFA_ENABLED'] ?? 'true')
              : String(enabled),
          EINVOICE_DESKTOP_RESOURCE_DIR:
            resourceDirectory ?? process.env['DESKTOP_TEST_RESOURCE_DIR'],
          ...(missingValidator
            ? { EINVOICE_VERAPDF_JAR: '', EINVOICE_JAVA_EXECUTABLE: '' }
            : {}),
        },
      },
    )
    const chunks: Array<Buffer> = []
    let size = 0
    let ready = false
    child.stderr.resume()
    child.stdout.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
      size += chunk.length
      if (!ready && size >= 6) {
        ready = true
        if (Buffer.concat(chunks).subarray(0, 6).toString() !== 'EINV1\n') {
          child.kill()
          reject(new Error('Invalid readiness handshake'))
          return
        }
        child.stdin.end(input)
      }
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0 || !ready) reject(new Error('Sidecar failed'))
      else resolve(Buffer.concat(chunks).subarray(6))
    })
  })
}

describe('desktop private pipe protocol', () => {
  it('negotiates actual status without changing legacy frames', async () => {
    const source = await PDFDocument.create()
    source.addPage()
    const pdf = await source.save()
    const invoice = await reviewSyntheticPdf(reviewedProfileInvoice(), pdf)
    const envelope = (
      skipPdfaValidation: boolean,
      responseWithPdfaStatus: unknown,
    ) =>
      request(
        JSON.stringify({
          desktopExport: {
            invoice,
            skipPdfaValidation,
            responseWithPdfaStatus,
          },
        }),
        pdf,
      )
    const disabled = await runSidecar(
      envelope(false, true),
      undefined,
      true,
      false,
    )
    expect(disabled.readUInt16BE()).toBe(200)
    expect(disabled.subarray(2, 8).toString()).toBe('EINV2\n')
    expect(disabled[8]).toBe(3)
    expect(disabled.subarray(9, 14).toString()).toBe('%PDF-')
    const disabledAndSkipped = await runSidecar(
      envelope(true, true),
      undefined,
      true,
      false,
    )
    expect(disabledAndSkipped.readUInt16BE()).toBe(200)
    expect(disabledAndSkipped.subarray(2, 8).toString()).toBe('EINV2\n')
    expect(disabledAndSkipped[8]).toBe(3)
    expect(disabledAndSkipped.subarray(9, 14).toString()).toBe('%PDF-')
    const skipped = await runSidecar(
      envelope(true, true),
      undefined,
      true,
      true,
    )
    expect(skipped.readUInt16BE()).toBe(200)
    expect(skipped.subarray(2, 8).toString()).toBe('EINV2\n')
    expect(skipped[8]).toBe(2)
    expect(skipped.subarray(9, 14).toString()).toBe('%PDF-')
    const legacy = await runSidecar(
      envelope(false, false),
      undefined,
      true,
      false,
    )
    expect(legacy.readUInt16BE()).toBe(200)
    expect(legacy.subarray(2, 7).toString()).toBe('%PDF-')
    expect(
      (
        await runSidecar(envelope(false, 'true'), undefined, true, false)
      ).readUInt16BE(),
    ).toBe(400)
    expect(
      (
        await runSidecar(envelope(false, true), undefined, true, true)
      ).readUInt16BE(),
    ).toBe(503)
  }, 120_000)
  it.skipIf(process.env['EINVOICE_PDFA_ENABLED'] === 'false')(
    'requires a valid per-export opt-in through the private pipe',
    async () => {
      const source = await PDFDocument.create()
      source.addPage()
      const pdf = await source.save()
      const invoice = await reviewSyntheticPdf(reviewedProfileInvoice(), pdf)
      const envelope = (skipPdfaValidation: unknown) =>
        request(
          JSON.stringify({ desktopExport: { invoice, skipPdfaValidation } }),
          pdf,
        )
      const skipped = await runSidecar(envelope(true), undefined, true)
      expect(skipped.readUInt16BE()).toBe(200)
      expect(skipped.subarray(2, 7).toString()).toBe('%PDF-')
      expect(
        (await runSidecar(envelope(false), undefined, true)).readUInt16BE(),
      ).toBe(503)
      expect(
        (await runSidecar(envelope('true'), undefined, true)).readUInt16BE(),
      ).toBe(400)
      expect(
        (
          await runSidecar(
            request(JSON.stringify(invoice), pdf),
            undefined,
            true,
          )
        ).readUInt16BE(),
      ).toBe(503)
    },
    30_000,
  )
  it('generates PDFs in independent concurrent sidecars', async () => {
    const source = await PDFDocument.create()
    source.addPage()
    const pdf = await source.save()
    const input = request(
      JSON.stringify(await reviewSyntheticPdf(reviewedProfileInvoice(), pdf)),
      pdf,
    )
    const responses = await Promise.all([runSidecar(input), runSidecar(input)])
    for (const response of responses) {
      if (process.env['EINVOICE_PDFA_ENABLED'] === 'false') {
        expect(response.readUInt16BE()).toBe(200)
        expect(response.subarray(2, 7).toString()).toBe('%PDF-')
      } else if (
        process.env['EINVOICE_VERAPDF_JAR'] &&
        process.env['EINVOICE_JAVA_EXECUTABLE']
      ) {
        // The validator has a per-process limit; each desktop export uses its own process.
        expect(response.readUInt16BE()).toBe(200)
        expect(response.subarray(2, 7).toString()).toBe('%PDF-')
      } else {
        expect(response.readUInt16BE()).toBe(503)
        expect(JSON.parse(response.subarray(2).toString())).toMatchObject({
          error: { code: 'PDFA_VALIDATION_UNAVAILABLE' },
        })
      }
    }
  }, 30_000)

  it.skipIf(process.env['EINVOICE_PDFA_ENABLED'] === 'false')(
    'fails closed when the validator is unavailable',
    async () => {
      const source = await PDFDocument.create()
      source.addPage()
      const pdf = await source.save()
      const input = request(
        JSON.stringify(await reviewSyntheticPdf(reviewedProfileInvoice(), pdf)),
        pdf,
      )
      const response = await runSidecar(input, undefined, true)
      expect(response.readUInt16BE()).toBe(503)
      expect(JSON.parse(response.subarray(2).toString())).toMatchObject({
        error: { code: 'PDFA_VALIDATION_UNAVAILABLE' },
      })
    },
    30_000,
  )

  it.skipIf(
    process.env['EINVOICE_PDFA_ENABLED'] === 'false' ||
      !process.env['EINVOICE_VERAPDF_JAR'] ||
      !process.env['EINVOICE_JAVA_EXECUTABLE'],
  )(
    'rejects a final PDF with a non-embedded font',
    async () => {
      const source = await PDFDocument.create()
      const font = await source.embedFont(StandardFonts.Helvetica)
      source.addPage().drawText('Synthetic control', { font })
      const pdf = await source.save()
      const input = request(
        JSON.stringify(await reviewSyntheticPdf(reviewedProfileInvoice(), pdf)),
        pdf,
      )
      const response = await runSidecar(input)
      expect(response.readUInt16BE()).toBe(422)
      expect(JSON.parse(response.subarray(2).toString())).toMatchObject({
        error: { code: 'VALIDATION_FAILED' },
      })
    },
    30_000,
  )

  it('fails closed if the configured desktop schemas are missing', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'einvoice-empty-schemas-'))
    try {
      const source = await PDFDocument.create()
      source.addPage()
      const pdf = await source.save()
      const input = request(
        JSON.stringify(await reviewSyntheticPdf(reviewedProfileInvoice(), pdf)),
        pdf,
      )
      const response = await runSidecar(input, directory)
      expect(response.readUInt16BE()).toBe(500)
      expect(JSON.parse(response.subarray(2).toString())).toEqual({
        error: {
          code: 'GENERATION_FAILED',
          message: 'Invoice generation failed.',
        },
      })
    } finally {
      await rmdir(directory)
    }
  }, 30_000)

  it('returns a structured error for a malformed request', async () => {
    const response = await runSidecar(Buffer.from([0, 1, 2]))
    expect(response.readUInt16BE()).toBe(400)
    expect(JSON.parse(response.subarray(2).toString())).toMatchObject({
      error: { code: 'INVALID_REQUEST' },
    })
  }, 30_000)
})
