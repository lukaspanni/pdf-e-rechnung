import { describe, expect, it } from 'vitest'
import {
  confirmPaymentReview,
  editDraftField,
  validateInvoiceDraft,
  verifyInvoiceDraft,
} from '../src/index'
import { reviewedProfileDraft } from './reviewed-profile-fixture'
import type { InvoiceDraft } from '../src/index'

function reviewed(): InvoiceDraft {
  const draft = reviewedProfileDraft()
  draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
  return confirmPaymentReview(draft)
}

function expectParity(draft: InvoiceDraft, path: string, message: string) {
  expect(validateInvoiceDraft(draft)).toContainEqual({
    path,
    message,
    severity: 'error',
  })
  expect(() => verifyInvoiceDraft(draft)).toThrow(message)
}

describe('shared payment review issues', () => {
  it('keeps payable failures and retained evidence in parity', () => {
    const source = { page: 1, sourceText: 'Zahlbetrag', sourceItemIds: ['p'] }
    const cases: Array<[InvoiceDraft, string]> = []
    const missing = reviewed()
    delete missing.payment.printedPayable
    cases.push([missing, 'Unbedingten Zahlbetrag selbst aus der PDF eingeben.'])
    const mismatch = reviewed()
    mismatch.payment.printedPayable!.value = 1
    cases.push([
      mismatch,
      'Zahlbetrag weicht von der Bruttosumme ab; Anzahlungen und Rundungen werden nicht unterstützt.',
    ])
    const ambiguous = reviewed()
    ambiguous.payment.payableObservations = [
      { amountMinor: 35700, source, ambiguous: true },
    ]
    cases.push([
      ambiguous,
      'Mehrdeutige Zuordnung eines Zahlbetrags in der PDF; Export nicht unterstützt.',
    ])
    const contradictory = reviewed()
    contradictory.payment.payableObservations = [{ amountMinor: 1, source }]
    cases.push([
      contradictory,
      'Zahlungsdaten enthalten einen widersprechenden unbedingten Zahlbetrag. Rechnung und Zahlungsdaten prüfen; Export nicht unterstützt.',
    ])
    const stale = reviewed()
    stale.payment.reviewBinding = 'stale'
    cases.push([
      stale,
      'Bruttosumme, Währung, unbedingten Zahlbetrag und Zahlungsdaten mit der aktuellen PDF vergleichen und bestätigen.',
    ])
    for (const [draft, message] of cases)
      expectParity(draft, 'payment.printedPayable', message)
    expect(verifyInvoiceDraft(reviewed()).review?.payment.payableMinor).toBe(
      35700,
    )
  })

  it('shares deadline issues while preserving visible versus resolved values', () => {
    const draft = reviewed()
    draft.dueDate = { status: 'missing' }
    draft.payment.terms = { status: 'missing' }
    const message =
      'BR-CO-25: Bei positivem Zahlbetrag Fälligkeit oder Zahlungsbedingungen angeben.'
    expectParity(draft, 'payment.terms', message)
    draft.grossTotalMinor.status = 'extracted'
    expect(validateInvoiceDraft(draft)).toContainEqual({
      path: 'payment.terms',
      message,
      severity: 'error',
    })
    expect(() => verifyInvoiceDraft(draft)).not.toThrow(message)
    draft.grossTotalMinor.status = 'user-confirmed'
    draft.dueDate = { value: '2026-04-20', status: 'extracted' }
    expect(validateInvoiceDraft(draft)).not.toContainEqual({
      path: 'payment.terms',
      message,
      severity: 'error',
    })
    expect(() => verifyInvoiceDraft(draft)).toThrow(
      'Eine optionale Angabe muss vor dem Export geprüft werden.',
    )
  })

  it('shares anchor issues without changing verifier or checklist ordering', () => {
    const draft = reviewed()
    draft.payment.terms = { status: 'missing' }
    draft.dueDate = { status: 'missing' }
    draft.payment.conditions = {
      discount: {
        value: {
          kind: 'relative',
          days: 10,
          percentBasisPoints: 200,
          anchor: { kind: 'receipt-date' },
        },
        status: 'user-confirmed',
      },
      net: {
        value: { kind: 'relative', days: 30, anchor: { kind: 'receipt-date' } },
        status: 'user-confirmed',
      },
    }
    const issues = validateInvoiceDraft(draft)
    const deadline = issues.findIndex(
      (issue) =>
        issue.path === 'payment.terms' && issue.message.startsWith('BR-CO-25'),
    )
    const discount = issues.findIndex(
      (issue) =>
        issue.path === 'payment.conditions.discount' &&
        issue.message.includes('Datum'),
    )
    const net = issues.findIndex(
      (issue) =>
        issue.path === 'payment.conditions.net' &&
        issue.message.includes('Datum'),
    )
    expect(deadline).toBeGreaterThanOrEqual(0)
    expect(discount).toBeGreaterThan(deadline)
    expect(net).toBeGreaterThan(discount)
    expect(() => verifyInvoiceDraft(draft)).toThrow(issues[discount]!.message)
    draft.payment.conditions.discount = undefined
    expectParity(draft, 'payment.conditions.net', issues[net]!.message)
  })
})
