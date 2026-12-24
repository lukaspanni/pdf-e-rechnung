import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { mockInvoice } from '../../../packages/invoice-core/src/mock-invoice'
import { reviewedSyntheticPayload } from '../../../packages/invoice-core/test/reviewed-payload-fixture'
import {
  extractZugferdXml,
  validateZugferdXml,
} from '../../../packages/zugferd-adapter/src/index'
import { handleGenerateEInvoiceForm } from '../src/http/generate-einvoice-endpoint'
import type { Logger } from '@app/einvoice-service'

const logger: Logger = { info: () => {}, error: () => {} }
const terms = 'innerhalb 10 Tagen 2 % Skonto, ansonsten 30 Tage netto'

describe('payment anchors at the API boundary', () => {
  it.each(['net-reviewed', 'discount-only'] as const)(
    'round-trips %s without exporting the discount deadline as BT-9',
    async (mode) => {
      const pdf = await readFile(
        new URL('../../../test-data/sample-invoice.pdf', import.meta.url),
      )
      const { dueDate: _dueDate, ...payment } = mockInvoice.payment
      const form = new FormData()
      form.set('pdf', new Blob([Uint8Array.from(pdf).buffer]), 'synthetic.pdf')
      form.set(
        'invoice',
        JSON.stringify(
          reviewedSyntheticPayload(
            {
              ...mockInvoice,
              issueDate: '2026-01-01',
              payment: {
                ...payment,
                terms,
                ...(mode === 'net-reviewed' ? { dueDate: '2026-01-31' } : {}),
                conditions: {
                  discount: {
                    kind: 'relative',
                    days: 10,
                    percentBasisPoints: 200,
                    anchor: { kind: 'invoice-date', date: '2026-01-01' },
                  },
                  net: {
                    kind: 'relative',
                    days: 30,
                    anchor:
                      mode === 'net-reviewed'
                        ? { kind: 'invoice-date', date: '2026-01-01' }
                        : { kind: 'unknown' },
                  },
                },
              },
            },
            35700,
          ),
        ),
      )
      const result = await handleGenerateEInvoiceForm(
        form,
        logger,
        undefined,
        () => Promise.resolve({ kind: 'compliant' }),
      )
      expect(result.status).toBe(200)
      if (typeof result.body === 'string')
        throw new Error('Expected PDF response')
      const xml = await extractZugferdXml(result.body)
      expect((await validateZugferdXml(xml)).valid).toBe(true)
      expect(xml).toContain(terms)
      expect(xml).not.toContain('20260111')
      expect(xml).not.toContain('ApplicableTradePaymentDiscountTerms')
      if (mode === 'net-reviewed') expect(xml).toContain('20260131')
      else expect(xml).not.toContain('DueDateDateTime')
    },
    30_000,
  )

  it.each([
    { kind: 'invoice-date' },
    { kind: 'receipt-date', date: '2026-02-30' },
    { kind: 'invoice-date', date: '2026-01-02' },
  ])('rejects incomplete or conflicting known anchors', async (anchor) => {
    const form = new FormData()
    form.set(
      'pdf',
      new Blob([new Uint8Array([37, 80, 68, 70, 45])]),
      'synthetic.pdf',
    )
    form.set(
      'invoice',
      JSON.stringify({
        ...mockInvoice,
        issueDate: '2026-01-01',
        payment: {
          ...mockInvoice.payment,
          terms,
          conditions: { net: { kind: 'relative', days: 30, anchor } },
        },
      }),
    )
    expect((await handleGenerateEInvoiceForm(form, logger)).status).toBe(400)
  })
})
