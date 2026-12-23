import { Buffer } from 'node:buffer'
import { createRequire } from 'node:module'
import { mockInvoice } from '@app/invoice-core/mock-invoice'
import { extract, generate } from '@stafyniaksacha/facturx'
import { PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { reviewSyntheticPdf, reviewedSyntheticPayload } from '../../invoice-core/test/reviewed-payload-fixture'
import {
  createZugferdXml,
  extractZugferdXml,
  generateZugferdPdf,
} from '../src/index'

const dc = 'http://purl.org/dc/elements/1.1/'
const rdf = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'
const xmp = 'http://ns.adobe.com/xap/1.0/'
// Reuse the workspace's jsdom test dependency without changing the Node test realm.
const requireWeb = createRequire(
  new URL('../../../apps/web/package.json', import.meta.url),
)
const {
  JSDOM,
}: { JSDOM: new () => { window: { DOMParser: typeof DOMParser } } } =
  requireWeb('jsdom')
const parser = new new JSDOM().window.DOMParser()

describe('synthetic XMP metadata', () => {
  it('round-trips UTF-8, XML text and sanitized PDF Info fields', async () => {
    const source = await PDFDocument.create()
    source.addPage()
    const invoiceXml = '<synthetic>Invoice &amp; test</synthetic>'
    const metadata = {
      title: 'Title & <angle> "double" \'single\' Café € 😀\u0000\u0001\uD800',
      subject: 'Subject <tag> & 😀\u000B\uFFFF',
      author: 'Seller & Sons > Café 🚀\u001F\uDC00',
      keywords: ['key\u0000word', '€ 😀\uFFFE'],
      date: new Date('2026-01-02T03:04:05Z'),
    }
    const expected = {
      title: 'Title & <angle> "double" \'single\' Café € 😀',
      subject: 'Subject <tag> & 😀',
      author: 'Seller & Sons > Café 🚀',
      keywords: 'keyword € 😀',
    }
    const bytes = await generate({
      pdf: source,
      xml: invoiceXml,
      flavor: 'facturx',
      level: 'en16931',
      meta: metadata,
    })
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
    const stream = pdf.catalog.lookup(PDFName.of('Metadata'), PDFRawStream)
    const streamBytes = stream.getContents()
    const length = stream.dict.lookup(PDFName.of('Length'), PDFNumber)
    const packet = new TextDecoder('utf-8', { fatal: true }).decode(streamBytes)

    expect(length.asNumber()).toBe(streamBytes.length)
    expect(new TextEncoder().encode(packet)).toEqual(streamBytes)
    expect(packet).toContain('<?xpacket end="w"?>')
    const document = parser.parseFromString(packet, 'application/xml')
    expect(document.getElementsByTagName('parsererror')).toHaveLength(0)
    const dcText = (name: string) =>
      document
        .getElementsByTagNameNS(dc, name)[0]
        ?.getElementsByTagNameNS(rdf, 'li')[0]?.textContent
    expect(dcText('title')).toBe(expected.title)
    expect(dcText('description')).toBe(expected.subject)
    expect(dcText('creator')).toBe(expected.author)
    expect(pdf.getTitle()).toBe(expected.title)
    expect(pdf.getSubject()).toBe(expected.subject)
    expect(pdf.getAuthor()).toBe(expected.author)
    expect(pdf.getKeywords()).toBe(expected.keywords)
    expect(
      document.getElementsByTagNameNS(xmp, 'CreatorTool')[0]?.textContent,
    ).toBe(pdf.getCreator())
    const extracted = await extract({ pdf: Buffer.from(bytes), check: false })
    const invoiceDocument = parser.parseFromString(
      extracted.xml,
      'application/xml',
    )
    expect(invoiceDocument.getElementsByTagName('parsererror')).toHaveLength(0)
    expect(invoiceDocument.documentElement.outerHTML).toBe(invoiceXml)
  })

  it('derives readable metadata from a synthetic invoice through the adapter', async () => {
    const seller = 'Synthetic & <Café> 😀'
    const invoice = reviewedSyntheticPayload(
      {
        ...mockInvoice,
        seller: { ...mockInvoice.seller, name: seller },
      },
      35700,
    )
    const source = await PDFDocument.create()
    source.addPage()
    const sourceBytes = await source.save()
    const bytes = await generateZugferdPdf(sourceBytes, await reviewSyntheticPdf(invoice, sourceBytes))
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
    const stream = pdf.catalog.lookup(PDFName.of('Metadata'), PDFRawStream)
    const packet = new TextDecoder('utf-8', { fatal: true }).decode(
      stream.getContents(),
    )
    const document = parser.parseFromString(packet, 'application/xml')
    expect(document.getElementsByTagName('parsererror')).toHaveLength(0)
    expect(
      document
        .getElementsByTagNameNS(dc, 'creator')[0]
        ?.getElementsByTagNameNS(rdf, 'li')[0]?.textContent,
    ).toBe(seller)
    expect(pdf.getAuthor()).toBe(seller)
    expect(pdf.getTitle()).toContain(seller)
    expect(pdf.getSubject()).toContain(seller)
    expect(await extractZugferdXml(bytes)).toBe(await createZugferdXml(invoice))
  }, 30_000)
})
