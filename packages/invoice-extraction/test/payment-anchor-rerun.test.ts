import { describe, expect, it } from 'vitest'
import {
  confirmDraftField,
  netDueDateSuggestion,
  selectedPaymentAnchor,
} from '@app/invoice-core'
import { mapExtractionResultToDraft } from '../src/draft'
import { runInvoiceExtraction } from '../src/runner'

describe('payment anchor on re-extraction', () => {
  it('retains the reviewed date but reopens the anchor and clears a derivation on conflicting PDF evidence', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: 'date',
              text: 'Rechnungsdatum 01.01.2026',
              boundingBox: { x: 10, y: 120, width: 150, height: 10 },
            },
            {
              id: 'terms',
              text: 'zahlbar innerhalb 30 Tagen ohne Abzug',
              boundingBox: { x: 10, y: 80, width: 150, height: 10 },
            },
          ],
        },
      ],
    })
    const previous = structuredClone(result.draft!)
    previous.issueDate = confirmDraftField(previous.issueDate)
    previous.payment.terms = confirmDraftField(previous.payment.terms)
    const net = previous.payment.conditions?.net
    if (!net || net.value?.kind !== 'relative')
      throw new Error('Expected net term')
    previous.payment.conditions!.net = {
      ...net,
      status: 'user-confirmed',
      value: {
        ...net.value,
        anchor: selectedPaymentAnchor('invoice-date', previous.issueDate),
      },
    }
    const suggestion = netDueDateSuggestion(previous)!
    previous.payment.derivedDueDate = suggestion
    previous.dueDate = {
      value: suggestion.date,
      status: 'user-confirmed',
      extractionMethod: 'deterministic',
    }
    const changed = structuredClone(result.candidates)
    changed.dates[0]!.value = '2026-02-01'
    const next = mapExtractionResultToDraft(changed, previous, true)
    expect(next.issueDate).toMatchObject({
      value: '2026-01-01',
      competingEvidence: { value: '2026-02-01' },
    })
    expect(next.payment.conditions?.net?.status).toBe('uncertain')
    expect(next.payment.derivedDueDate).toBeUndefined()
    expect(next.dueDate.value).toBeUndefined()
  })
})
