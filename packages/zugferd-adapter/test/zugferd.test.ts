import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import {
  confirmDraftField,
  confirmPaymentReview,
  confirmZeroVatReview,
  editDraftField,
  parseInvoice,
  verifyInvoiceDraft,
} from '@app/invoice-core'
import { mockInvoice } from '@app/invoice-core/mock-invoice'
import { reviewedSyntheticPayload } from '../../invoice-core/test/reviewed-payload-fixture'
import {
  reviewedMixedRateDraft,
  reviewedProfileDraft,
  reviewedProfileInvoice,
} from '../../invoice-core/test/reviewed-profile-fixture'
import { runInvoiceExtraction } from '../../invoice-extraction/src/runner'
import {
  createZugferdXml,
  extractZugferdXml,
  generateZugferdPdf,
  validateZugferdXml,
} from '../src/index'

describe('ZUGFeRD adapter', () => {
  const verifiedInvoice = reviewedSyntheticPayload(mockInvoice, 35700)

  it('rejects different PDF bytes at the direct generation boundary', async () => {
    const pdf = new Uint8Array(
      await readFile(
        new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
      ),
    )
    pdf[pdf.length - 1] = (pdf[pdf.length - 1]! + 1) % 256
    await expect(generateZugferdPdf(pdf, verifiedInvoice)).rejects.toThrow(
      /Quelldatei/,
    )
  })

  it('retains reviewed text and due date in the embedded XML without applying a discount', async () => {
    const terms = 'innerhalb 10 Tagen 2 % Skonto & Rabatt\n30 Tage netto'
    const invoice = reviewedSyntheticPayload(
      { ...mockInvoice, payment: { ...mockInvoice.payment, terms } },
      35700,
    )
    const pdf = new Uint8Array(
      await readFile(
        new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
      ),
    )
    const xml = await extractZugferdXml(await generateZugferdPdf(pdf, invoice))
    expect(xml).toContain('innerhalb 10 Tagen 2 % Skonto &amp; Rabatt')
    expect(xml).toContain('30 Tage netto')
    expect(xml).toContain('<ram:DueDateDateTime>')
    expect(xml).not.toContain('ApplicableTradePaymentDiscountTerms')
    expect((await validateZugferdXml(xml)).valid).toBe(true)
  }, 30_000)

  it('writes payment terms without inventing a due date', async () => {
    const { dueDate: _dueDate, ...payment } = mockInvoice.payment
    const invoice = reviewedSyntheticPayload(
      { ...mockInvoice, payment: { ...payment, terms: '30 Tage netto' } },
      35700,
    )
    const xml = await createZugferdXml(invoice)
    expect(xml).toContain('<ram:Description>30 Tage netto</ram:Description>')
    expect(xml).not.toContain('<ram:DueDateDateTime>')
    expect((await validateZugferdXml(xml)).valid).toBe(true)
  }, 30_000)

  it('keeps canonical minor-unit amounts and XML decimal points on export', async () => {
    const invoice = reviewedSyntheticPayload(
      {
        ...mockInvoice,
        lines: [
          {
            ...mockInvoice.lines[0]!,
            quantity: 1,
            unitPriceMinor: 21008,
            netAmountMinor: 21008,
          },
        ],
        vatBreakdown: [
          {
            ...mockInvoice.vatBreakdown[0]!,
            taxableAmountMinor: 21008,
            taxAmountMinor: 3992,
          },
        ],
        netTotalMinor: 21008,
        taxTotalMinor: 3992,
        grossTotalMinor: 25000,
      },
      25000,
    )

    const xml = await createZugferdXml(invoice)

    expect(xml).toMatch(
      /<ram:ChargeAmount(?: [^>]*)?>210\.08<\/ram:ChargeAmount>/,
    )
    expect(xml).toMatch(
      /<ram:GrandTotalAmount(?: [^>]*)?>250\.00<\/ram:GrandTotalAmount>/,
    )
    expect(xml).not.toContain('210,08')
  }, 30_000)

  it('does not fabricate payment terms and refuses positive payable without either term', async () => {
    const { dueDate: _dueDate, ...payment } = mockInvoice.payment
    const xml = await createZugferdXml(
      reviewedSyntheticPayload({ ...mockInvoice, payment }, 35700),
    )
    const validation = await validateZugferdXml(xml)
    expect(xml).not.toContain('<ram:SpecifiedTradePaymentTerms>')
    // The installed Schematron may omit BR-CO-25; XML validation checks it independently.
    expect(validation.valid).toBe(false)
    expect(validation.errors.join(' ')).toContain('BR-CO-25')
    const pdf = new Uint8Array(
      await readFile(
        new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
      ),
    )
    await expect(
      generateZugferdPdf(
        pdf,
        reviewedSyntheticPayload({ ...mockInvoice, payment }, 35700),
      ),
    ).rejects.toThrow(/BR-CO-25/)
  }, 30_000)

  it('allows a zero-payable invoice without due date or terms', async () => {
    const { dueDate: _dueDate, ...payment } = mockInvoice.payment
    const invoice = reviewedSyntheticPayload(
      {
        ...mockInvoice,
        payment,
        lines: [
          { ...mockInvoice.lines[0], unitPriceMinor: 0, netAmountMinor: 0 },
        ],
        vatBreakdown: mockInvoice.vatBreakdown.map((vat) => ({
          ...vat,
          taxableAmountMinor: 0,
          taxAmountMinor: 0,
        })),
        netTotalMinor: 0,
        taxTotalMinor: 0,
        grossTotalMinor: 0,
      },
      0,
    )
    const pdf = new Uint8Array(
      await readFile(
        new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
      ),
    )
    const xml = await extractZugferdXml(await generateZugferdPdf(pdf, invoice))
    expect(xml).not.toContain('<ram:SpecifiedTradePaymentTerms>')
  }, 30_000)

  it('validates and round-trips a reviewed mixed-rate invoice', async () => {
    const draft = reviewedMixedRateDraft()
    const unresolved = structuredClone(draft)
    unresolved.vatBreakdown[0]!.taxAmountMinor.status = 'uncertain'
    expect(() => verifyInvoiceDraft(unresolved)).toThrow()
    const mismatched = structuredClone(draft)
    mismatched.vatBreakdown[0]!.taxAmountMinor.value = 1901
    expect(() => verifyInvoiceDraft(mismatched)).toThrow()
    const invoice = verifyInvoiceDraft(draft)
    const xml = await createZugferdXml(invoice)
    expect((await validateZugferdXml(xml)).valid).toBe(true)
    const sourcePdf = new Uint8Array(
      await readFile(
        new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
      ),
    )
    const extracted = await extractZugferdXml(
      await generateZugferdPdf(sourcePdf, invoice),
    )
    expect((await validateZugferdXml(extracted)).valid).toBe(true)
  }, 30_000)

  it('exports reviewed article descriptions with numeric continuation codes', async () => {
    const item = (
      id: string,
      text: string,
      x: number,
      y: number,
      width = 25,
    ) => ({ id, text, boundingBox: { x, y, width, height: 10 } })
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            item('hp', 'Pos', 20, 700),
            item('hq', 'Menge', 90, 700, 30),
            item('hd', 'Artikel', 160, 700, 35),
            item('hb', 'PE', 330, 700),
            item('hu', 'E-Preis', 390, 700, 30),
            item('ht', 'G-Preis', 470, 700, 30),
            item('p', '01', 20, 680),
            item('q', '3 Stk', 90, 680, 30),
            item('a', '000042 Synthetic component', 160, 680, 110),
            item('b', '100', 330, 680),
            item('u', '1,00', 390, 680),
            item('t', '0,03', 470, 680),
            item('code1', '000394', 160, 665, 45),
            item('code2', '0012-004', 160, 650, 50),
            item('code3', '01234.05678-90-12345', 160, 635, 90),
          ],
        },
      ],
    })
    const extracted = result.draft!.lines[0]!
    let draft = reviewedProfileDraft()
    draft.lines = [
      {
        ...extracted,
        description: confirmDraftField(extracted.description),
        quantity: confirmDraftField(extracted.quantity),
        unitCode: confirmDraftField(extracted.unitCode),
        unitPriceMinor: confirmDraftField(extracted.unitPriceMinor),
        priceBasisQuantity: confirmDraftField(extracted.priceBasisQuantity!),
        netAmountMinor: confirmDraftField(extracted.netAmountMinor),
        vatRateBasisPoints: { value: 0, status: 'user-confirmed' },
      },
    ]
    draft.vatBreakdown = [
      {
        rateBasisPoints: { value: 0, status: 'user-confirmed' },
        taxableAmountMinor: { value: 3, status: 'user-confirmed' },
        taxAmountMinor: { value: 0, status: 'user-confirmed' },
      },
    ]
    draft.netTotalMinor = { value: 3, status: 'user-confirmed' }
    draft.taxTotalMinor = { value: 0, status: 'user-confirmed' }
    draft.grossTotalMinor = { value: 3, status: 'user-confirmed' }
    draft.payment.printedPayable = editDraftField({ status: 'missing' }, 3)
    draft.zeroVatCategory = { value: 'Z', status: 'user-edited' }
    draft = confirmPaymentReview(draft)
    draft = confirmZeroVatReview(draft)
    const xml = await createZugferdXml(verifyInvoiceDraft(draft))
    expect(xml).toContain(
      '<ram:Name>Synthetic component 000394 0012-004 01234.05678-90-12345</ram:Name>',
    )
    expect(xml).toContain(
      '<ram:BasisQuantity unitCode="C62">100</ram:BasisQuantity>',
    )
    expect((await validateZugferdXml(xml)).valid).toBe(true)
  })

  it('maps the invoice and zero-rated VAT to the CII XML contract', async () => {
    const zeroRated = parseInvoice({
      ...mockInvoice,
      lines: [
        {
          ...mockInvoice.lines[0],
          quantity: 1,
          unitPriceMinor: 100,
          netAmountMinor: 100,
          vatCategory: 'Z',
          vatRateBasisPoints: 0,
        },
      ],
      vatBreakdown: [
        {
          vatCategory: 'Z',
          rateBasisPoints: 0,
          taxableAmountMinor: 100,
          taxAmountMinor: 0,
        },
      ],
      netTotalMinor: 100,
      taxTotalMinor: 0,
      grossTotalMinor: 100,
    })
    const xml = await createZugferdXml(
      reviewedSyntheticPayload(zeroRated, 100, true),
    )
    expect(xml).toContain('<ram:ID>RE-2026-0001</ram:ID>')
    expect(xml).toContain('<ram:CategoryCode>Z</ram:CategoryCode>')
    expect(xml).toContain(
      '<ram:RateApplicablePercent>0</ram:RateApplicablePercent>',
    )
  })

  it.each([
    { basis: 1, unitCode: 'C62' },
    { basis: 100, unitCode: 'HUR' },
    { basis: 100, unitCode: 'KGM' },
    { basis: 100, unitCode: 'KWH' },
  ])(
    'emits and validates a reviewed price basis of $basis in $unitCode units',
    async ({ basis, unitCode }) => {
      const net = basis === 100 ? 3 : 300
      const invoice = reviewedSyntheticPayload(
        {
          ...mockInvoice,
          lines: [
            {
              ...mockInvoice.lines[0],
              unitCode,
              quantity: 3,
              unitPriceMinor: 100,
              priceBasisQuantity: basis,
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
      const xml = await createZugferdXml(invoice)
      expect(xml).toContain(
        `<ram:BilledQuantity unitCode="${unitCode}">3</ram:BilledQuantity>`,
      )
      expect(xml).toMatch(
        new RegExp(
          `<ram:BasisQuantity unitCode="${unitCode}">${basis}</ram:BasisQuantity>`,
        ),
      )
      expect(xml).toMatch(
        /<ram:ChargeAmount(?: [^>]*)?>1(?:\.0+)?<\/ram:ChargeAmount>/,
      )
      expect(xml).toMatch(
        new RegExp(
          `<ram:LineTotalAmount(?: [^>]*)?>${basis === 100 ? '0\\.03' : '3(?:\\.0+)?'}</ram:LineTotalAmount>`,
        ),
      )
      expect((await validateZugferdXml(xml)).valid).toBe(true)
    },
  )

  it('rounds a fractional per-unit price only at the final line amount', async () => {
    const invoice = reviewedSyntheticPayload(
      {
        ...mockInvoice,
        lines: [
          {
            ...mockInvoice.lines[0],
            unitCode: 'C62',
            quantity: 3,
            unitPriceMinor: 100,
            priceBasisQuantity: 200,
            netAmountMinor: 2,
            vatCategory: 'Z',
            vatRateBasisPoints: 0,
          },
        ],
        vatBreakdown: [
          {
            vatCategory: 'Z',
            rateBasisPoints: 0,
            taxableAmountMinor: 2,
            taxAmountMinor: 0,
          },
        ],
        netTotalMinor: 2,
        taxTotalMinor: 0,
        grossTotalMinor: 2,
      },
      2,
      true,
    )
    const xml = await createZugferdXml(invoice)
    expect(xml).toMatch(
      /<ram:BasisQuantity unitCode="C62">200<\/ram:BasisQuantity>/,
    )
    expect(xml).toMatch(
      /<ram:LineTotalAmount(?: [^>]*)?>0\.02<\/ram:LineTotalAmount>/,
    )
    expect((await validateZugferdXml(xml)).valid).toBe(true)
  })

  it('refuses a price that cannot survive XML number serialization exactly', async () => {
    const amount = Number.MAX_SAFE_INTEGER
    const invoice = reviewedSyntheticPayload(
      {
        ...mockInvoice,
        lines: [
          {
            ...mockInvoice.lines[0],
            quantity: 1,
            unitPriceMinor: amount,
            netAmountMinor: amount,
            vatCategory: 'Z',
            vatRateBasisPoints: 0,
          },
        ],
        vatBreakdown: [
          {
            vatCategory: 'Z',
            rateBasisPoints: 0,
            taxableAmountMinor: amount,
            taxAmountMinor: 0,
          },
        ],
        netTotalMinor: amount,
        taxTotalMinor: 0,
        grossTotalMinor: amount,
      },
      amount,
      true,
    )
    await expect(createZugferdXml(invoice)).rejects.toThrow(/nicht exakt/)
  })

  it('refuses a line total that cannot survive XML number serialization exactly', async () => {
    const net = 7100000000000001
    const invoice = reviewedSyntheticPayload(
      {
        ...mockInvoice,
        lines: [
          {
            ...mockInvoice.lines[0],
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
    await expect(createZugferdXml(invoice)).rejects.toThrow(/nicht exakt/)
  })

  it('generates validated EN 16931 XML and round-trips it through a PDF', async () => {
    const xml = await createZugferdXml(verifiedInvoice)
    const validation = await validateZugferdXml(xml)
    expect(validation.valid).toBe(true)
    expect(validation.profile).toBe('en16931')
    expect(xml).toContain(mockInvoice.number)
    expect(xml).toContain(mockInvoice.seller.name)

    const sourcePdf = new Uint8Array(
      await readFile(
        new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
      ),
    )
    const pdf = await generateZugferdPdf(sourcePdf, verifiedInvoice)
    const extractedXml = await extractZugferdXml(pdf)
    expect(extractedXml).toContain(mockInvoice.number)
    expect(extractedXml).toContain(mockInvoice.seller.name)
    expect(extractedXml).toContain('urn:cen.eu:en16931:2017')
    expect(extractedXml).toContain('357')
  }, 30_000)

  it.each([true, false])(
    'maps reviewed profile fields into validated XML and PDF (BIC: %s)',
    async (withBic) => {
      const invoice = reviewedProfileInvoice(withBic)
      const sourcePdf = new Uint8Array(
        await readFile(
          new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
        ),
      )
      const xml = await createZugferdXml(invoice)
      const pdf = await generateZugferdPdf(sourcePdf, invoice)
      const extracted = await extractZugferdXml(pdf)
      for (const candidate of [xml, extracted]) {
        expect((await validateZugferdXml(candidate)).valid).toBe(true)
        expect(candidate).toMatch(
          /<ram:SellerTradeParty>[\s\S]*?<ram:Name>Musterberatung GmbH<\/ram:Name>[\s\S]*?<\/ram:SellerTradeParty>/,
        )
        expect(candidate).toMatch(
          /<ram:PayeePartyCreditorFinancialAccount>[\s\S]*?<ram:IBANID>DE89370400440532013000<\/ram:IBANID>[\s\S]*?<\/ram:PayeePartyCreditorFinancialAccount>/,
        )
        if (withBic)
          expect(candidate).toMatch(
            /<ram:PayeeSpecifiedCreditorFinancialInstitution>[\s\S]*?<ram:BICID>COBADEFFXXX<\/ram:BICID>[\s\S]*?<\/ram:PayeeSpecifiedCreditorFinancialInstitution>/,
          )
        else expect(candidate).not.toContain('<ram:BICID>')
        expect(candidate).not.toContain('settings-profile')
        expect(candidate).not.toContain('profileAssociation')
      }
    },
    30_000,
  )
})
