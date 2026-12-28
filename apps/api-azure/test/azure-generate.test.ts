import { readFile } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import { mockInvoice } from '../../../packages/invoice-core/src/mock-invoice'
import { reviewedSyntheticPayload } from '../../../packages/invoice-core/test/reviewed-payload-fixture'
import { handleGenerateEInvoice } from '../src/functions/generate-einvoice'

const validator = vi.hoisted(() =>
  vi.fn(() => Promise.resolve({ kind: 'unavailable' as const })),
)
vi.mock('../src/pdfa-validator', () => ({ validatePdfa: validator }))

describe('Azure generation adapter', () => {
  it('passes the explicit opt-in and keeps the default fail-closed', async () => {
    const pdf = await readFile(
      new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
    )
    const form = new FormData()
    form.set('pdf', new Blob([Uint8Array.from(pdf).buffer]), 'invoice.pdf')
    form.set(
      'invoice',
      JSON.stringify(reviewedSyntheticPayload(mockInvoice, 35700)),
    )
    const request = {
      headers: new Headers(),
      formData: () => Promise.resolve(form),
    }
    const context = { info() {}, error() {} }
    const invoke = () =>
      handleGenerateEInvoice(request as never, context as never)
    expect((await invoke()).status).toBe(503)
    form.set('skipPdfaValidation', 'true')
    const skipped = await invoke()
    expect(skipped.status).toBe(200)
    expect(skipped.headers).toMatchObject({ 'x-pdfa-validation': 'skipped' })
    expect(skipped.headers).toMatchObject({
      'access-control-expose-headers': 'x-pdfa-validation',
    })
    form.set('skipPdfaValidation', 'yes')
    expect((await invoke()).status).toBe(400)
    expect(validator).toHaveBeenCalledOnce()
  }, 30_000)
})
