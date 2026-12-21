import { describe, expect, it } from 'vitest'
import {
  calculateLineAmount,
  parseInvoice,
  parseVerifiedInvoice,
} from '../src/index'
import { mockInvoice } from '../src/mock-invoice'

describe('price basis', () => {
  it('rounds only the final rational result and rejects unsafe inputs', () => {
    expect(calculateLineAmount(3, 100, 100)).toBe(3)
    expect(calculateLineAmount(1.5, 1, 1)).toBe(2)
    expect(calculateLineAmount(3, 100, 0)).toBeUndefined()
    expect(calculateLineAmount(Number.MAX_SAFE_INTEGER, 100, 1)).toBeUndefined()
  })
  it('rejects absent units and invalid price bases at both parse boundaries', () => {
    const { unitCode: _unit, ...line } = mockInvoice.lines[0]!
    const invoice = { ...mockInvoice, lines: [line] }
    expect(() => parseInvoice(invoice)).toThrow()
    expect(() => parseVerifiedInvoice(invoice)).toThrow()
    expect(() =>
      parseInvoice({
        ...mockInvoice,
        lines: [{ ...mockInvoice.lines[0], priceBasisQuantity: 0 }],
      }),
    ).toThrow()
  })
  it('calculates VAT exactly even when the intermediate product exceeds the safe integer range', () => {
    const net = 7000000000000002
    const tax = 1330000000000000
    expect(() =>
      parseInvoice({
        ...mockInvoice,
        lines: [
          {
            ...mockInvoice.lines[0],
            quantity: 1,
            unitPriceMinor: net,
            netAmountMinor: net,
            vatRateBasisPoints: 1900,
          },
        ],
        vatBreakdown: [
          {
            vatCategory: 'S',
            rateBasisPoints: 1900,
            taxableAmountMinor: net,
            taxAmountMinor: tax,
          },
        ],
        netTotalMinor: net,
        taxTotalMinor: tax,
        grossTotalMinor: net + tax,
      }),
    ).not.toThrow()
  })
})
