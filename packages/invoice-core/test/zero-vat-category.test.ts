import { describe, expect, it } from 'vitest'
import {
  confirmPaymentReview,
  confirmZeroVatReview,
  editDraftField,
  invoiceSchema,
  validateInvoiceDraft,
  verifyInvoiceDraft,
} from '../src/index'
import { zeroVatDraft } from './zero-vat-fixture'
import type { InvoiceDraft } from '../src/index'

function verifyAfterPayment(draft: InvoiceDraft, payable = 10000) {
  const withAmount = {
    ...draft,
    payment: {
      ...draft.payment,
      printedPayable: editDraftField({ status: 'missing' }, payable),
    },
  }
  return verifyInvoiceDraft(confirmPaymentReview(withAmount))
}

describe('0% VAT category', () => {
  it('requires an explicit category instead of defaulting legacy drafts to Z', () => {
    const draft = zeroVatDraft()
    delete draft.zeroVatCategory
    delete draft.zeroVatExemptionReason
    expect(() => verifyAfterPayment(draft)).toThrow(/kategorie/i)
    draft.zeroVatCategory = { value: 'Z', status: 'user-edited' }
    const invoice = verifyAfterPayment(confirmZeroVatReview(draft))
    expect(invoice.lines[0]?.vatCategory).toBe('Z')
    expect(invoice.vatBreakdown[0]?.vatCategory).toBe('Z')
  })

  it.each(['E', 'AE'] as const)(
    'uses %s consistently and requires a reviewed reason',
    (category) => {
      const draft = zeroVatDraft()
      draft.zeroVatCategory = { value: category, status: 'user-edited' }
      if (category === 'AE')
        draft.buyer.vatId = { value: 'DE123456789', status: 'user-edited' }
      expect(validateInvoiceDraft(draft)).toContainEqual(
        expect.objectContaining({
          path: 'zeroVatExemptionReason',
          severity: 'error',
        }),
      )
      expect(() => verifyAfterPayment(draft)).toThrow(/Grund/)
      draft.zeroVatExemptionReason = {
        value: 'Synthetic legal reason',
        status: 'extracted',
      }
      expect(() => verifyAfterPayment(draft)).toThrow(/Grund/)
      draft.zeroVatExemptionReason.status = 'user-edited'
      draft.zeroVatReasonCategory = { value: category, status: 'user-edited' }
      const invoice = verifyAfterPayment(confirmZeroVatReview(draft))
      expect(invoice.lines[0]?.vatCategory).toBe(category)
      expect(invoice.vatBreakdown[0]).toMatchObject({
        vatCategory: category,
        exemptionReason: 'Synthetic legal reason',
      })
      expect(
        invoiceSchema.safeParse({
          ...invoice,
          vatBreakdown: [{ ...invoice.vatBreakdown[0], vatCategory: 'Z' }],
        }).success,
      ).toBe(false)
      expect(
        invoiceSchema.safeParse({
          ...invoice,
          vatBreakdown: [
            { ...invoice.vatBreakdown[0], exemptionReason: undefined },
          ],
        }).success,
      ).toBe(false)
    },
  )

  it('requires a reviewed buyer VAT ID for reverse charge', () => {
    const draft = zeroVatDraft()
    draft.zeroVatCategory = { value: 'AE', status: 'user-edited' }
    draft.zeroVatExemptionReason = {
      value: 'Reverse charge',
      status: 'user-edited',
    }
    draft.zeroVatReasonCategory = { value: 'AE', status: 'user-edited' }
    expect(() => verifyAfterPayment(draft)).toThrow(
      /Umsatzsteuer-ID des Empfängers/,
    )
    draft.buyer.vatId = { value: 'DE123456789', status: 'extracted' }
    expect(() => verifyAfterPayment(draft)).toThrow(
      /Umsatzsteuer-ID des Empfängers/,
    )
    draft.buyer.vatId.status = 'user-edited'
    expect(verifyAfterPayment(confirmZeroVatReview(draft)).buyer.vatId).toBe(
      'DE123456789',
    )
  })

  it('uses the same 0% category on every zero-rate line, alongside standard-rate lines', () => {
    const draft = zeroVatDraft()
    const set = <T>(value: T) => ({ value, status: 'user-edited' as const })
    const base = draft.lines[0]!
    draft.lines = [
      { ...base, unitPriceMinor: set(5000), netAmountMinor: set(5000) },
      { ...base, unitPriceMinor: set(5000), netAmountMinor: set(5000) },
      { ...base, vatRateBasisPoints: set(1900) },
    ]
    draft.vatBreakdown.push({
      rateBasisPoints: set(1900),
      taxableAmountMinor: set(10000),
      taxAmountMinor: set(1900),
    })
    draft.netTotalMinor = set(20000)
    draft.taxTotalMinor = set(1900)
    draft.grossTotalMinor = set(21900)
    draft.zeroVatCategory = set('E')
    draft.zeroVatExemptionReason = set('Steuerfrei nach § 4 UStG')
    draft.zeroVatReasonCategory = set('E')
    const invoice = verifyAfterPayment(confirmZeroVatReview(draft), 21900)
    expect(invoice.lines.map((line) => line.vatCategory)).toEqual([
      'E',
      'E',
      'S',
    ])
    expect(invoice.vatBreakdown.map((vat) => vat.vatCategory)).toEqual([
      'E',
      'S',
    ])
    expect(
      invoiceSchema.safeParse({
        ...invoice,
        lines: [
          { ...invoice.lines[0], vatCategory: 'O' },
          ...invoice.lines.slice(1),
        ],
      }).success,
    ).toBe(false)
  })

  it('rejects mixed 0% categories even in an otherwise consistent invoice payload', () => {
    const draft = zeroVatDraft()
    draft.zeroVatCategory = { value: 'Z', status: 'user-edited' }
    const invoice = verifyAfterPayment(confirmZeroVatReview(draft))
    const line = invoice.lines[0]!
    const breakdown = invoice.vatBreakdown[0]!
    const mixed = {
      ...invoice,
      lines: [
        {
          ...line,
          netAmountMinor: 5000,
          unitPriceMinor: 5000,
          vatCategory: 'Z',
        },
        {
          ...line,
          netAmountMinor: 5000,
          unitPriceMinor: 5000,
          vatCategory: 'E',
        },
      ],
      vatBreakdown: [
        { ...breakdown, taxableAmountMinor: 5000, vatCategory: 'Z' },
        {
          ...breakdown,
          taxableAmountMinor: 5000,
          vatCategory: 'E',
          exemptionReason: 'Steuerfrei',
        },
      ],
    }
    const result = invoiceSchema.safeParse(mixed)
    expect(result.success).toBe(false)
    if (!result.success)
      expect(result.error.issues).toContainEqual(
        expect.objectContaining({
          message: expect.stringMatching(
            /Unterschiedliche Umsatzsteuerkategorien/,
          ),
        }),
      )
  })
})
