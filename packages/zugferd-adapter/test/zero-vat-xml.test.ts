import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import {
  confirmPaymentReview,
  confirmZeroVatReview,
  editDraftField,
  verifyInvoiceDraft,
} from '@app/invoice-core'
import { zeroVatDraft } from '../../invoice-core/test/zero-vat-fixture'
import {
  createZugferdXml,
  extractZugferdXml,
  generateZugferdPdf,
  validateZugferdXml,
} from '../src/index'

describe('0% VAT XML', () => {
  it.each(['Z', 'E', 'AE'] as const)(
    'serializes and validates %s in actual embedded XML',
    async (category) => {
      let draft = zeroVatDraft()
      draft.zeroVatCategory = { value: category, status: 'user-edited' }
      if (category !== 'Z') {
        draft.zeroVatExemptionReason = {
          value:
            category === 'AE' ? 'Reverse charge' : 'Steuerfrei nach § 4 UStG',
          status: 'user-edited',
        }
        draft.zeroVatReasonCategory = { value: category, status: 'user-edited' }
      }
      if (category === 'AE')
        draft.buyer.vatId = { value: 'DE123456789', status: 'user-edited' }
      draft.payment.printedPayable = editDraftField({ status: 'missing' }, 10000)
      draft = confirmPaymentReview(draft)
      draft = confirmZeroVatReview(draft)
      const invoice = verifyInvoiceDraft(draft)
      const xml = await createZugferdXml(invoice)
      expect(
        xml.match(
          new RegExp(`<ram:CategoryCode>${category}</ram:CategoryCode>`, 'g'),
        ),
      ).toHaveLength(2)
      if (category !== 'Z')
        expect(xml).toContain(
          `<ram:ExemptionReason>${draft.zeroVatExemptionReason?.value}</ram:ExemptionReason>`,
        )
      if (category === 'AE') {
        expect(xml).toContain(
          '<ram:ExemptionReasonCode>VATEX-EU-AE</ram:ExemptionReasonCode>',
        )
        expect(xml).toContain('<ram:ID schemeID="VA">DE123456789</ram:ID>')
      }
      expect(await validateZugferdXml(xml)).toMatchObject({ valid: true })
      const pdf = new Uint8Array(
        await readFile(
          new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
        ),
      )
      const embedded = await extractZugferdXml(
        await generateZugferdPdf(pdf, invoice),
      )
      expect(embedded).toContain(
        `<ram:CategoryCode>${category}</ram:CategoryCode>`,
      )
      expect(await validateZugferdXml(embedded)).toMatchObject({ valid: true })
    },
    30_000,
  )
})
