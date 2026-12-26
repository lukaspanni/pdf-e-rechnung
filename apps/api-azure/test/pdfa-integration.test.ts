import { PDFDocument, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { generateEInvoice } from '@app/einvoice-service'
import {
  createZugferdXml,
  extractZugferdXml,
  validateZugferdXml,
} from '../../../packages/zugferd-adapter/src/index'
import { reviewSyntheticPdf } from '../../../packages/invoice-core/test/reviewed-payload-fixture'
import { reviewedProfileInvoice } from '../../../packages/invoice-core/test/reviewed-profile-fixture'
import { validatePdfa } from '../src/pdfa-validator'

const configured = Boolean(
  process.env['EINVOICE_VERAPDF_JAR'] &&
  process.env['EINVOICE_JAVA_EXECUTABLE'],
)
const logger = { info() {}, error() {} }

describe.skipIf(!configured)('final PDF/A-3b validation with veraPDF', () => {
  it('accepts a compliant synthetic final PDF', async () => {
    const source = await PDFDocument.create()
    source.addPage()
    const pdf = await source.save()
    const result = await generateEInvoice(
      { pdf, invoice: await reviewSyntheticPdf(reviewedProfileInvoice(), pdf) },
      logger,
      undefined,
      validatePdfa,
    )
    expect(await validatePdfa(result.pdf)).toEqual({ kind: 'compliant' })
  }, 30_000)

  it('blocks a synthetic final PDF with an unembedded font', async () => {
    const source = await PDFDocument.create()
    const font = await source.embedFont(StandardFonts.Helvetica)
    source.addPage().drawText('Synthetic control', { font })
    const pdf = await source.save()
    await expect(
      generateEInvoice(
        {
          pdf,
          invoice: await reviewSyntheticPdf(reviewedProfileInvoice(), pdf),
        },
        logger,
        undefined,
        validatePdfa,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  }, 30_000)

  it('only exports a noncompliant PDF when explicitly requested, retaining invoice and XML checks', async () => {
    const source = await PDFDocument.create()
    const font = await source.embedFont(StandardFonts.Helvetica)
    source.addPage().drawText('Synthetic control', { font })
    const pdf = await source.save()
    const invoice = await reviewSyntheticPdf(reviewedProfileInvoice(), pdf)

    await expect(
      generateEInvoice({ pdf, invoice }, logger, undefined, validatePdfa),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: expect.stringContaining('nicht PDF/A-3b-konform'),
    })

    const result = await generateEInvoice(
      { pdf, invoice, skipPdfaValidation: true },
      logger,
      undefined,
      validatePdfa,
    )
    expect(result.pdfaValidation).toBe('skipped')
    expect(await validatePdfa(result.pdf)).toMatchObject({
      kind: 'noncompliant',
      clauses: expect.arrayContaining([expect.any(String)]),
    })
    const xml = await extractZugferdXml(result.pdf)
    expect(await validateZugferdXml(xml)).toMatchObject({ valid: true })
    expect(xml).toBe(await createZugferdXml(invoice))

    await expect(
      generateEInvoice(
        { pdf, invoice: { ...invoice, number: '' }, skipPdfaValidation: true },
        logger,
        undefined,
        validatePdfa,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
    const unrepresentableInvoice = await reviewSyntheticPdf(
      {
        ...invoice,
        lines: [
          ...invoice.lines,
          {
            description: 'Synthetic small quantity',
            quantity: 1e-7,
            unitCode: 'C62',
            unitPriceMinor: 0,
            netAmountMinor: 0,
            vatCategory: 'S',
            vatRateBasisPoints: 1900,
          },
        ],
      },
      pdf,
    )
    await expect(
      generateEInvoice(
        { pdf, invoice: unrepresentableInvoice, skipPdfaValidation: true },
        logger,
        undefined,
        validatePdfa,
      ),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: expect.stringContaining('nicht exakt im XML dargestellt'),
    })
    const differentPdf = Uint8Array.from(pdf)
    const lastByte = differentPdf.at(-1)
    if (lastByte === undefined) throw new Error('Empty synthetic PDF')
    differentPdf[differentPdf.length - 1] = lastByte ^ 1
    await expect(
      generateEInvoice(
        { pdf: differentPdf, invoice, skipPdfaValidation: true },
        logger,
        undefined,
        validatePdfa,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INVOICE' })
  }, 60_000)
})
