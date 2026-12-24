import { describe, expect, it } from 'vitest'
import { verifyInvoiceDraft } from '@app/invoice-core'
import { createZugferdXml } from '@app/zugferd-adapter'
import { reviewedMixedRateDraft } from '../../../../packages/invoice-core/test/reviewed-profile-fixture'

describe('reviewed mixed-rate VAT export', () => {
  it('maps verified groups to the XML header structure', async () => {
    const draft = reviewedMixedRateDraft()
    const unresolved = structuredClone(draft)
    unresolved.vatBreakdown[0]!.taxAmountMinor.status = 'uncertain'
    expect(() => verifyInvoiceDraft(unresolved)).toThrow()
    const mismatched = structuredClone(draft)
    mismatched.vatBreakdown[0]!.taxAmountMinor.value = 1901
    expect(() => verifyInvoiceDraft(mismatched)).toThrow()
    const invoice = verifyInvoiceDraft(draft)
    const xml = await createZugferdXml(invoice)
    for (const candidate of [xml]) {
      const parsed = new DOMParser().parseFromString(
        candidate,
        'application/xml',
      )
      expect(parsed.getElementsByTagName('parsererror')).toHaveLength(0)
      const header = parsed.getElementsByTagNameNS(
        '*',
        'ApplicableHeaderTradeSettlement',
      )[0]!
      const childValue = (element: Element, name: string) =>
        Array.from(element.children).find((child) => child.localName === name)
          ?.textContent
      const groups = Array.from(header.children).filter(
        (child) => child.localName === 'ApplicableTradeTax',
      )
      expect(
        groups.map((group) => [
          childValue(group, 'RateApplicablePercent'),
          childValue(group, 'BasisAmount'),
          childValue(group, 'CalculatedAmount'),
        ]),
      ).toEqual([
        ['19', '100.00', '19.00'],
        ['7', '50.00', '3.50'],
      ])
      const totals = Array.from(header.children).find(
        (child) =>
          child.localName === 'SpecifiedTradeSettlementHeaderMonetarySummation',
      )!
      expect([
        childValue(totals, 'TaxBasisTotalAmount'),
        childValue(totals, 'TaxTotalAmount'),
        childValue(totals, 'GrandTotalAmount'),
      ]).toEqual(['150.00', '22.50', '172.50'])
    }
  }, 30_000)
})
