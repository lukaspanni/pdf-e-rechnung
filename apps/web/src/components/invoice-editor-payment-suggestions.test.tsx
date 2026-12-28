import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createInvoiceDraft, editDraftField } from '@app/invoice-core'
import { InvoicePayment } from './invoice-editor-payment'
import type { InvoiceDraft } from '@app/invoice-core'
import type {
  ApplyInvoiceUpdate,
  BindInvoiceField,
  BulkConfirmationControl,
  GetBulkConfirmationControl,
  SelectInvoiceField,
  UpdateInvoiceField,
} from './invoice-editor-types'
import type {
  BulkConfirmNonLineSection,
  BulkConfirmSection,
} from './invoice-editor-bulk-confirm'

function noBulkControl(
  section: BulkConfirmNonLineSection,
): BulkConfirmationControl
function noBulkControl(
  section: 'lines',
  lineIndex: number,
): BulkConfirmationControl
function noBulkControl(
  section: BulkConfirmSection,
  lineIndex?: number,
): BulkConfirmationControl {
  return section === 'lines'
    ? lineIndex === undefined
      ? { section, eligibleCount: 0, onConfirm: () => {} }
      : { section, lineIndex, eligibleCount: 0, onConfirm: () => {} }
    : { section, eligibleCount: 0, onConfirm: () => {} }
}

const bind: BindInvoiceField = (path, field) => ({
  path,
  field,
  onSelect: () => {},
  selected: false,
  invalid: false,
  issue: undefined,
  onConfirm: () => {},
})

const noopUpdate: UpdateInvoiceField = () => {}
const noopSelect: SelectInvoiceField = () => {}

function PaymentHarness({
  draft,
  applyUpdate,
  selectField = noopSelect,
}: {
  draft: InvoiceDraft
  applyUpdate: ApplyInvoiceUpdate
  selectField?: SelectInvoiceField
}) {
  return (
    <InvoicePayment
      draft={draft}
      sellerProfile={{}}
      bind={bind}
      update={noopUpdate}
      applyUpdate={applyUpdate}
      chooseAlternative={() => {}}
      selectField={selectField}
      completeReview={() => {}}
      issueMessages={new Map()}
      getBulkConfirmationControl={
        noBulkControl satisfies GetBulkConfirmationControl
      }
    />
  )
}

function draftWithGross(amountMinor: number): InvoiceDraft {
  const draft = createInvoiceDraft()
  draft.grossTotalMinor = { value: amountMinor, status: 'user-confirmed' }
  return draft
}

describe('printed payable suggestions', () => {
  it('defaults to gross without populating payable or confirming payment review', () => {
    const draft = draftWithGross(35701)
    const observation = {
      amountMinor: 35701,
      source: {
        page: 1,
        sourceText: 'Restbetrag: 357,01 EUR',
        sourceItemIds: ['payable'],
      },
    }
    draft.payment.payableObservations = [observation]
    const updates: Array<InvoiceDraft> = []
    const applyUpdate: ApplyInvoiceUpdate = (change) => {
      updates.push(change(draft))
    }
    render(<PaymentHarness draft={draft} applyUpdate={applyUpdate} />)

    expect(
      screen.getByLabelText('Unbedingter Zahlbetrag laut PDF'),
    ).toHaveValue('')
    expect(screen.getByLabelText('Zahlbetrag-Vorschlag')).toHaveValue('gross')
    expect(
      screen.getByText(
        'Unbestätigter Vorschlag aus Bruttosumme; nicht separat in der PDF geprüft.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Vorschlag übernehmen',
      }),
    ).toBeEnabled()
    expect(
      screen.getByRole('button', {
        name: 'Brutto, Währung, Zahlbetrag und Zahlungsdaten mit aktueller PDF verglichen',
      }),
    ).toBeDisabled()
    expect(updates).toHaveLength(0)
  })

  it('adopts an explicitly selected gross suggestion as exact minor units only', () => {
    const draft = draftWithGross(35701)
    const observation = {
      amountMinor: 35701,
      source: {
        page: 1,
        sourceText: 'Restbetrag: 357,01 EUR',
        sourceItemIds: ['payable'],
      },
    }
    draft.payment.payableObservations = [observation]
    draft.payment.reviewBinding = 'existing-review-value'
    let updated: InvoiceDraft | undefined
    const applyUpdate: ApplyInvoiceUpdate = (change) => {
      updated = change(draft)
    }
    const view = render(
      <PaymentHarness draft={draft} applyUpdate={applyUpdate} />,
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Vorschlag übernehmen',
      }),
    )

    expect(updated?.payment.printedPayable).toMatchObject({
      value: 35701,
      extractionMethod: 'user',
      status: 'user-edited',
    })
    expect(updated?.payment.printedPayable?.source).toBeUndefined()
    expect(updated?.payment.payableObservations).toEqual([observation])
    expect(updated?.payment.reviewBinding).toBe('existing-review-value')

    if (!updated) throw new Error('Suggestion was not adopted')
    view.rerender(<PaymentHarness draft={updated} applyUpdate={applyUpdate} />)
    expect(
      screen.getByRole('button', {
        name: 'Brutto, Währung, Zahlbetrag und Zahlungsdaten mit aktueller PDF verglichen',
      }),
    ).toBeEnabled()
    expect(
      screen.getByText(/nicht separat in der PDF geprüft/),
    ).toBeInTheDocument()
  })

  it.each([0, 1, 35701])(
    'preserves exact minor units for gross suggestion %i',
    (amountMinor) => {
      const draft = draftWithGross(amountMinor)
      let updated: InvoiceDraft | undefined
      const applyUpdate: ApplyInvoiceUpdate = (change) => {
        updated = change(draft)
      }
      render(<PaymentHarness draft={draft} applyUpdate={applyUpdate} />)

      expect(screen.getByLabelText('Zahlbetrag-Vorschlag')).toHaveValue('gross')
      expect(
        screen.getByRole('option', { name: /Bruttosumme/ }),
      ).toHaveTextContent(amountMinor === 0 ? /0,00/ : /€|EUR/)
      fireEvent.click(
        screen.getByRole('button', {
          name: 'Vorschlag übernehmen',
        }),
      )

      expect(updated?.payment.printedPayable?.value).toBe(amountMinor)
    },
  )

  it('formats a supported non-EUR invoice currency', () => {
    const draft = draftWithGross(123456)
    draft.currency = { value: 'CHF', status: 'user-confirmed' }
    render(<PaymentHarness draft={draft} applyUpdate={() => {}} />)

    expect(
      screen.getByRole('option', { name: /Bruttosumme/ }),
    ).toHaveTextContent(/1\.234,56\s*CHF/)
  })

  it('omits currency when the current code is unknown', () => {
    const draft = draftWithGross(35701)
    draft.currency = { value: 'ZZZ', status: 'user-confirmed' }
    render(<PaymentHarness draft={draft} applyUpdate={() => {}} />)

    const option = screen.getByRole('option', { name: /Bruttosumme/ })
    expect(option).toHaveTextContent('357,01')
    expect(option).not.toHaveTextContent(/€|CHF|ZZZ/)
  })

  it('formats the largest safe minor-unit amount without rounding cents', () => {
    const draft = draftWithGross(Number.MAX_SAFE_INTEGER)
    render(<PaymentHarness draft={draft} applyUpdate={() => {}} />)

    expect(
      screen.getByRole('option', { name: /Bruttosumme/ }),
    ).toHaveTextContent('90.071.992.547.409,91')
  })

  it('offers only unambiguous payable observations and keeps conditions evidence-only', () => {
    const draft = draftWithGross(35700)
    draft.payment.terms = {
      value: 'Zahlbetrag: 349,86 EUR bei Zahlung mit 2 % Skonto',
      status: 'user-confirmed',
    }
    draft.payment.payableObservations = [
      {
        amountMinor: 35700,
        source: {
          page: 2,
          sourceText: 'Zahlbetrag ohne Skonto: 357,00 EUR',
          sourceItemIds: ['unconditional'],
        },
      },
      {
        amountMinor: 34986,
        source: {
          page: 2,
          sourceText: 'Zahlbetrag: 349,86 EUR bei 2 % Skonto',
          sourceItemIds: ['ambiguous'],
        },
        ambiguous: true,
      },
    ]
    let updated: InvoiceDraft | undefined
    const selectField = vi.fn<SelectInvoiceField>()
    const applyUpdate: ApplyInvoiceUpdate = (change) => {
      updated = change(draft)
    }
    render(
      <PaymentHarness
        draft={draft}
        applyUpdate={applyUpdate}
        selectField={selectField}
      />,
    )

    const select = screen.getByLabelText('Zahlbetrag-Vorschlag')
    expect(select).toHaveValue('gross')
    expect(
      screen.getByRole('option', {
        name: /PDF-Hinweis · Seite 2 · 357,00/,
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: /PDF-Hinweis · Seite 2: Zahlbetrag ohne Skonto: 357,00 EUR/,
      }),
    ).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', {
        name: /PDF-Hinweis · Seite 2: Zahlbetrag ohne Skonto: 357,00 EUR/,
      }),
    )
    expect(selectField).toHaveBeenCalledWith(
      'payment.printedPayable',
      expect.objectContaining({
        source: draft.payment.payableObservations[0]!.source,
      }),
    )
    expect(
      screen.queryByRole('option', { name: /349,86/ }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: /Mehrdeutiger Hinweis · Seite 2: Zahlbetrag: 349,86/,
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByLabelText('Unbedingter Zahlbetrag laut PDF'),
    ).toHaveValue('')

    fireEvent.change(select, { target: { value: 'observation:0' } })
    expect(screen.getByText(/Unbestätigter PDF-Hinweis/)).toBeInTheDocument()
    expect(
      screen.getByLabelText('Unbedingter Zahlbetrag laut PDF'),
    ).toHaveValue('')

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Vorschlag übernehmen',
      }),
    )
    expect(updated?.payment.printedPayable?.value).toBe(35700)
    expect(updated?.payment.printedPayable?.source).toBeUndefined()
    expect(updated?.payment.payableObservations).toEqual(
      draft.payment.payableObservations,
    )
    expect(updated?.payment.reviewBinding).toBeUndefined()
  })

  it('does not offer an adoption action that can overwrite a nonempty payable', () => {
    const draft = draftWithGross(35700)
    draft.payment.printedPayable = editDraftField({ status: 'missing' }, 12000)
    const applyUpdate = vi.fn<ApplyInvoiceUpdate>()
    render(<PaymentHarness draft={draft} applyUpdate={applyUpdate} />)

    expect(
      screen.getByLabelText('Unbedingter Zahlbetrag laut PDF'),
    ).toHaveValue('120,00')
    expect(
      screen.queryByRole('button', {
        name: 'Vorschlag übernehmen',
      }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(/Ein vorhandener Zahlbetrag bleibt unverändert/),
    ).toBeInTheDocument()
    expect(applyUpdate).not.toHaveBeenCalled()
  })

  it.each([
    'gross changed',
    'currency changed',
    'observation changed',
    'ambiguous evidence changed',
    'new latest observation',
    'retracted latest observation',
    'payment terms changed',
    'payable entered',
  ] as const)(
    'ignores a queued adoption when the latest draft has %s',
    (change) => {
      const draft = draftWithGross(35700)
      const currentObservation = {
        amountMinor: 35700,
        source: {
          page: 1,
          sourceText: 'Restbetrag: 357,00 EUR',
          sourceItemIds: ['payable'],
        },
      }
      draft.payment.payableObservations = [
        currentObservation,
        {
          amountMinor: 34986,
          source: {
            page: 1,
            sourceText: 'Zahlbetrag mit Skonto: 349,86 EUR',
            sourceItemIds: ['ambiguous'],
          },
          ambiguous: true,
        },
      ]
      draft.payment.latestPayableObservations = [currentObservation]
      let queued: ((current: InvoiceDraft) => InvoiceDraft) | undefined
      const applyUpdate: ApplyInvoiceUpdate = (update) => {
        queued = update
      }
      const view = render(
        <PaymentHarness draft={draft} applyUpdate={applyUpdate} />,
      )
      fireEvent.change(screen.getByLabelText('Zahlbetrag-Vorschlag'), {
        target: { value: 'observation:0' },
      })
      fireEvent.click(
        screen.getByRole('button', {
          name: 'Vorschlag übernehmen',
        }),
      )
      expect(queued).toBeDefined()

      const latest = structuredClone(draft)
      if (change === 'gross changed') latest.grossTotalMinor.value = 35600
      if (change === 'currency changed')
        latest.currency = { value: 'CHF', status: 'user-confirmed' }
      if (change === 'observation changed')
        latest.payment.payableObservations![0]!.source.sourceText =
          'Restbetrag: 356,00 EUR'
      if (change === 'ambiguous evidence changed')
        latest.payment.payableObservations![1]!.source.sourceText =
          'Zahlbetrag mit Skonto: 349,85 EUR'
      if (change === 'new latest observation')
        latest.payment.latestPayableObservations!.push({
          amountMinor: 35600,
          source: {
            page: 2,
            sourceText: 'Restbetrag: 356,00 EUR',
            sourceItemIds: ['new-payable'],
          },
        })
      if (change === 'retracted latest observation')
        latest.payment.latestPayableObservations = []
      if (change === 'payment terms changed')
        latest.payment.terms = {
          value: 'Restbetrag: 356,00 EUR',
          status: 'user-edited',
        }
      if (change === 'payable entered')
        latest.payment.printedPayable = editDraftField(
          { status: 'missing' },
          12000,
        )
      view.rerender(<PaymentHarness draft={latest} applyUpdate={applyUpdate} />)

      expect(queued?.(latest)).toBe(latest)
      expect(latest.payment.printedPayable?.value).toBe(
        change === 'payable entered' ? 12000 : undefined,
      )
    },
  )
})
