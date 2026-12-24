// @vitest-environment node
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import { mapPdfTextPage } from './pdf-text'

/** Minimal synthetic PDF, built in memory; no invoice data is written to disk. */
function syntheticPdf(
  cells: Array<[string, number, number]> = [
    ['Pos', 20, 700],
    ['Menge', 90, 700],
    ['Artikel', 160, 700],
    ['PE', 330, 700],
    ['E-Preis', 390, 700],
    ['G-Preis', 470, 700],
    ['01', 20, 670],
    ['3 Stk', 90, 670],
    ['000123', 160, 670],
    ['100', 330, 670],
    ['1,00', 390, 670],
    ['0,03', 470, 670],
    ['Invented component', 160, 656],
    ['Additional detail', 160, 642],
    ['000394', 160, 628],
    ['0012-004', 160, 614],
    ['AB-0062', 160, 600],
    ['01234.05678-90-12345', 160, 586],
    ['Additional finishing', 160, 572],
    ['Nettosumme', 160, 560],
    ['0,03', 470, 560],
  ],
  pageCount: 1 | 2 = 1,
): Uint8Array {
  const stream = cells
    .map(([text, x, y]) => `BT /F1 10 Tf 1 0 0 1 ${x} ${y} Tm (${text}) Tj ET`)
    .join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [3 0 R${pageCount === 2 ? ' 6 0 R' : ''}] /Count ${pageCount} >>`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    ...(pageCount === 2
      ? [
          '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        ]
      : []),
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

describe('PDF.js position extraction', () => {
  it('uses the full-page copy proposal for a fragmented two-page VAT section', async () => {
    const task = getDocument({
      data: syntheticPdf(
        [
          ['Synthetic invoice', 20, 760],
          ['Description', 20, 720],
          ['Quantity', 140, 720],
          ['Unit price', 265, 720],
          ['Line total', 390, 720],
          ['Synthetic work', 20, 690],
          ['1', 140, 690],
          ['180,00', 265, 690],
          ['180,00', 390, 690],
          ['G e s a m t b e t r a g', 320, 500],
          ['180,00 EUR', 480, 500],
          ['zuzueglich MwSt', 150, 468],
          ['19,00', 250, 468],
          ['% aus', 285, 468],
          ['180,00', 375, 468],
          ['34,20', 495, 468],
          ['E n d b e t r a g', 325, 436],
          ['214,20 EUR', 480, 436],
        ],
        2,
      ),
    })
    try {
      const pdf = await task.promise
      const pages = []
      for (let number = 1; number <= pdf.numPages; number++) {
        const page = await pdf.getPage(number)
        const viewport = page.getViewport({ scale: 1 })
        pages.push(
          mapPdfTextPage(number, await page.getTextContent(), {
            width: viewport.width,
            height: viewport.height,
          }),
        )
      }
      expect(pages).toHaveLength(2)
      expect(pages[0]!.textItems.map((item) => item.text)).toEqual(
        expect.arrayContaining(['19,00', '% aus', '180,00', '34,20']),
      )
      const { draft } = await runInvoiceExtraction({ pages })
      expect(draft!.duplicatePageProposals).toHaveLength(1)
      expect(draft!.netTotalMinor.value).toBe(18000)
      expect(draft!.taxTotalMinor).toMatchObject({
        value: 3420,
        status: 'uncertain',
      })
      expect(draft!.grossTotalMinor.value).toBe(21420)
      expect(draft!.vatBreakdown).toHaveLength(1)
      expect(
        draft!.vatBreakdown[0]!.taxAmountMinor.source?.fragments?.some(
          (source) => source.page === 2,
        ),
      ).toBe(true)
    } finally {
      await task.destroy()
    }
  })
  it('associates a split VAT section between an intermediate and final total', async () => {
    const task = getDocument({
      data: syntheticPdf([
        ['G e s a m t b e t r a g', 35, 650],
        ['420,00 EUR', 450, 650],
        ['zuzueglich MwSt', 40, 615],
        ['19,00', 190, 615],
        ['% aus', 226, 615],
        ['420,00', 330, 615],
        ['79,80', 450, 615],
        ['E n d b e t r a g', 50, 580],
        ['499,80 EUR', 450, 580],
      ]),
    })
    try {
      const pdf = await task.promise
      const page = await pdf.getPage(1)
      const mapped = mapPdfTextPage(1, await page.getTextContent())
      expect(mapped.textItems.map((item) => item.text)).toEqual(
        expect.arrayContaining(['19,00', '% aus', '420,00', '79,80']),
      )
      const { draft } = await runInvoiceExtraction({ pages: [mapped] })
      expect(draft!.netTotalMinor.value).toBe(42000)
      expect(draft!.taxTotalMinor).toMatchObject({
        value: 7980,
        status: 'uncertain',
      })
      expect(draft!.grossTotalMinor.value).toBe(49980)
      expect(draft!.vatBreakdown).toHaveLength(1)
      expect(draft!.vatBreakdown[0]).toMatchObject({
        rateBasisPoints: { value: 1900 },
        taxableAmountMinor: { value: 42000 },
        taxAmountMinor: { value: 7980 },
      })
      for (const field of [
        draft!.netTotalMinor,
        draft!.grossTotalMinor,
        draft!.vatBreakdown[0]!.rateBasisPoints,
        draft!.vatBreakdown[0]!.taxAmountMinor,
      ]) {
        expect(field.source?.page).toBe(1)
        expect(field.source?.sourceItemIds.length).toBeGreaterThan(0)
        expect(field.source?.boundingBox).toBeDefined()
      }
    } finally {
      await task.destroy()
    }
  })
  it('extracts split synthetic summary cells through PDF.js', async () => {
    const task = getDocument({
      data: syntheticPdf([
        ['N e t t o', 20, 600],
        ['100,00 EUR', 430, 600],
        ['19', 20, 580],
        ['%', 42, 580],
        ['MwSt', 60, 580],
        ['aus', 100, 580],
        ['100,00', 140, 580],
        ['19,00', 430, 580],
        ['B r u t t o', 20, 560],
        ['119,00 EUR', 430, 560],
        ['zahlbar innerhalb von 30 Tagen', 20, 540],
      ]),
    })
    try {
      const pdf = await task.promise
      const page = await pdf.getPage(1)
      const mapped = mapPdfTextPage(1, await page.getTextContent())
      const texts = mapped.textItems.map((item) => item.text)
      expect(texts).toEqual(
        expect.arrayContaining([
          'N e t t o',
          '19',
          '%',
          'MwSt',
          'aus',
          '100,00',
          '19,00',
          'B r u t t o',
        ]),
      )
      const result = await runInvoiceExtraction({ pages: [mapped] })
      expect(result.draft!.netTotalMinor.value).toBe(10000)
      expect(result.draft!.grossTotalMinor.value).toBe(11900)
      expect(result.draft!.taxTotalMinor.value).toBe(1900)
      expect(result.draft!.vatBreakdown[0]).toMatchObject({
        rateBasisPoints: { value: 1900 },
        taxableAmountMinor: { value: 10000 },
        taxAmountMinor: { value: 1900 },
      })
      for (const field of [
        result.draft!.netTotalMinor,
        result.draft!.vatBreakdown[0]!.rateBasisPoints,
        result.draft!.vatBreakdown[0]!.taxAmountMinor,
      ]) {
        expect(field.source?.page).toBe(1)
        expect(field.source?.sourceItemIds.length).toBeGreaterThan(0)
        expect(field.source?.boundingBox).toBeDefined()
      }
    } finally {
      await task.destroy()
    }
  })
  it('preserves split VAT and discount-plus-net terms together through PDF.js', async () => {
    const task = getDocument({
      data: syntheticPdf([
        ['Nettosumme', 20, 600],
        ['100,00 EUR', 430, 600],
        ['19', 20, 580],
        ['%', 42, 580],
        ['MwSt', 60, 580],
        ['aus', 100, 580],
        ['100,00', 140, 580],
        ['19,00', 430, 580],
        ['Brutto', 20, 560],
        ['119,00 EUR', 430, 560],
        ['innerhalb 10 Tagen', 20, 500],
        ['2 % Skonto Skontobetrag:', 150, 500],
        ['2,38 EUR', 310, 500],
        ['Zahlbetrag mit Skonto: 116,62 EUR', 380, 500],
        ['30 Tage netto', 20, 485],
        ['Zahlbetrag ohne Skonto: 119,00 EUR', 250, 485],
      ]),
    })
    try {
      const pdf = await task.promise
      const page = await pdf.getPage(1)
      const mapped = mapPdfTextPage(1, await page.getTextContent())
      const { draft } = await runInvoiceExtraction({ pages: [mapped] })
      expect(draft!.netTotalMinor.value).toBe(10000)
      expect(draft!.taxTotalMinor).toMatchObject({
        value: 1900,
        status: 'uncertain',
      })
      expect(draft!.grossTotalMinor.value).toBe(11900)
      expect(draft!.vatBreakdown[0]).toMatchObject({
        rateBasisPoints: { value: 1900 },
        taxableAmountMinor: { value: 10000 },
        taxAmountMinor: { value: 1900 },
      })
      expect(draft!.payment.terms.value).toContain('30 Tage netto')
      expect(draft!.payment.conditions).toMatchObject({
        discount: {
          value: {
            days: 10,
            percentBasisPoints: 200,
            anchor: { kind: 'unknown' },
          },
        },
        net: { value: { days: 30, anchor: { kind: 'unknown' } } },
        discountAmountMinor: { value: 238 },
        discountedPayableAmountMinor: { value: 11662 },
        netPayableAmountMinor: { value: 11900 },
      })
      expect(draft!.dueDate.value).toBeUndefined()
    } finally {
      await task.destroy()
    }
  })
  it('maps actual positioned PDF text and field evidence', async () => {
    const task = getDocument({ data: syntheticPdf() })
    try {
      const pdf = await task.promise
      const page = await pdf.getPage(1)
      const viewport = page.getViewport({ scale: 1 })
      const mapped = mapPdfTextPage(1, await page.getTextContent(), {
        width: viewport.width,
        height: viewport.height,
      })
      expect(mapped.textItems.map((item) => item.text)).toEqual(
        expect.arrayContaining([
          'Pos',
          'Menge',
          'Artikel',
          'PE',
          'E-Preis',
          'G-Preis',
          '000123',
          'Invented component',
          'Additional detail',
          '000394',
          '0012-004',
          'AB-0062',
          '01234.05678-90-12345',
          'Additional finishing',
        ]),
      )
      const result = await runInvoiceExtraction({ pages: [mapped] })
      expect(result.candidates.lines).toHaveLength(1)
      expect(result.candidates.lines[0]!.value).toMatchObject({
        description:
          'Invented component Additional detail 000394 0012-004 AB-0062 01234.05678-90-12345 Additional finishing',
        quantity: 3,
        unitCode: 'C62',
        priceBasisQuantity: 100,
        unitPriceMinor: 100,
        netAmountMinor: 3,
      })
      const source = result.draft!.lines[0]!.priceBasisQuantity!.source!
      expect(source.page).toBe(1)
      expect(source.sourceItemIds.every((id) => id.startsWith('1:'))).toBe(true)
      expect(
        mapped.textItems.find((item) => item.id === source.sourceItemIds[0])
          ?.boundingBox?.x,
      ).toBe(330)
      const descriptionIds = new Set(
        result.draft!.lines[0]!.description.source?.sourceItemIds,
      )
      expect(
        mapped.textItems
          .filter((item) => descriptionIds.has(item.id))
          .map((item) => item.text),
      ).toEqual([
        '000123',
        'Invented component',
        'Additional detail',
        '000394',
        '0012-004',
        'AB-0062',
        '01234.05678-90-12345',
        'Additional finishing',
      ])
      const amountIds =
        result.draft!.lines[0]!.netAmountMinor.source?.sourceItemIds
      expect(
        mapped.textItems
          .filter((item) => amountIds?.includes(item.id))
          .map((item) => item.text),
      ).toEqual(['0,03'])
    } finally {
      await task.destroy()
    }
  })
})
