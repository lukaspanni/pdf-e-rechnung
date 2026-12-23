// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mockInvoice } from '@app/invoice-core/mock-invoice'
import {
  extractZugferdXml,
  generateZugferdPdf,
  validateZugferdXml,
} from '@app/zugferd-adapter'
import { reviewedSyntheticPayload } from '../../../../packages/invoice-core/test/reviewed-payload-fixture'

const ram =
  'urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100'
const udt = 'urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100'
const { JSDOM }: { JSDOM: new () => { window: Window & typeof globalThis } } =
  createRequire(import.meta.url)('jsdom')

describe('payment XML PDF round trip', () => {
  it.each(['text', 'date', 'both'] as const)(
    'maps reviewed %s at the settlement path',
    async (mode) => {
      const { dueDate: _dueDate, ...base } = mockInvoice.payment
      const terms = '10 Tage 2 % Skonto & Rabatt\n30 Tage netto <ohne Abzug>'
      const invoice = reviewedSyntheticPayload(
        {
          ...mockInvoice,
          payment: {
            ...base,
            ...(mode !== 'date' ? { terms } : {}),
            ...(mode !== 'text' ? { dueDate: '2026-01-31' } : {}),
          },
        },
        35700,
      )
      const source = await readFile(
        resolve(process.cwd(), '../../test-data/sample-invoice.pdf'),
      )
      const pdf = await generateZugferdPdf(new Uint8Array(source), invoice)
      const xml = await extractZugferdXml(pdf)
      expect((await validateZugferdXml(xml)).valid).toBe(true)
      const window = new JSDOM().window
      const parsed = new window.DOMParser().parseFromString(
        xml,
        'application/xml',
      )
      expect(parsed.getElementsByTagName('parsererror')).toHaveLength(0)
      const settlement = parsed.getElementsByTagNameNS(
        ram,
        'ApplicableHeaderTradeSettlement',
      )[0]!
      const payment = Array.from(settlement.children).filter(
        (child) =>
          child.namespaceURI === ram &&
          child.localName === 'SpecifiedTradePaymentTerms',
      )
      expect(payment).toHaveLength(1)
      const description = payment[0]!.getElementsByTagNameNS(ram, 'Description')
      expect(description.length).toBe(mode === 'date' ? 0 : 1)
      if (mode !== 'date') expect(description[0]!.textContent).toBe(terms)
      const date = payment[0]!.getElementsByTagNameNS(udt, 'DateTimeString')
      expect(date.length).toBe(mode === 'text' ? 0 : 1)
      if (mode !== 'text') {
        expect(date[0]!.textContent).toBe('20260131')
        expect(date[0]!.getAttribute('format')).toBe('102')
      }
      expect(
        settlement.getElementsByTagNameNS(
          ram,
          'ApplicableTradePaymentDiscountTerms',
        ),
      ).toHaveLength(0)
      expect(
        settlement.getElementsByTagNameNS(ram, 'DuePayableAmount')[0]
          ?.textContent,
      ).toBe('357.00')
      window.close()
    },
    30_000,
  )
})
