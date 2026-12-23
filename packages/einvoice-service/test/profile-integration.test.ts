import { readFile } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import { extractZugferdXml, validateZugferdXml } from '@app/zugferd-adapter'
import { reviewSyntheticPdf, reviewedSyntheticPayload } from '../../invoice-core/test/reviewed-payload-fixture'
import { reviewedProfileInvoice } from '../../invoice-core/test/reviewed-profile-fixture'
import { generateEInvoice } from '../src/index'

describe('reviewed profile at the generation boundary', () => {
  it('round-trips the reviewed synthetic seller and account through the service', async () => {
    const pdf = new Uint8Array(
      await readFile(
        new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
      ),
    )
    const logger = { info: vi.fn(), error: vi.fn() }
    const result = await generateEInvoice(
      { pdf, invoice: reviewedProfileInvoice() },
      logger,
      () => new Date('2026-01-01T00:00:00Z'),
      () => Promise.resolve({ kind: 'compliant' }),
    )
    const xml = await extractZugferdXml(result.pdf)
    expect((await validateZugferdXml(xml)).valid).toBe(true)
    expect(xml).toContain('<ram:Name>Musterberatung GmbH</ram:Name>')
    expect(xml).toContain('<ram:IBANID>DE89370400440532013000</ram:IBANID>')
    expect(xml).toContain('<ram:BICID>COBADEFFXXX</ram:BICID>')
    expect(xml).not.toContain('settings-profile')
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain(
      'DE89370400440532013000',
    )
  }, 30_000)

  it('round-trips an invoice number requiring XML escaping', async () => {
    const pdf = new Uint8Array(
      await readFile(
        new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
      ),
    )
    const invoice = reviewedSyntheticPayload(
      {
        ...reviewedProfileInvoice(),
        number: 'INV-1 & 2',
      },
      35700,
    )
    const result = await generateEInvoice(
      { pdf, invoice },
      { info: () => {}, error: () => {} },
      undefined,
      () => Promise.resolve({ kind: 'compliant' }),
    )
    const xml = await extractZugferdXml(result.pdf)
    expect(xml).toContain('INV-1 &amp; 2')
  }, 30_000)

  it('reports unsupported monetary precision as an actionable validation error', async () => {
    const net = 7100000000000001
    const base = reviewedProfileInvoice()
    const invoice = reviewedSyntheticPayload(
      {
        ...base,
        lines: [
          {
            ...base.lines[0],
            quantity: net,
            unitPriceMinor: 1,
            netAmountMinor: net,
            vatCategory: 'Z',
            vatRateBasisPoints: 0,
          },
        ],
        vatBreakdown: [
          {
            vatCategory: 'Z',
            rateBasisPoints: 0,
            taxableAmountMinor: net,
            taxAmountMinor: 0,
          },
        ],
        netTotalMinor: net,
        taxTotalMinor: 0,
        grossTotalMinor: net,
      },
      net,
      true,
    )
    const pdf = new Uint8Array([37, 80, 68, 70, 45])
    const reviewed = await reviewSyntheticPdf(invoice, pdf)
    await expect(
      generateEInvoice(
        { pdf, invoice: reviewed },
        { info: () => {}, error: () => {} },
      ),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: expect.stringMatching(/nicht exakt.*prüfen/),
    })
  })
})
