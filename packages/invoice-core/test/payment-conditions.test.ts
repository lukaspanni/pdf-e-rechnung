import { describe, expect, it } from 'vitest'
import {
  confirmDraftField,
  createInvoiceDraft,
  draftPaymentConditions,
  editDraftField,
  invalidateDerivedDueDate,
  netDueDateSuggestion,
  parsePaymentConditions,
  paymentConditionsSchema,
  refreshPaymentConditions,
} from '../src/index'

describe('payment conditions', () => {
  it('highlights the recognized clause, not earlier payment wording', () => {
    const lines = [
      'Skonto nach Vereinbarung',
      'innerhalb 10 Tagen',
      '2 % Skonto',
      'zahlbar nach Vereinbarung',
      '30 Tage netto',
    ]
    const text = lines.join('\n')
    const textSegments = lines.map((line, index) => {
      const start = text.indexOf(line)
      return {
        start,
        end: start + line.length,
        itemId: `line-${index}`,
        boundingBox: { x: 10, y: 100 - index * 10, width: 100, height: 8 },
      }
    })
    const conditions = draftPaymentConditions({
      value: text,
      extractedValue: text,
      extractionMethod: 'deterministic',
      status: 'extracted',
      source: { page: 1, sourceText: text, sourceItemIds: textSegments.map((part) => part.itemId), textSegments },
    })
    expect(conditions?.discount?.source).toMatchObject({
      sourceText: 'innerhalb 10 Tagen\n2 % Skonto',
      sourceItemIds: ['line-1', 'line-2'],
      boundingBox: { x: 10, y: 80, width: 100, height: 18 },
    })
    expect(conditions?.net?.source).toMatchObject({
      sourceText: '30 Tage netto',
      sourceItemIds: ['line-4'],
    })
  })

  it('falls back to the full evidence when source wording does not parse to the same clause', () => {
    const value = '30 Tage netto'
    const source = { page: 1, sourceText: '45 Tage netto', sourceItemIds: ['source'] }
    const conditions = draftPaymentConditions({
      value,
      extractedValue: value,
      extractionMethod: 'deterministic',
      status: 'extracted',
      source,
    })
    expect(conditions?.net?.value).toMatchObject({ days: 30, anchor: { kind: 'unknown' } })
    expect(conditions?.net?.source).toEqual(source)
  })

  it('uses independent source ranges for inline alternatives after a label', () => {
    const discount = 'innerhalb 10 Tagen nach Rechnungsdatum 2 % Skonto,'
    const net = '30 Tage netto nach Rechnungseingang'
    const value = `${discount} ansonsten ${net}`
    const sourceText = `Zahlungsbedingungen: ${value}`
    const discountStart = sourceText.indexOf(discount)
    const netStart = sourceText.indexOf(net)
    const conditions = draftPaymentConditions({
      value,
      extractedValue: value,
      status: 'extracted',
      extractionMethod: 'deterministic',
      source: {
        page: 1,
        sourceText,
        sourceItemIds: ['discount', 'net'],
        provenance: { source: 'pdf-text', pluginId: 'payment-terms' },
        textSegments: [
          { start: discountStart, end: discountStart + discount.length, itemId: 'discount' },
          { start: netStart, end: netStart + net.length, itemId: 'net' },
        ],
      },
    })
    expect(conditions?.discount).toMatchObject({
      status: 'uncertain',
      value: { days: 10, anchor: { kind: 'invoice-date' } },
      source: { sourceItemIds: ['discount'], provenance: { pluginId: 'payment-terms' } },
    })
    expect(conditions?.net).toMatchObject({
      status: 'uncertain',
      value: { days: 30, anchor: { kind: 'receipt-date' } },
      source: { sourceItemIds: ['net'], provenance: { pluginId: 'payment-terms' } },
    })
  })

  it('only suggests a net date after explicit anchor and term confirmation', () => {
    let draft = createInvoiceDraft()
    draft.payment.terms = {
      value: 'innerhalb 10 Tagen 2 % Skonto, ansonsten 30 Tage netto',
      status: 'user-confirmed',
    }
    draft = refreshPaymentConditions(draft)
    expect(netDueDateSuggestion(draft)).toBeUndefined()
    const net = draft.payment.conditions!.net!
    draft.payment.conditions!.net = {
      ...net,
      value: {
        ...net.value!,
        anchor: { kind: 'receipt-date', date: '2026-01-01' },
      },
    }
    expect(netDueDateSuggestion(draft)).toBeUndefined()
    draft.payment.conditions!.net = confirmDraftField(
      draft.payment.conditions!.net,
    )
    const suggestion = netDueDateSuggestion(draft)!
    expect(suggestion.date).toBe('2026-01-31')
    draft.payment.derivedDueDate = suggestion
    draft.dueDate = {
      value: suggestion.date,
      status: 'user-confirmed',
      extractionMethod: 'deterministic',
    }
    draft.payment.conditions!.net.value!.anchor = {
      kind: 'other',
      date: '2026-02-01',
    }
    const invalidated = invalidateDerivedDueDate(draft)
    expect(invalidated.dueDate).toEqual({ status: 'missing' })
    expect(invalidated.payment.derivedDueDate).toBeUndefined()
    draft.dueDate = {
      value: '2026-02-09',
      status: 'user-edited',
      extractionMethod: 'user',
    }
    expect(invalidateDerivedDueDate(draft).dueDate.value).toBe('2026-02-09')
  })

  it('validates fields and refuses ambiguous periods', () => {
    expect(
      parsePaymentConditions('10 Tage 2 % Skonto, 20 Tage 3 % Skonto'),
    ).toBeUndefined()
    expect(
      paymentConditionsSchema.safeParse({
        net: { kind: 'relative', days: 0, anchor: { kind: 'unknown' } },
      }).success,
    ).toBe(false)
    expect(
      paymentConditionsSchema.safeParse({
        discount: {
          kind: 'relative',
          days: 10,
          percentBasisPoints: 10001,
          anchor: { kind: 'unknown' },
        },
      }).success,
    ).toBe(false)
    expect(
      paymentConditionsSchema.safeParse({
        net: {
          kind: 'relative',
          days: 30,
          anchor: { kind: 'other', date: '2026-02-30' },
        },
      }).success,
    ).toBe(false)
  })

  it('only captures printed amounts and does not infer a missing discount', () => {
    expect(
      parsePaymentConditions(
        'innerhalb 10 Tagen 2 % Skonto Skontobetrag: 2,38 EUR Zahlbetrag mit Skonto: 116,62 EUR\n30 Tage netto Zahlbetrag ohne Skonto: 119,00 EUR',
      ),
    ).toMatchObject({
      discountAmountMinor: 238,
      discountedPayableAmountMinor: 11662,
      netPayableAmountMinor: 11900,
    })
    const onlyOne = parsePaymentConditions(
      'innerhalb 10 Tagen 2 % Skonto 116,62 EUR\n30 Tage netto 119,00 EUR',
    )
    expect(onlyOne?.discountAmountMinor).toBeUndefined()
    expect(onlyOne?.discountedPayableAmountMinor).toBeUndefined()
    expect(onlyOne?.netPayableAmountMinor).toBeUndefined()
    expect(
      parsePaymentConditions(
        'innerhalb 10 Tagen 2 % Skonto -2,38 EUR 116,62 EUR',
      )?.discountAmountMinor,
    ).toBeUndefined()
    expect(
      parsePaymentConditions(
        'innerhalb 10 Tagen 2 % Skonto, Skontobetrag: 2,38 EUR',
      )?.discountAmountMinor,
    ).toBe(238)
  })

  it('does not assign meaning to unlabelled or reversed monetary columns', () => {
    for (const text of [
      '10 Tage 2 % Skonto 2,38 EUR 116,62 EUR\n30 Tage netto 119,00 EUR',
      '10 Tage 2 % Skonto 116,62 EUR 2,38 EUR\n30 Tage netto 119,00 EUR',
    ]) {
      const parsed = parsePaymentConditions(text)
      expect(parsed?.discountAmountMinor).toBeUndefined()
      expect(parsed?.discountedPayableAmountMinor).toBeUndefined()
      expect(parsed?.netPayableAmountMinor).toBeUndefined()
    }
  })

  it('does not attach old PDF evidence to an amount after the terms are edited', () => {
    let draft = createInvoiceDraft()
    const text = '10 Tage 2 % Skonto Skontobetrag: 2,38 EUR'
    draft.payment.terms = { value: text, extractedValue: text, status: 'extracted', extractionMethod: 'deterministic', source: { page: 1, sourceText: text, sourceItemIds: ['synthetic'] } }
    draft = refreshPaymentConditions(draft)
    draft.payment.conditions!.discountAmountMinor = editDraftField(draft.payment.conditions!.discountAmountMinor!, 300)
    const previous = structuredClone(draft)
    draft.payment.terms = editDraftField(draft.payment.terms, '10 Tage 2 % Skonto Skontobetrag: 3,00 EUR')
    const changed = refreshPaymentConditions(draft, previous)
    expect(changed.payment.conditions?.discountAmountMinor).toMatchObject({ value: 300, status: 'user-edited' })
    expect(changed.payment.conditions?.discountAmountMinor?.source).toBeUndefined()
  })

  it('does not treat conditional discount deadlines as unconditional net deadlines', () => {
    for (const text of ['zahlbar innerhalb 10 Tagen mit 2 % Rabatt', 'zahlbar bis 31.01.2026 bei Vorauszahlung'])
      expect(parsePaymentConditions(text)?.net).toBeUndefined()
  })

  it('treats a net absolute deadline separately from the discount deadline', () => {
    let draft = createInvoiceDraft()
    draft.payment.terms = {
      value: 'bis 10.01.2026 2 % Skonto\nzahlbar bis 31.01.2026 netto',
      status: 'user-confirmed',
    }
    draft = refreshPaymentConditions(draft)
    expect(draft.payment.conditions?.discount?.value).toMatchObject({
      kind: 'absolute',
      date: '2026-01-10',
    })
    expect(netDueDateSuggestion(draft)).toBeUndefined()
    draft.payment.conditions!.discount = confirmDraftField(
      draft.payment.conditions!.discount!,
    )
    expect(netDueDateSuggestion(draft)).toBeUndefined()
    draft.payment.conditions!.net = confirmDraftField(
      draft.payment.conditions!.net!,
    )
    expect(netDueDateSuggestion(draft)?.date).toBe('2026-01-31')
    draft.payment.terms.value =
      'bis 10.01.2026 2 % Skonto\nzahlbar bis 28.02.2026 netto'
    expect(netDueDateSuggestion(draft)).toBeUndefined()
    expect(
      parsePaymentConditions('zahlbar bis 30.02.2026 netto'),
    ).toBeUndefined()
    expect(parsePaymentConditions('zahlbar bis 2026-01-31 netto')?.net).toEqual(
      { kind: 'absolute', date: '2026-01-31' },
    )
    expect(
      parsePaymentConditions('wenn gewünscht zahlbar bis 31.01.2026'),
    ).toBeUndefined()
  })

  it('keeps explicitly stated anchors separate and refuses a contradictory net anchor', () => {
    let draft = createInvoiceDraft()
    draft.payment.terms = {
      value:
        'innerhalb 10 Tagen nach Rechnungsdatum 2 % Skonto\n30 Tage netto nach Rechnungseingang',
      status: 'user-confirmed',
    }
    draft = refreshPaymentConditions(draft)
    expect(draft.payment.conditions?.discount?.value?.anchor.kind).toBe(
      'invoice-date',
    )
    expect(draft.payment.conditions?.net?.value?.anchor.kind).toBe(
      'receipt-date',
    )
    const net = draft.payment.conditions!.net!
    draft.payment.conditions!.net = {
      ...net,
      status: 'user-confirmed',
      value: { ...net.value!, anchor: { kind: 'other', date: '2026-01-01' } },
    }
    expect(netDueDateSuggestion(draft)).toBeUndefined()
  })

  it('handles leap years and requires confirmation of an invoice-date anchor', () => {
    let draft = createInvoiceDraft()
    draft.payment.terms = { value: '30 Tage netto', status: 'user-confirmed' }
    draft.issueDate = { value: '2024-02-01', status: 'extracted' }
    draft = refreshPaymentConditions(draft)
    const net = draft.payment.conditions!.net!
    draft.payment.conditions!.net = {
      ...net,
      value: {
        ...net.value!,
        anchor: { kind: 'invoice-date', date: '2024-02-01' },
      },
      status: 'user-confirmed',
    }
    expect(netDueDateSuggestion(draft)).toBeUndefined()
    draft.issueDate = confirmDraftField(draft.issueDate)
    expect(netDueDateSuggestion(draft)?.date).toBe('2024-03-02')
  })
})
