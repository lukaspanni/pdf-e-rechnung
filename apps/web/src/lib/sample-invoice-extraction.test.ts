// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import { mapPdfTextPage } from './pdf-text'
import type { DocumentModel } from '@app/pdf-core'

describe('synthetic Typst invoice extraction', () => {
  it('extracts a consistent summary from the tracked sample through PDF.js', async () => {
    const data = await readFile(
      new URL('../../../../test-data/sample-invoice.pdf', import.meta.url),
    )
    const loadingTask = getDocument({ data: new Uint8Array(data) })
    try {
      const pdf = await loadingTask.promise
      const pages: DocumentModel['pages'] = []
      for (let number = 1; number <= pdf.numPages; number++) {
        const page = await pdf.getPage(number)
        pages.push(mapPdfTextPage(number, await page.getTextContent()))
      }
      const { draft } = await runInvoiceExtraction({ pages })
      expect(draft!.lines).toHaveLength(2)
      expect(draft!.netTotalMinor.value).toBe(25210)
      expect(draft!.grossTotalMinor.value).toBe(30000)
      expect(draft!.vatBreakdown[0]?.taxAmountMinor.value).toBe(4790)
      // The base is not printed; only the printed tax is proposed, for review.
      expect(draft!.vatBreakdown[0]?.taxableAmountMinor.value).toBeUndefined()
      expect(draft!.payment.terms.value).toContain('14 Tagen')
      expect(draft!.dueDate.value).toBeUndefined()
      expect(draft!.taxTotalMinor).toMatchObject({
        value: 4790,
        status: 'uncertain',
        source: {
          page: 1,
          provenance: {
            source: 'generated',
            description: 'single-row-tax-total',
          },
        },
      })
      const source = draft!.taxTotalMinor.source!
      const items = pages[0]!.textItems.filter((item) =>
        source.sourceItemIds.includes(item.id),
      )
      expect(items.map((item) => item.text)).toEqual(
        expect.arrayContaining(['19% Mehrwertsteuer:', '47,90€']),
      )
      expect(source.boundingBox).toBeDefined()
      expect(
        source.fragments?.some((part) => part.sourceText.includes('Summe')),
      ).toBe(true)
      expect(
        source.fragments?.some((part) => part.sourceText.includes('Gesamt')),
      ).toBe(true)
    } finally {
      await loadingTask.destroy()
    }
  })
  it('preserves both parties and header fields from actual PDF.js text', async () => {
    const data = await readFile(
      new URL('../../../../test-data/sample-invoice.pdf', import.meta.url),
    )
    const loadingTask = getDocument({ data: new Uint8Array(data) })
    try {
      const pdf = await loadingTask.promise
      const model: DocumentModel = { pages: [] }
      for (let number = 1; number <= pdf.numPages; number++) {
        const page = await pdf.getPage(number)
        const text = await page.getTextContent()
        const pageSize = page.getViewport({ scale: 1 })
        model.pages.push(
          mapPdfTextPage(number, text, {
            width: pageSize.width,
            height: pageSize.height,
          }),
        )
      }
      const { draft } = await runInvoiceExtraction(model)
      if (!draft) throw new Error('Invoice extraction did not produce a draft')
      expect(draft.seller.name.value).toBe('Nordlicht Digitalberatung GmbH')
      expect(draft.seller.street.value).toBe('Kastanienallee 27')
      expect(draft.buyer.name.value).toBe('Hanseatischer Werkstattbedarf GmbH')
      expect(draft.buyer.street.value).toBe('Am Sandtorkai 42')
      expect(draft.buyer.postalCode.value).toBe('20457')
      expect(draft.buyer.city.value).toBe('Hamburg')
      expect(draft.seller.countryCode.status).toBe('missing')
      expect(draft.buyer.countryCode.status).toBe('missing')
      expect(draft.number.value).toBe('RE-2026-0042')
      expect(draft.issueDate.value).toBe('2026-09-28')
      expect(draft.currency.value).toBe('EUR')
      expect(draft.lines.map((line) => line.description.value)).toEqual([
        'IT-Beratung und Prozessanalyse – September 2026 (2 Stunden)',
        'Dokumentation und Handlungsempfehlungen',
      ])
      expect(draft.lines.map((line) => line.netAmountMinor.value)).toEqual([
        21008, 4202,
      ])
      for (const line of draft.lines) {
        expect(line.quantity.value).toBeUndefined()
        expect(line.unitCode.value).toBeUndefined()
        expect(line.unitPriceMinor.value).toBeUndefined()
        expect(line.description.source?.sourceItemIds.length).toBeGreaterThan(0)
        expect(
          line.netAmountMinor.source?.sourceItemIds.length,
        ).toBeGreaterThan(0)
        expect(line.description.source?.sourceItemIds).not.toContain(
          line.netAmountMinor.source?.sourceItemIds[0],
        )
      }
    } finally {
      await loadingTask.destroy()
    }
  })
})
