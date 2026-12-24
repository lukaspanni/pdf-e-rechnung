// @vitest-environment node
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import { mapPdfTextPage } from './pdf-text'

/** Synthetic, positioned PDF generated in memory. */
function paymentPdf(): Uint8Array {
  const cells: Array<[string, number, number]> = [
    ['innerhalb 10 Tagen', 20, 700],
    ['2 % Skonto Skontobetrag:', 150, 700],
    ['2', 260, 700],
    [',', 290, 700],
    ['38 EUR', 320, 700],
    ['Zahlbetrag mit Skonto: 116,62 EUR', 430, 700],
    ['30 Tage netto', 20, 685],
    ['Zahlbetrag ohne Skonto: 119,00 EUR', 250, 685],
  ]
  const stream = cells
    .map(([text, x, y]) => `BT /F1 10 Tf 1 0 0 1 ${x} ${y} Tm (${text}) Tj ET`)
    .join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, index) => {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join(
      '',
    )}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new TextEncoder().encode(pdf)
}

describe('PDF.js payment extraction', () => {
  it('retains both rows and split monetary source fragments', async () => {
    const task = getDocument({ data: paymentPdf() })
    try {
      const pdf = await task.promise
      const page = await pdf.getPage(1)
      const content = await page.getTextContent()
      const document = { pages: [mapPdfTextPage(1, content)] }
      const result = await runInvoiceExtraction(document)
      const conditions = result.draft!.payment.conditions!
      expect(conditions.discountAmountMinor?.value).toBe(238)
      expect(
        conditions.discountAmountMinor?.source?.sourceItemIds.length,
      ).toBeGreaterThan(1)
      expect(conditions.discountedPayableAmountMinor?.value).toBe(11662)
      expect(conditions.netPayableAmountMinor?.value).toBe(11900)
      expect(result.draft!.payment.terms.value).toContain('30 Tage netto')
      expect(result.draft!.dueDate.value).toBeUndefined()
    } finally {
      await task.destroy()
    }
  })
})
