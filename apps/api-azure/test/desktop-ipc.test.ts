import { spawn } from 'node:child_process'
import { mkdtemp, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { mockInvoice } from '../../../packages/invoice-core/src/mock-invoice'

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
          EINVOICE_DESKTOP_RESOURCE_DIR:
            resourceDirectory ?? process.env['DESKTOP_TEST_RESOURCE_DIR'],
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
  it('generates PDFs in independent concurrent sidecars', async () => {
    const source = await PDFDocument.create()
    source.addPage()
    const pdf = await source.save()
    const input = request(JSON.stringify(mockInvoice), pdf)
    const responses = await Promise.all([runSidecar(input), runSidecar(input)])
    for (const response of responses) {
      expect(response.readUInt16BE()).toBe(200)
      expect(response.subarray(2, 7).toString()).toBe('%PDF-')
    }
  }, 30_000)

  it('fails closed if the configured desktop schemas are missing', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'einvoice-empty-schemas-'))
    try {
      const source = await PDFDocument.create()
      source.addPage()
      const input = request(JSON.stringify(mockInvoice), await source.save())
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
