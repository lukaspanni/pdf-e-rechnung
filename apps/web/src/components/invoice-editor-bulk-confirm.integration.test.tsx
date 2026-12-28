import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import { InvoiceEditor } from './invoice-editor'
import { useInvoiceBulkConfirmation } from './invoice-editor-bulk-confirm-state'
import type { CompletedReview } from './invoice-editor-review'
import type { InvoiceDraft } from '@app/invoice-core'

function reviewableInvoice(): InvoiceDraft {
  const draft = createInvoiceDraft()
  draft.number = { value: 'INV-BULK-1', status: 'extracted' }
  draft.currency = { value: 'EUR', status: 'extracted' }
  draft.seller.name = { value: 'Verkäufer GmbH', status: 'extracted' }
  draft.seller.street = {
    value: 'Musterstraße 1',
    status: 'extracted',
    competingEvidence: { value: 'Musterstraße 2' },
  }
  draft.buyer.name = { value: 'Käufer GmbH', status: 'extracted' }
  draft.lines = [
    {
      description: { value: 'Leistung', status: 'extracted' },
      quantity: { value: 1, status: 'user-confirmed' },
      unitCode: { value: 'C62', status: 'user-confirmed' },
      unitPriceMinor: { value: 100, status: 'user-confirmed' },
      netAmountMinor: { value: 100, status: 'user-confirmed' },
      vatRateBasisPoints: { value: 1900, status: 'user-confirmed' },
    },
  ]
  draft.vatBreakdown = [
    {
      rateBasisPoints: { value: 1900, status: 'extracted' },
      taxableAmountMinor: { value: 100, status: 'user-confirmed' },
      taxAmountMinor: { value: 19, status: 'user-confirmed' },
    },
  ]
  draft.netTotalMinor = { value: 100, status: 'user-confirmed' }
  draft.taxTotalMinor = { value: 19, status: 'user-confirmed' }
  draft.grossTotalMinor = { value: 119, status: 'extracted' }
  draft.payment.iban = {
    value: 'DE89370400440532013000',
    status: 'extracted',
  }
  draft.payment.printedPayable = { value: 119, status: 'extracted' }
  return draft
}

describe('invoice section bulk confirmation', () => {
  it('counts at render and snapshots only on click; invalid line targets fail closed', () => {
    const draft = reviewableInvoice()
    const applyUpdate = vi.fn()
    const stringify = vi.spyOn(JSON, 'stringify')
    try {
      const { result } = renderHook(() => {
        const [, setCompletedReviews] = useState<Map<string, CompletedReview>>(
          new Map(),
        )
        return useInvoiceBulkConfirmation({
          draft,
          reviewQueue: [],
          validationIssues: [],
          applyUpdate,
          setCompletedReviews,
        })
      })

      // @ts-expect-error line-scoped controls require an explicit position
      const unscoped = result.current('lines')
      expect(unscoped.eligibleCount).toBe(0)
      const outOfRange = result.current('lines', draft.lines.length)
      expect(outOfRange.eligibleCount).toBe(0)
      const scoped = result.current('lines', 0)
      expect(scoped.eligibleCount).toBe(1)
      expect(stringify).not.toHaveBeenCalled()

      act(() => {
        unscoped.onConfirm()
        outOfRange.onConfirm()
      })
      expect(applyUpdate).not.toHaveBeenCalled()

      act(() => scoped.onConfirm())
      expect(applyUpdate).toHaveBeenCalledTimes(1)
      expect(stringify).toHaveBeenCalled()
      expect(draft.lines[0]?.description.status).toBe('extracted')
    } finally {
      stringify.mockRestore()
    }
  })

  it('confirms eligible values in every ordinary section and leaves safety reviews separate', () => {
    const state = { draft: reviewableInvoice() }
    function Editor() {
      const [draft, setDraft] = useState(state.draft)
      return (
        <InvoiceEditor
          draft={draft}
          onChange={(next) => {
            state.draft = next
            setDraft(next)
          }}
        />
      )
    }

    const { container } = render(<Editor />)
    const controls = [
      ['Allgemein', 2, ['invoice-number-confirm', 'invoice-currency-confirm']],
      ['Rechnungssteller', 1, ['invoice-seller-name-confirm']],
      ['Rechnungsempfänger', 1, ['invoice-buyer-name-confirm']],
      ['Position 1', 1, ['invoice-lines-0-description-confirm']],
      [
        'Umsatzsteueraufschlüsselung',
        1,
        ['invoice-vatBreakdown-0-rateBasisPoints-confirm'],
      ],
      ['Summen', 1, ['invoice-grossTotalMinor-confirm']],
      ['Zahlung', 1, ['invoice-payment-iban-confirm']],
    ] as const

    for (const [title, count, fieldConfirmIds] of controls) {
      const control = screen.getByRole('button', {
        name: `Prüfbare Felder in ${title} bestätigen: ${count}`,
      })
      expect(control).toHaveTextContent(
        count === 1
          ? '1 prüfbares Feld bestätigen'
          : `${count} prüfbare Felder bestätigen`,
      )
      fireEvent.click(control)
      for (const id of fieldConfirmIds)
        expect(container.querySelector(`#${id}`)).not.toBeInTheDocument()
    }
    expect(
      screen.queryByRole('button', {
        name: /Prüfbare Felder in Rechnungspositionen bestätigen/,
      }),
    ).not.toBeInTheDocument()

    expect(state.draft.number.status).toBe('user-confirmed')
    expect(state.draft.currency.status).toBe('user-confirmed')
    expect(state.draft.seller.name.status).toBe('user-confirmed')
    expect(state.draft.buyer.name.status).toBe('user-confirmed')
    expect(state.draft.lines[0]?.description.status).toBe('user-confirmed')
    expect(state.draft.vatBreakdown[0]?.rateBasisPoints.status).toBe(
      'user-confirmed',
    )
    expect(state.draft.grossTotalMinor.status).toBe('user-confirmed')
    expect(state.draft.payment.iban.status).toBe('user-confirmed')

    const checklist = screen.getByRole('region', { name: 'Prüfcheckliste' })
    expect(
      within(checklist).getByRole('button', {
        name: /Rechnungsnummer: .*erledigt/,
      }),
    ).toBeInTheDocument()
    expect(state.draft.seller.street.status).toBe('extracted')
    expect(state.draft.seller.street.competingEvidence).toEqual({
      value: 'Musterstraße 2',
    })
    expect(
      screen.getByRole('button', {
        name: 'Aktuellen Wert trotz PDF bestätigen: Straße (Rechnungssteller)',
      }),
    ).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Aktuellen Wert trotz PDF bestätigen: Straße (Rechnungssteller)',
      }),
    )
    expect(state.draft.seller.street.status).toBe('user-confirmed')
    expect(state.draft.seller.street.pdfEvidence).toMatchObject({
      value: 'Musterstraße 2',
    })

    expect(
      screen.getByRole('button', {
        name: /Brutto, Währung, Zahlbetrag und Zahlungsdaten mit aktueller PDF verglichen/,
      }),
    ).toBeInTheDocument()
    expect(state.draft.payment.reviewBinding).toBeUndefined()
  })

  it('does not confirm zero-VAT category or satisfy its dedicated review', () => {
    const draft = createInvoiceDraft()
    draft.zeroVatCategory = { value: 'Z', status: 'uncertain' }
    draft.lines = [
      {
        description: { value: 'Leistung', status: 'user-confirmed' },
        quantity: { value: 1, status: 'user-confirmed' },
        unitCode: { value: 'C62', status: 'user-confirmed' },
        unitPriceMinor: { value: 100, status: 'user-confirmed' },
        netAmountMinor: { value: 100, status: 'user-confirmed' },
        vatRateBasisPoints: { value: 0, status: 'user-confirmed' },
      },
    ]
    draft.vatBreakdown = [
      {
        rateBasisPoints: { value: 0, status: 'extracted' },
        taxableAmountMinor: { value: 100, status: 'user-confirmed' },
        taxAmountMinor: { value: 0, status: 'user-confirmed' },
      },
    ]
    const state = { draft }
    function Editor() {
      const [current, setCurrent] = useState(state.draft)
      return (
        <InvoiceEditor
          draft={current}
          onChange={(next) => {
            state.draft = next
            setCurrent(next)
          }}
        />
      )
    }
    render(<Editor />)

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Prüfbare Felder in Umsatzsteueraufschlüsselung bestätigen: 1',
      }),
    )

    expect(state.draft.vatBreakdown[0]?.rateBasisPoints.status).toBe(
      'user-confirmed',
    )
    expect(state.draft.zeroVatCategory?.status).toBe('uncertain')
    expect(state.draft.zeroVatReviewBinding).toBeUndefined()
    expect(
      screen.getByRole('button', {
        name: 'Kategorie, Grund und 0-%-Positionen mit der PDF geprüft',
      }),
    ).toBeInTheDocument()
  })

  it('does not advertise missing, invalid, or profile-origin values as eligible', () => {
    const draft = createInvoiceDraft()
    draft.issueDate = { value: '2026-02-30', status: 'extracted' }
    draft.seller.name = {
      value: 'Vorschlag GmbH',
      status: 'profile-suggested',
      origin: 'settings-profile',
    }
    render(<InvoiceEditor draft={draft} onChange={vi.fn()} />)

    expect(
      screen.queryByRole('button', {
        name: /Prüfbare Felder in Allgemein bestätigen/,
      }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', {
        name: /Prüfbare Felder in Rechnungssteller bestätigen/,
      }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Bestätigen: Rechnungsdatum' }),
    ).toBeInTheDocument()
  })

  it('keeps invoice-date synchronization and leaves clause review separate', () => {
    const draft = createInvoiceDraft()
    draft.issueDate = { value: '2026-02-01', status: 'extracted' }
    draft.payment.terms = { value: '30 Tage netto', status: 'user-confirmed' }
    draft.payment.conditions = {
      net: {
        value: {
          kind: 'relative',
          days: 30,
          anchor: { kind: 'invoice-date' },
        },
        status: 'uncertain',
      },
    }
    const state = { draft }
    function Editor() {
      const [current, setCurrent] = useState(state.draft)
      return (
        <InvoiceEditor
          draft={current}
          onChange={(next) => {
            state.draft = next
            setCurrent(next)
          }}
        />
      )
    }
    render(<Editor />)

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Prüfbare Felder in Allgemein bestätigen: 1',
      }),
    )

    expect(state.draft.issueDate.status).toBe('user-confirmed')
    expect(state.draft.payment.conditions?.net?.value).toMatchObject({
      anchor: { kind: 'invoice-date', date: '2026-02-01' },
    })
    expect(state.draft.payment.conditions?.net?.status).toBe('uncertain')
  })

  it('does not confirm changed values or fields that became eligible after the click', () => {
    const initial = createInvoiceDraft()
    initial.number = { value: 'INV-ORIGINAL', status: 'extracted' }
    initial.currency = { value: 'EUR', status: 'user-confirmed' }
    const updates: Array<(current: InvoiceDraft) => InvoiceDraft> = []
    const onUpdate = (update: (current: InvoiceDraft) => InvoiceDraft) =>
      updates.push(update)
    const onChange = vi.fn()
    const { rerender } = render(
      <InvoiceEditor draft={initial} onChange={onChange} onUpdate={onUpdate} />,
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Prüfbare Felder in Allgemein bestätigen: 1',
      }),
    )

    const latest = structuredClone(initial)
    latest.number = { value: 'INV-CHANGED', status: 'extracted' }
    latest.currency = { value: 'EUR', status: 'extracted' }
    latest.dueDate = { value: '2026-03-31', status: 'extracted' }
    const updated = updates[0]?.(latest)
    if (!updated) throw new Error('Expected the delayed section update')
    rerender(
      <InvoiceEditor draft={updated} onChange={onChange} onUpdate={onUpdate} />,
    )

    expect(updated.number).toMatchObject({
      value: 'INV-CHANGED',
      status: 'extracted',
    })
    expect(updated.currency.status).toBe('extracted')
    expect(updated.dueDate.status).toBe('extracted')
    const checklist = screen.getByRole('region', { name: 'Prüfcheckliste' })
    expect(
      within(checklist).queryByRole('button', {
        name: /Rechnungsnummer: .*erledigt/,
      }),
    ).not.toBeInTheDocument()
  })

  it('remaps a reordered line by its unique source and skips newly eligible rows', () => {
    const initial = createInvoiceDraft()
    const makeLine = (description: string, sourceId: string) => ({
      occurrence: { page: 1, sourceItemIds: [sourceId] },
      description: {
        value: description,
        status:
          description === 'Line A'
            ? ('extracted' as const)
            : ('user-confirmed' as const),
      },
      quantity: { value: 1, status: 'user-confirmed' as const },
      unitCode: { value: 'C62', status: 'user-confirmed' as const },
      unitPriceMinor: { value: 100, status: 'user-confirmed' as const },
      netAmountMinor: { value: 100, status: 'user-confirmed' as const },
      vatRateBasisPoints: { value: 1900, status: 'user-confirmed' as const },
    })
    initial.lines = [
      makeLine('Line A', 'source-a'),
      makeLine('Line B', 'source-b'),
    ]
    const updates: Array<(current: InvoiceDraft) => InvoiceDraft> = []
    const onUpdate = (update: (current: InvoiceDraft) => InvoiceDraft) =>
      updates.push(update)
    const onChange = vi.fn()
    const { rerender } = render(
      <InvoiceEditor draft={initial} onChange={onChange} onUpdate={onUpdate} />,
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Prüfbare Felder in Position 1 bestätigen: 1',
      }),
    )

    const latest = structuredClone(initial)
    const lineA = latest.lines[0]
    const lineB = latest.lines[1]
    if (!lineA || !lineB) throw new Error('Expected both source lines')
    lineB.description = { value: 'Line B updated', status: 'extracted' }
    latest.lines = [lineB, lineA]
    const updated = updates[0]?.(latest)
    if (!updated) throw new Error('Expected the delayed section update')
    rerender(
      <InvoiceEditor draft={updated} onChange={onChange} onUpdate={onUpdate} />,
    )

    expect(updated.lines[0]?.description).toMatchObject({
      value: 'Line B updated',
      status: 'extracted',
    })
    expect(updated.lines[1]?.description).toMatchObject({
      value: 'Line A',
      status: 'user-confirmed',
    })
    const checklist = screen.getByRole('region', { name: 'Prüfcheckliste' })
    expect(
      within(checklist).getByRole('button', {
        name: /Position 2 · Bezeichnung: .*erledigt/,
      }),
    ).toBeInTheDocument()
    expect(
      within(checklist).queryByRole('button', {
        name: /Position 1 · Bezeichnung: .*erledigt/,
      }),
    ).not.toBeInTheDocument()
  })

  it('discards pending checklist attribution when a line is replaced before a later manual confirm', () => {
    const initial = createInvoiceDraft()
    initial.lines = [
      {
        occurrence: { page: 1, sourceItemIds: ['old-line'] },
        description: { value: 'Same label', status: 'extracted' },
        quantity: { value: 1, status: 'user-confirmed' },
        unitCode: { value: 'C62', status: 'user-confirmed' },
        unitPriceMinor: { value: 100, status: 'user-confirmed' },
        netAmountMinor: { value: 100, status: 'user-confirmed' },
        vatRateBasisPoints: { value: 1900, status: 'user-confirmed' },
      },
    ]
    const state = { draft: initial }
    const updates: Array<(current: InvoiceDraft) => InvoiceDraft> = []
    let delayNextUpdate = true
    let updateDraft: (
      next: InvoiceDraft | ((current: InvoiceDraft) => InvoiceDraft),
    ) => void = () => {}
    function Editor() {
      const [draft, setDraft] = useState(state.draft)
      updateDraft = (next) => setDraft(next)
      return (
        <InvoiceEditor
          draft={draft}
          onChange={(next) => {
            state.draft = next
            setDraft(next)
          }}
          onUpdate={(update) => {
            if (delayNextUpdate) {
              delayNextUpdate = false
              updates.push(update)
              return
            }
            setDraft((current) => {
              const next = update(current)
              state.draft = next
              return next
            })
          }}
        />
      )
    }
    render(<Editor />)

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Prüfbare Felder in Position 1 bestätigen: 1',
      }),
    )
    expect(updates).toHaveLength(1)

    const replacement = structuredClone(initial)
    replacement.lines[0] = {
      ...replacement.lines[0]!,
      occurrence: { page: 1, sourceItemIds: ['new-line'] },
      description: { value: 'Same label', status: 'extracted' },
    }
    state.draft = replacement
    act(() => updateDraft(replacement))

    const checklist = screen.getByRole('region', { name: 'Prüfcheckliste' })
    expect(
      within(checklist).getByRole('button', {
        name: /Position 1 · Bezeichnung: Erkannter Wert muss bestätigt oder bearbeitet werden/,
      }),
    ).toBeInTheDocument()
    expect(
      within(checklist).queryByRole('button', {
        name: /Position 1 · Bezeichnung: .*erledigt/,
      }),
    ).not.toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', {
        name: /Bestätigen: Bezeichnung 1/,
      }),
    )
    expect(state.draft.lines[0]?.description.status).toBe('user-confirmed')
    expect(
      within(checklist).getByRole('button', {
        name: /Position 1 · Bezeichnung: .*erledigt/,
      }),
    ).toBeInTheDocument()
  })

  it('re-derives section membership and validation inside a delayed update', () => {
    const initial = reviewableInvoice()
    const updates: Array<(current: InvoiceDraft) => InvoiceDraft> = []
    const onUpdate = (update: (current: InvoiceDraft) => InvoiceDraft) =>
      updates.push(update)
    const onChange = vi.fn()
    const { rerender } = render(
      <InvoiceEditor draft={initial} onChange={onChange} onUpdate={onUpdate} />,
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Prüfbare Felder in Allgemein bestätigen: 2',
      }),
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Prüfbare Felder in Position 1 bestätigen: 1',
      }),
    )
    expect(updates).toHaveLength(2)

    const latest = structuredClone(initial)
    latest.number = { value: '', status: 'extracted' }
    latest.lines = []

    const updated = updates.reduce((current, update) => update(current), latest)
    rerender(
      <InvoiceEditor draft={updated} onChange={onChange} onUpdate={onUpdate} />,
    )

    expect(updated.number.status).toBe('extracted')
    expect(updated.currency.status).toBe('user-confirmed')
    expect(updated.lines).toHaveLength(0)
    const checklist = screen.getByRole('region', { name: 'Prüfcheckliste' })
    expect(
      within(checklist).queryByRole('button', {
        name: /Rechnungsnummer: .*erledigt/,
      }),
    ).not.toBeInTheDocument()
    expect(
      within(checklist).getByRole('button', {
        name: /Währung: .*erledigt/,
      }),
    ).toBeInTheDocument()
    expect(
      within(checklist).queryByRole('button', {
        name: /Position 1 · Bezeichnung: .*erledigt/,
      }),
    ).not.toBeInTheDocument()
  })
})
