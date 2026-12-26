import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  applySellerProfile,
  confirmDraftField,
  createInvoiceDraft,
  occurrenceContextKey,
  occurrenceSourceKey,
} from '@app/invoice-core'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import { InvoiceEditor } from './invoice-editor'

describe('invoice review controls', () => {
  it('requires a new VAT-copy review after keeping or changing an edited copy', () => {
    function Editor() {
      const [draft, setDraft] = useState(() => {
        const next = createInvoiceDraft()
        next.duplicatePageProposals = [
          {
            originalPage: 1,
            copyPage: 2,
            fingerprint: 'synthetic',
            decision: 'collapsed',
          },
        ]
        const source = {
          page: 1,
          sourceText: 'synthetic VAT',
          sourceItemIds: ['1:vat'],
          fragments: [
            { page: 2, sourceText: 'synthetic VAT', sourceItemIds: ['2:vat'] },
          ],
        }
        next.vatBreakdown = [
          {
            rateBasisPoints: { value: 1900, source, status: 'user-confirmed' },
            taxableAmountMinor: {
              value: 20000,
              extractedValue: 10000,
              source,
              status: 'user-edited',
            },
            taxAmountMinor: {
              value: 3800,
              extractedValue: 1900,
              source,
              status: 'user-edited',
            },
          },
        ]
        return next
      })
      return <InvoiceEditor draft={draft} onChange={setDraft} />
    }
    render(<Editor />)
    fireEvent.click(screen.getByRole('button', { name: 'Beide übernehmen' }))
    expect(screen.getByLabelText('Umsatzsteuerbetrag 1')).toHaveValue('38,00')
    const review = () =>
      screen.getByRole('button', {
        name: 'Umsatzsteuer für beide Seiten geprüft',
      })
    fireEvent.click(review())
    expect(
      screen.queryByRole('button', {
        name: 'Umsatzsteuer für beide Seiten geprüft',
      }),
    ).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Umsatzsteuerbetrag 1'), {
      target: { value: '38.01' },
    })
    expect(review()).toBeInTheDocument()
    fireEvent.blur(screen.getByLabelText('Umsatzsteuerbetrag 1'))
    fireEvent.click(review())
    fireEvent.click(
      screen.getByRole('button', { name: 'Nur einmal übernehmen' }),
    )
    expect(screen.getByLabelText('Umsatzsteuerbetrag 1')).toHaveValue('38,01')
    fireEvent.click(screen.getByRole('button', { name: 'Beide übernehmen' }))
    expect(review()).toBeInTheDocument()
  })

  it('exposes and resolves ambiguous VAT-group reconciliation', () => {
    const draft = createInvoiceDraft()
    draft.vatBreakdown = [
      {
        reconciliationRequired: true,
        rateBasisPoints: { value: 1900, status: 'user-confirmed' },
        taxableAmountMinor: { value: 10000, status: 'user-confirmed' },
        taxAmountMinor: { value: 1900, status: 'user-confirmed' },
      },
    ]
    const onChange = vi.fn()
    render(<InvoiceEditor draft={draft} onChange={onChange} />)
    fireEvent.click(
      screen.getByRole('button', { name: 'Gruppe und Werte geprüft' }),
    )
    expect(
      onChange.mock.lastCall?.[0].vatBreakdown[0].reconciliationRequired,
    ).toBe(false)
  })
  it('shows the leading article ID separately and highlights numeric description continuations', async () => {
    const item = (
      id: string,
      text: string,
      x: number,
      y: number,
      width = 25,
    ) => ({ id, text, boundingBox: { x, y, width, height: 10 } })
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            item('hp', 'Pos', 20, 700),
            item('hq', 'Menge', 90, 700, 30),
            item('hd', 'Artikel', 160, 700, 35),
            item('hb', 'PE', 330, 700),
            item('hu', 'E-Preis', 390, 700, 30),
            item('ht', 'G-Preis', 470, 700, 30),
            item('p', '01', 20, 680),
            item('q', '3 Stk', 90, 680, 30),
            item('a', '000042 Synthetic part', 160, 680, 100),
            item('b', '100', 330, 680),
            item('u', '1,00', 390, 680),
            item('t', '0,03', 470, 680),
            item('code', '003-098', 160, 665, 50),
          ],
        },
      ],
    })
    const viewer = {
      clearHighlights: vi.fn(),
      highlightSources: vi.fn(),
      scrollToSource: vi.fn(),
    }
    render(
      <InvoiceEditor
        draft={result.draft!}
        onChange={vi.fn()}
        viewerController={viewer}
      />,
    )
    expect(screen.getByLabelText('Bezeichnung 1')).toHaveValue(
      'Synthetic part 003-098',
    )
    expect(screen.getByText(/Artikel-ID: 000042/)).toBeInTheDocument()
    fireEvent.focus(screen.getByLabelText('Bezeichnung 1'))
    expect(viewer.highlightSources).toHaveBeenLastCalledWith([
      expect.objectContaining({ page: 1, sourceItemIds: ['a', 'code'] }),
    ])
    fireEvent.click(
      screen.getByRole('button', { name: 'Artikel-ID im PDF anzeigen' }),
    )
    expect(viewer.highlightSources).toHaveBeenLastCalledWith([
      expect.objectContaining({ page: 1, sourceItemIds: ['a'] }),
    ])
  })
  it('does not turn a cleared price or quantity into zero', () => {
    const draft = createInvoiceDraft()
    draft.lines = [
      {
        description: { value: 'Synthetic', status: 'user-confirmed' },
        quantity: { value: 1, status: 'user-confirmed' },
        unitCode: { value: 'C62', status: 'user-confirmed' },
        unitPriceMinor: { value: 100, status: 'user-confirmed' },
        netAmountMinor: { value: 100, status: 'user-confirmed' },
        vatRateBasisPoints: { value: 0, status: 'user-confirmed' },
      },
    ]
    const onChange = vi.fn()
    render(<InvoiceEditor draft={draft} onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('Einzelpreis 1'), {
      target: { value: '' },
    })
    expect(
      onChange.mock.lastCall?.[0].lines[0].unitPriceMinor.value,
    ).toBeUndefined()
    fireEvent.change(screen.getByLabelText('Menge 1'), {
      target: { value: '' },
    })
    expect(onChange.mock.lastCall?.[0].lines[0].quantity.value).toBeUndefined()
  })

  it('uses the specific parsed cell for each focused field and clears missing evidence', async () => {
    const item = (
      id: string,
      text: string,
      x: number,
      y: number,
      width = 25,
    ) => ({ id, text, boundingBox: { x, y, width, height: 10 } })
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            item('hd', 'Description', 20, 700, 50),
            item('hq', 'Quantity', 120, 700, 40),
            item('hb', 'PE', 210, 700),
            item('hp', 'Unit price', 300, 700, 45),
            item('ht', 'Line total', 400, 700, 45),
            item('d', 'Synthetic work', 20, 680, 60),
            item('q', '3', 120, 680),
            item('b', '100', 210, 680),
            item('p', '1.00', 300, 680),
            item('t', '0.03', 400, 680),
          ],
        },
      ],
    })
    const viewer = {
      clearHighlights: vi.fn(),
      highlightSources: vi.fn(),
      scrollToSource: vi.fn(),
    }
    render(
      <InvoiceEditor
        draft={result.draft!}
        onChange={vi.fn()}
        viewerController={viewer}
      />,
    )
    for (const [label, id] of [
      ['Bezeichnung 1', 'd'],
      ['Menge 1', 'q'],
      ['Preiseinheit 1', 'b'],
      ['Einzelpreis 1', 'p'],
      ['Positionssumme 1', 't'],
    ] as const) {
      fireEvent.focus(screen.getByLabelText(label))
      expect(viewer.highlightSources).toHaveBeenLastCalledWith([
        expect.objectContaining({ page: 1, sourceItemIds: [id] }),
      ])
    }
    fireEvent.focus(screen.getByLabelText('Einheit 1'))
    expect(viewer.clearHighlights).toHaveBeenCalled()
  })

  it('stores a document-scoped position context when the reviewer removes a row', () => {
    const draft = createInvoiceDraft()
    draft.documentIdentity = 'synthetic'
    draft.lines = [
      {
        occurrence: {
          page: 1,
          sourceItemIds: ['1:row'],
          position: '01',
          tableContext: 'table',
        },
        description: { value: 'Synthetic', status: 'extracted' },
        quantity: { status: 'missing' },
        unitCode: { status: 'missing' },
        unitPriceMinor: { status: 'missing' },
        netAmountMinor: { status: 'missing' },
        vatRateBasisPoints: { status: 'missing' },
      },
    ]
    const onChange = vi.fn()
    render(<InvoiceEditor draft={draft} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Entfernen' }))
    expect(onChange.mock.calls[0]?.[0].removedLineContexts).toEqual([
      {
        sourceKey: occurrenceSourceKey(draft.lines[0]!),
        contextKey: occurrenceContextKey(draft.lines[0]!),
      },
    ])
  })
  it('moves completed review state with the occurrence when rows reorder', () => {
    function Editor() {
      const [draft, setDraft] = useState(() => {
        const next = createInvoiceDraft()
        next.lines = ['first', 'second'].map((id) => ({
          occurrence: { page: 1, sourceItemIds: [id] },
          description: { value: id, status: 'extracted' as const },
          quantity: { status: 'missing' as const },
          unitCode: { status: 'missing' as const },
          unitPriceMinor: { status: 'missing' as const },
          netAmountMinor: { status: 'missing' as const },
          vatRateBasisPoints: { status: 'missing' as const },
        }))
        return next
      })
      return (
        <>
          <button
            type="button"
            onClick={() =>
              setDraft((current) => ({
                ...current,
                lines: [...current.lines].reverse(),
              }))
            }
          >
            Reorder
          </button>
          <InvoiceEditor draft={draft} onChange={setDraft} />
        </>
      )
    }
    const { container } = render(<Editor />)
    fireEvent.click(
      container.querySelector('#invoice-lines-0-description-confirm')!,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Reorder' }))
    expect(
      screen.getByRole('button', {
        name: /Position 2 · Bezeichnung: .*erledigt/,
      }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', {
        name: /Position 1 · Bezeichnung: .*erledigt/,
      }),
    ).not.toBeInTheDocument()
  })
  it('reviews a price basis, highlights fragments and reverses a copy proposal', () => {
    const viewer = {
      clearHighlights: vi.fn(),
      highlightSources: vi.fn(),
      scrollToSource: vi.fn(),
    }
    function Editor() {
      const [draft, setDraft] = useState(() => {
        const next = createInvoiceDraft()
        const line = (page: number) => ({
          occurrence: {
            page,
            sourceItemIds: [`${page}:1`],
            ...(page === 1
              ? {
                  alternateLocations: [
                    {
                      page: 2,
                      sourceText: 'Unclear continuation',
                      sourceItemIds: ['2:3'],
                    },
                  ],
                }
              : {}),
          },
          description: {
            value: 'Invented',
            status: 'uncertain' as const,
            source: {
              page,
              sourceText: 'Invented',
              sourceItemIds: [`${page}:1`],
              ...(page === 1
                ? {
                    fragments: [
                      { page: 2, sourceText: 'detail', sourceItemIds: ['2:2'] },
                    ],
                  }
                : {}),
            },
          },
          quantity: { value: 3, status: 'uncertain' as const },
          unitCode: { value: 'C62', status: 'uncertain' as const },
          unitPriceMinor: { value: 100, status: 'uncertain' as const },
          priceBasisQuantity: { value: 100, status: 'uncertain' as const },
          netAmountMinor: { value: 3, status: 'uncertain' as const },
          vatRateBasisPoints: { status: 'missing' as const },
        })
        next.lines = [line(1), line(2)]
        next.duplicatePageProposals = [
          {
            originalPage: 1,
            copyPage: 2,
            fingerprint: 'synthetic',
            decision: 'pending',
          },
        ]
        return next
      })
      return (
        <InvoiceEditor
          draft={draft}
          onChange={setDraft}
          viewerController={viewer}
        />
      )
    }
    const { container } = render(<Editor />)
    expect(screen.queryByLabelText('Bezeichnung 2')).not.toBeInTheDocument()
    fireEvent.focus(screen.getByLabelText('Bezeichnung 1'))
    expect(viewer.highlightSources).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ page: 1 }),
        expect.objectContaining({ page: 2 }),
      ]),
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Weitere PDF-Stelle auf Seite 2 anzeigen',
      }),
    )
    expect(viewer.highlightSources).toHaveBeenLastCalledWith([
      expect.objectContaining({ page: 2, sourceItemIds: ['2:3'] }),
    ])
    fireEvent.click(
      container.querySelector('#invoice-lines-0-priceBasisQuantity-confirm')!,
    )
    expect(
      container.querySelector('#invoice-lines-0-priceBasisQuantity-confirm'),
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Beide übernehmen' }))
    expect(screen.getByLabelText('Bezeichnung 2')).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', { name: 'Nur einmal übernehmen' }),
    )
    expect(screen.queryByLabelText('Bezeichnung 2')).not.toBeInTheDocument()
  })

  it('navigates the checklist without confirming and exposes an editable BIC', () => {
    function Editor() {
      const [draft, setDraft] = useState(() => {
        const next = createInvoiceDraft()
        next.payment.bic = { value: 'COBADEFFXXX', status: 'extracted' }
        return next
      })
      return <InvoiceEditor draft={draft} onChange={setDraft} />
    }
    render(<Editor />)
    const checklist = screen.getByRole('region', { name: 'Prüfcheckliste' })
    fireEvent.click(
      within(checklist).getByRole('button', { name: /Zahlung · BIC/ }),
    )
    expect(screen.getByLabelText('BIC')).toHaveFocus()
    expect(
      within(checklist).getByRole('button', { name: /Zahlung · BIC/ }),
    ).toBeInTheDocument()
    const bic = screen.getByLabelText('BIC')
    fireEvent.change(bic, { target: { value: 'COBADEFF' } })
    expect(bic).toHaveValue('COBADEFF')
    expect(
      within(checklist).queryByRole('button', { name: /Zahlung · BIC/ }),
    ).not.toBeInTheDocument()
  })

  it('edits BIC in older drafts where it is absent', () => {
    const draft = createInvoiceDraft()
    delete draft.payment.bic
    const onChange = vi.fn()
    render(<InvoiceEditor draft={draft} onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('BIC'), {
      target: { value: 'COBADEFF' },
    })
    expect(onChange.mock.calls[0]?.[0].payment.bic).toMatchObject({
      value: 'COBADEFF',
      status: 'user-edited',
    })
  })

  it('labels profile suggestions and clears highlights on focus', () => {
    const draft = applySellerProfile(createInvoiceDraft(), {
      name: 'Fiktiv GmbH',
      iban: 'DE89370400440532013000',
    })
    const viewerController = {
      clearHighlights: vi.fn(),
      highlightSources: vi.fn(),
      scrollToSource: vi.fn(),
    }
    const { container } = render(
      <InvoiceEditor
        draft={draft}
        onChange={vi.fn()}
        viewerController={viewerController}
      />,
    )
    expect(screen.getAllByText('Aus Einstellungen – prüfen')).toHaveLength(2)
    fireEvent.focus(container.querySelector('#invoice-seller-name')!)
    expect(viewerController.clearHighlights).toHaveBeenCalledOnce()
    expect(viewerController.scrollToSource).not.toHaveBeenCalled()
    const checklist = screen.getByRole('region', { name: 'Prüfcheckliste' })
    fireEvent.click(
      within(checklist).getByRole('button', {
        name: /Rechnungssteller · Name/,
      }),
    )
    expect(draft.seller.name.status).toBe('profile-suggested')
  })

  it('shows confirmation controls and checklist entries for profile, conflict and unit suggestions', () => {
    function Editor() {
      const [draft, setDraft] = useState(() => {
        const next = applySellerProfile(createInvoiceDraft(), {
          name: 'Fiktiv GmbH',
        })
        next.payment.bic = {
          value: 'COBADEFF',
          status: 'user-edited',
          competingEvidence: { value: 'ABCDEFGH' },
        }
        next.lines = [
          {
            description: { status: 'missing' },
            quantity: { status: 'missing' },
            unitCode: { value: 'C62', status: 'missing' },
            unitPriceMinor: { status: 'missing' },
            netAmountMinor: { status: 'missing' },
            vatRateBasisPoints: { status: 'missing' },
          },
        ]
        return next
      })
      return <InvoiceEditor draft={draft} onChange={setDraft} />
    }
    const { container } = render(<Editor />)
    const checklist = screen.getByRole('region', { name: 'Prüfcheckliste' })
    for (const [label, id] of [
      ['Rechnungssteller · Name', 'invoice-seller-name-confirm'],
      ['Zahlung · BIC', 'invoice-payment-bic-confirm'],
      ['Position 1 · Einheit', 'invoice-lines-0-unitCode-confirm'],
    ] as const) {
      expect(
        within(checklist).getByRole('button', { name: new RegExp(label) }),
      ).toBeInTheDocument()
      const confirm = container.querySelector(`#${id}`)
      expect(confirm).toBeInTheDocument()
      fireEvent.click(confirm!)
      expect(container.querySelector(`#${id}`)).not.toBeInTheDocument()
    }
  })

  it('offers manual resolution after the saved profile is deleted', () => {
    function Editor() {
      const [draft, setDraft] = useState(() => {
        const proposed = applySellerProfile(createInvoiceDraft(), {
          name: 'Fiktiv GmbH',
          iban: 'DE89370400440532013000',
        })
        proposed.seller.name = confirmDraftField(proposed.seller.name)
        proposed.payment.iban = confirmDraftField(proposed.payment.iban)
        return applySellerProfile(proposed, {})
      })
      return (
        <InvoiceEditor
          draft={draft}
          onChange={setDraft}
          onUpdate={(update) =>
            setDraft((current) => applySellerProfile(update(current), {}))
          }
        />
      )
    }
    render(<Editor />)
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Rechnungssteller manuell übernehmen',
      }),
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Kontodaten als zusammengehörig manuell bestätigen',
      }),
    )
    expect(
      screen.queryByRole('button', {
        name: 'Rechnungssteller manuell übernehmen',
      }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', {
        name: 'Kontodaten als zusammengehörig manuell bestätigen',
      }),
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText('IBAN')).toHaveValue('DE89370400440532013000')
    fireEvent.change(document.querySelector('#invoice-seller-name')!, {
      target: { value: 'Andere GmbH' },
    })
    expect(
      screen.getByRole('button', {
        name: 'Rechnungssteller manuell übernehmen',
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Kontodaten als zusammengehörig manuell bestätigen',
      }),
    ).toBeInTheDocument()
  })
})
