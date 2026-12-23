import { PDFDocument, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { generateEInvoice } from '@app/einvoice-service'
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
    const result = await generateEInvoice(
      { pdf: await source.save(), invoice: reviewedProfileInvoice() },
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
    await expect(
      generateEInvoice(
        {
          pdf: await source.save(),
          invoice: reviewedProfileInvoice(),
        },
        logger,
        undefined,
        validatePdfa,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  }, 30_000)
})
