import { describe, expect, it } from 'vitest'
import {
  confirmDraftField,
  netDueDateSuggestion,
  selectedPaymentAnchor,
} from '@app/invoice-core'
import { mapExtractionResultToDraft } from '../src/draft'
import { runInvoiceExtraction } from '../src/runner'

describe('payment terms re-extraction', () => {
  it('keeps reviewed wording but clears derived dates when new terms conflict', async () => {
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
    previous.payment.conditions!.net = confirmDraftField({
      ...net,
      value: {
        ...net.value,
        anchor: selectedPaymentAnchor('invoice-date', previous.issueDate),
      },
    })
    const suggestion = netDueDateSuggestion(previous)
    if (!suggestion) throw new Error('Expected due-date suggestion')
    previous.payment.derivedDueDate = suggestion
    previous.dueDate = {
      value: suggestion.date,
      status: 'user-confirmed',
      extractionMethod: 'deterministic',
    }

    const changed = structuredClone(result.candidates)
    const candidate = changed.paymentTerms[0]
    if (!candidate) throw new Error('Expected payment terms candidate')
    candidate.value = 'zahlbar innerhalb 45 Tagen ohne Abzug'
    const next = mapExtractionResultToDraft(changed, previous, true)
    expect(next.payment.terms.value).toBe(previous.payment.terms.value)
    expect(next.payment.terms.competingEvidence?.value).toBe(candidate.value)
    expect(next.payment.conditions?.net?.value).toMatchObject({
      days: 30,
      anchor: { kind: 'invoice-date', date: '2026-01-01' },
    })
    expect(netDueDateSuggestion(next)).toBeUndefined()
    expect(next.payment.derivedDueDate).toBeUndefined()
    expect(next.dueDate.value).toBeUndefined()
  })
})
