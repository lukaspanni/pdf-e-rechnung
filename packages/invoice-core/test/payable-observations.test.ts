import { describe, expect, it } from 'vitest'
import {
  confirmPaymentReview,
  editDraftField,
  invoiceReviewBinding,
  parseVerifiedInvoice,
  unconditionalPayableObservations,
  unconditionalPaymentAmounts,
  verifyInvoiceDraft,
} from '../src/index'
import {
  reviewedProfileDraft,
  reviewedProfileInvoice,
} from './reviewed-profile-fixture'

describe('payable observations', () => {
  it.each([
    ['Zu zahlen: 69,00 EUR', [6900]],
    ['Restbetrag:\n69,00 EUR', [6900]],
    ['Restbetrag:\n69,00 EUR ohne Abzug', [6900]],
    ['Restbetrag:\n69,00 EUR bei Zahlung mit 2 % Skonto', [6900]],
    [
      'Restbetrag: 69,00 EUR. Bei Zahlung innerhalb von 10 Tagen 2% Skonto',
      [6900],
    ],
    ['Restbetrag: 69,00 EUR bei Zahlung mit 2 % Skonto', [6900]],
    ['Skonto möglich, Zu zahlen: 69,00 EUR', [6900]],
    ['Skonto möglich\nZahlbetrag: 69,00 EUR', [6900]],
    [
      'Zahlbetrag: 67,62 EUR bei 2 % Skonto, ohne Abzug zu zahlen: 69,00 EUR',
      [6900],
    ],
    [
      'Zahlbetrag: 67,62 EUR bei 2 % Skonto, Restbetrag: 69,00 EUR ohne Abzug',
      [6900],
    ],
    [
      'Zahlbetrag: 67,62 EUR bei 2 % Skonto, regulär zu zahlen: 69,00 EUR',
      [6900],
    ],
    ['Zahlbetrag: 67,62 EUR (bei 2 % Skonto), Restbetrag: 69,00 EUR', [6900]],
    [
      'Bei Zahlung mit 2 % Skonto: Restbetrag: 67,62 EUR; regulär zu zahlen: 69,00 EUR',
      [6900],
    ],
    ['Zahlbetrag: 67,62 EUR bei 2 % Skonto, Restbetrag: 69,00 EUR', [6900]],
    ['Zahlbetrag: 67,62 EUR bei 2,00 % Skonto, Restbetrag: 69,00 EUR', [6900]],
    [
      'Zahlbetrag: 67,62 EUR (bei 2,00 % Skonto), Restbetrag: 69,00 EUR',
      [6900],
    ],
    ['Zahlbetrag: 67,62 EUR bei 2.00 % Skonto, Restbetrag: 69,00 EUR', [6900]],
    ['Zahlbetrag: 349,86 EUR bei 2,00 % Skonto', []],
    ['Zahlbetrag: 349,86 EUR (2,00 % Skonto)', []],
    [
      'Zahlbetrag: 349,86 EUR (bei Zahlung innerhalb von 10 Tagen mit 2 % Skonto)',
      [],
    ],
    [
      'Zahlbetrag: 349,86 EUR (2 % Skonto bei Zahlung innerhalb von 10 Tagen)',
      [],
    ],
    ['Zahlbetrag: 349,86 EUR (2 % Skonto)', []],
    ['Zahlbetrag: 69,00 EUR (ohne 2 % Skonto)', [6900]],
    ['Zahlbetrag: 69,00 EUR (ohne 2,00 % Skonto)', [6900]],
    ['Bei Zahlung mit 2 % Skonto: Restbetrag: 349,86 EUR', []],
    [
      'Bei Zahlung mit 2 % Skonto: Restbetrag: 349,86 EUR; ohne Abzug zu zahlen: 69,00 EUR',
      [6900],
    ],
    [
      '2 % Skonto bei Zahlung innerhalb von 10 Tagen\nZahlbetrag: 349,86 EUR',
      [],
    ],
    [
      'Bei Zahlung innerhalb von 10 Tagen 2 % Skonto.\nZahlbetrag: 349,86 EUR',
      [],
    ],
    [
      '2 % Skonto bei Zahlung innerhalb von 10 Tagen.\nohne Abzug zu zahlen: 69,00 EUR',
      [6900],
    ],
    [
      'Bei Zahlung innerhalb von 10 Tagen 2% Skonto\nZahlbetrag: 349,86 EUR',
      [],
    ],
    [
      'Bei Zahlung innerhalb von 10 Tagen 2% Skonto\nZahlbetrag: 349,86 EUR\nRestbetrag: 69,00 EUR',
      [6900],
    ],
    [
      'Restbetrag: 69,00 EUR\nBei Zahlung innerhalb von 10 Tagen 2% Skonto\nZahlbetrag: 349,86 EUR',
      [6900],
    ],
    [
      'Bei Zahlung innerhalb von 10 Tagen 2% Skonto\nRestbetrag: 69,00 EUR',
      [6900],
    ],
    [
      'Bei Zahlung innerhalb von 10 Tagen 2% Skonto\nZahlbetrag ohne Skonto: 357,00 EUR',
      [35700],
    ],
    [
      'Zahlbetrag: 349,86 EUR bei Zahlung mit 2 % Skonto; ansonsten Zu zahlen: 69,00 EUR',
      [6900],
    ],
    [
      'Bei Zahlung mit 2 % Skonto: Zahlbetrag: 349,86 EUR und Zu zahlen: 69,00 EUR',
      [6900],
    ],
    [
      'Restbetrag: 69,00 EUR bei Zahlung mit 2 % Skonto; Zu zahlen: 357,00 EUR',
      [6900, 35700],
    ],
    ['Restbetrag:\n69,00 EUR Artikelnummer 123', []],
    ['Restbetrag:\n\n69,00 EUR', []],
    ['Vorauszahlung: 69,00 EUR', []],
  ])('recognizes local context in %s', (text, expected) => {
    expect(unconditionalPaymentAmounts(text)).toEqual(expected)
  })

  it('retains the unconditional qualifier in the source range', () => {
    const text =
      'Zahlbetrag: 67,62 EUR bei 2 % Skonto, Restbetrag: 69,00 EUR ohne Abzug'
    const [observation] = unconditionalPayableObservations(text)
    expect(observation?.minor).toBe(6900)
    expect(text.slice(observation?.start, observation?.end)).toBe(
      'Restbetrag: 69,00 EUR ohne Abzug',
    )
  })

  it.each([
    'Zu zahlen: 69,00 EUR',
    'Restbetrag:\n69,00 EUR',
    'Restbetrag: 69,00 EUR. Bei Zahlung innerhalb von 10 Tagen 2% Skonto',
    'Restbetrag: 69,00 EUR bei Zahlung mit 2 % Skonto',
    'Skonto möglich, Zu zahlen: 69,00 EUR',
    'Zahlbetrag: 67,62 EUR bei 2 % Skonto, ohne Abzug zu zahlen: 69,00 EUR',
    'Zahlbetrag: 67,62 EUR bei 2 % Skonto, Restbetrag: 69,00 EUR ohne Abzug',
    'Zahlbetrag: 67,62 EUR bei 2 % Skonto, regulär zu zahlen: 69,00 EUR',
    'Zahlbetrag: 67,62 EUR bei 2,00 % Skonto, Restbetrag: 69,00 EUR',
    'Bei Zahlung innerhalb von 10 Tagen 2% Skonto\nZahlbetrag: 349,86 EUR\nRestbetrag: 69,00 EUR',
  ])('blocks contradictory reviewed text: %s', (text) => {
    let draft = reviewedProfileDraft()
    draft.payment.terms = editDraftField(draft.payment.terms, text)
    draft.payment.printedPayable = editDraftField({ status: 'missing' }, 35700)
    draft = confirmPaymentReview(draft)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/widersprechenden/)
  })

  it.each([
    'Bei Zahlung innerhalb von 10 Tagen 2% Skonto\nZahlbetrag: 349,86 EUR',
    '2 % Skonto bei Zahlung innerhalb von 10 Tagen\nZahlbetrag: 349,86 EUR',
    'Bei Zahlung innerhalb von 10 Tagen 2 % Skonto.\nZahlbetrag: 349,86 EUR',
    'Bei Zahlung mit 2 % Skonto: Restbetrag: 349,86 EUR',
    'Zahlbetrag: 349,86 EUR (bei Zahlung innerhalb von 10 Tagen mit 2 % Skonto)',
    'Zahlbetrag: 349,86 EUR (2 % Skonto)',
    'Zahlbetrag: 349,86 EUR bei 2,00 % Skonto',
  ])(
    'accepts a conditional amount only after separate manual review: %s',
    (text) => {
      let draft = reviewedProfileDraft()
      draft.payment.terms = editDraftField(draft.payment.terms, text)
      expect(() => verifyInvoiceDraft(confirmPaymentReview(draft))).toThrow(
        /selbst.*eingeben/,
      )
      draft.payment.printedPayable = editDraftField(
        { status: 'missing' },
        35700,
      )
      expect(() => verifyInvoiceDraft(draft)).toThrow(/vergleichen/)
      draft = confirmPaymentReview(draft)
      expect(verifyInvoiceDraft(draft).grossTotalMinor).toBe(35700)
    },
  )

  it('rejects serialized ambiguous evidence even when its amount matches payable', () => {
    const invoice = reviewedProfileInvoice()
    const evidence = {
      ...invoice.review.payment.evidence,
      observations: [
        {
          amountMinor: 35700,
          source: {
            page: 1,
            sourceText: 'Restbetrag: 357,00\n69,00',
            sourceItemIds: ['label', 'same', 'below'],
          },
          ambiguous: true as const,
        },
      ],
    }
    const candidate = {
      ...invoice,
      review: {
        ...invoice.review,
        payment: { ...invoice.review.payment, evidence },
      },
    }
    candidate.review.payment.binding = invoiceReviewBinding(candidate)
    expect(() => parseVerifiedInvoice(candidate)).toThrow(/Mehrdeutige/)
  })
})
