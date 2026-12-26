import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import {
  mapExtractionResultToDraft,
  runInvoiceExtraction,
} from '@app/invoice-extraction'
import { InvoiceEditor } from './invoice-editor'
import type { InvoiceDraft } from '@app/invoice-core'
import { reconcileExtraction } from '@/lib/reconcile-extraction'

function StatefulEditor({
  initialDraft,
  onDraftChange,
}: {
  initialDraft: InvoiceDraft
  onDraftChange: (draft: InvoiceDraft) => void
}) {
  const [draft, setDraft] = useState(initialDraft)
  return (
    <InvoiceEditor
      draft={draft}
      onChange={(next) => {
        onDraftChange(next)
        setDraft(next)
      }}
    />
  )
}

describe('InvoiceEditor', () => {
  it('gives rendered form controls unique ids and names', () => {
    const draft = createInvoiceDraft()
    draft.lines = [
      {
        description: { status: 'missing' },
        quantity: { value: 1, status: 'missing' },
        unitCode: { value: 'C62', status: 'missing' },
        unitPriceMinor: { value: 0, status: 'missing' },
        netAmountMinor: { value: 0, status: 'missing' },
        vatRateBasisPoints: { value: 1900, status: 'missing' },
      },
    ]
    draft.vatBreakdown = [
      {
        rateBasisPoints: { value: 1900, status: 'missing' },
        taxableAmountMinor: { value: 0, status: 'missing' },
        taxAmountMinor: { value: 0, status: 'missing' },
      },
    ]
    draft.grossTotalMinor = {
      value: 0,
      status: 'uncertain',
      alternatives: [{ value: 100, label: '100' }],
    }
    const { container } = render(
      <InvoiceEditor draft={draft} onChange={vi.fn()} />,
    )
    const controls = Array.from(
      container.querySelectorAll('input, select, textarea, button'),
    )
    const ids = controls.map((control) => control.getAttribute('id'))
    const names = controls.map((control) => control.getAttribute('name'))

    expect(controls.length).toBeGreaterThan(0)
    expect(ids.every((id) => Boolean(id))).toBe(true)
    expect(names.every((name) => Boolean(name))).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(names).size).toBe(names.length)
    expect(
      container.querySelector('#invoice-grossTotalMinor-alternatives'),
    ).toHaveAttribute('name', 'invoice-grossTotalMinor-alternatives')
  })

  it('selects readable unit labels while storing their EN codes', async () => {
    const draft = createInvoiceDraft()
    draft.lines = [
      {
        description: { value: 'Artikel', status: 'missing' },
        quantity: { value: 1, status: 'missing' },
        unitCode: { value: 'C62', status: 'missing' },
        unitPriceMinor: { value: 100, status: 'missing' },
        netAmountMinor: { value: 100, status: 'missing' },
        vatRateBasisPoints: { value: 1900, status: 'missing' },
      },
    ]
    const onDraftChange = vi.fn()
    const user = userEvent.setup()
    render(
      <StatefulEditor initialDraft={draft} onDraftChange={onDraftChange} />,
    )

    const unit = screen.getByLabelText('Einheit 1')
    expect(unit).toHaveValue('C62')
    expect(unit).toHaveClass('h-8')
    expect(
      screen.getByRole('option', {
        name: 'Eins (häufig für Stückzahlen und Pauschalen) — C62',
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: 'Stück — H87' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('option', { name: 'Kein Standard' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: 'Einheitencodes nachschlagen' }),
    ).not.toBeInTheDocument()

    await user.selectOptions(unit, 'H87')

    expect(onDraftChange.mock.lastCall?.[0].lines[0]?.unitCode).toMatchObject({
      value: 'H87',
      status: 'user-edited',
    })
  })

  it('shows the custom-code input and link only after choosing custom, preserving unknown codes', async () => {
    const draft = createInvoiceDraft()
    draft.lines = [
      {
        description: { value: 'Artikel', status: 'missing' },
        quantity: { value: 1, status: 'missing' },
        unitCode: { value: 'C62', status: 'missing' },
        unitPriceMinor: { value: 100, status: 'missing' },
        netAmountMinor: { value: 100, status: 'missing' },
        vatRateBasisPoints: { value: 1900, status: 'missing' },
      },
    ]
    const onDraftChange = vi.fn()
    const user = userEvent.setup()
    render(
      <StatefulEditor initialDraft={draft} onDraftChange={onDraftChange} />,
    )

    await user.selectOptions(
      screen.getByLabelText('Einheit 1'),
      '__custom_unit_code__',
    )
    const customCode = screen.getByLabelText('Einheit 1 – eigener Code')
    expect(customCode).toHaveValue('')
    expect(
      screen.getByRole('link', { name: 'Einheitencodes nachschlagen' }),
    ).toHaveAttribute(
      'href',
      'https://www.invoice-converter.com/de/resources/code-lists/unit-codes',
    )

    await user.type(customCode, 'ZZZ')
    expect(onDraftChange.mock.lastCall?.[0].lines[0]?.unitCode.value).toBe(
      'ZZZ',
    )
  })

  it('keeps a pre-existing unknown unit code editable as a custom code', () => {
    const draft = createInvoiceDraft()
    draft.lines = [
      {
        description: { value: 'Artikel', status: 'missing' },
        quantity: { value: 1, status: 'missing' },
        unitCode: {
          value: 'ZZZ',
          status: 'extracted',
          source: { page: 1, sourceText: 'ZZZ', sourceItemIds: ['unit-code'] },
        },
        unitPriceMinor: { value: 100, status: 'missing' },
        netAmountMinor: { value: 100, status: 'missing' },
        vatRateBasisPoints: { value: 1900, status: 'missing' },
      },
    ]
    render(<InvoiceEditor draft={draft} onChange={vi.fn()} />)

    expect(screen.getByLabelText('Einheit 1 – eigener Code')).toHaveValue('ZZZ')
    expect(
      screen.getByRole('link', { name: 'Einheitencodes nachschlagen' }),
    ).toBeInTheDocument()
  })

  it('navigates to field evidence and replaces the selected highlight', () => {
    const draft = createInvoiceDraft()
    draft.number = {
      value: 'OCR-7',
      extractedValue: 'OCR-7',
      status: 'uncertain',
      source: {
        page: 2,
        sourceText: 'Invoice OCR-7',
        sourceItemIds: ['2:3'],
      },
    }
    const viewerController = {
      clearHighlights: vi.fn(),
      highlightSources: vi.fn(),
      scrollToSource: vi.fn(),
    }
    render(
      <InvoiceEditor
        draft={draft}
        onChange={vi.fn()}
        viewerController={viewerController}
      />,
    )

    fireEvent.focus(screen.getByLabelText('Rechnungsnummer'))

    expect(viewerController.highlightSources).toHaveBeenCalledWith([
      draft.number.source,
    ])
    expect(viewerController.scrollToSource).toHaveBeenCalledWith(
      draft.number.source,
    )
    fireEvent.focus(screen.getByLabelText('Rechnungsdatum'))
    expect(viewerController.clearHighlights).toHaveBeenCalledOnce()
    expect(
      screen.getByRole('button', {
        name: /Details zu Rechnungsnummer: .*Seite 2/,
      }),
    ).not.toHaveAttribute('title')
  })

  it('navigates to the value box for a separately labelled invoice number', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: 'value',
              text: 'INV-42',
              boundingBox: { x: 100, y: 200, width: 40, height: 10 },
            },
            {
              id: 'label',
              text: 'Invoice No.',
              boundingBox: { x: 10, y: 200, width: 60, height: 10 },
            },
          ],
        },
      ],
    })
    const draft = mapExtractionResultToDraft(result)
    const viewerController = {
      clearHighlights: vi.fn(),
      highlightSources: vi.fn(),
      scrollToSource: vi.fn(),
    }
    render(
      <InvoiceEditor
        draft={draft}
        onChange={vi.fn()}
        viewerController={viewerController}
      />,
    )

    fireEvent.focus(screen.getByLabelText('Rechnungsnummer'))
    expect(draft.number.source).toMatchObject({
      sourceText: 'INV-42',
      sourceItemIds: ['value'],
      boundingBox: { x: 100, y: 200, width: 40, height: 10 },
    })
    expect(viewerController.highlightSources).toHaveBeenCalledWith([
      draft.number.source,
    ])
    expect(viewerController.scrollToSource).toHaveBeenCalledWith(
      draft.number.source,
    )
  })

  it('marks reviewer input as edited and adds a line', () => {
    const draft = createInvoiceDraft()
    const onChange = vi.fn()
    render(<InvoiceEditor draft={draft} onChange={onChange} />)

    fireEvent.change(screen.getByLabelText('Rechnungsnummer'), {
      target: { value: 'INV-7' },
    })
    expect(onChange.mock.calls[0]?.[0].number).toMatchObject({
      value: 'INV-7',
      status: 'user-edited',
    })

    fireEvent.click(screen.getByRole('button', { name: 'Position hinzufügen' }))
    expect(onChange.mock.calls[1]?.[0].lines).toHaveLength(1)
  })

  it('requires explicit confirmation for extracted values', () => {
    const draft = createInvoiceDraft()
    draft.number = { value: 'INV-8', status: 'extracted' }
    const onChange = vi.fn()
    render(<InvoiceEditor draft={draft} onChange={onChange} />)

    const confirmButton = screen.getByRole('button', {
      name: 'Bestätigen: Rechnungsnummer',
    })
    expect(confirmButton.closest('label')).toBeNull()
    fireEvent.click(confirmButton)

    expect(onChange.mock.calls[0]?.[0].number).toMatchObject({
      value: 'INV-8',
      status: 'user-confirmed',
    })
  })

  it('keeps a confirmed review item visible and crossed out', () => {
    const draft = createInvoiceDraft()
    draft.number = { value: 'INV-10', status: 'extracted' }
    const onChange = vi.fn()
    render(<InvoiceEditor draft={draft} onChange={onChange} />)

    fireEvent.click(
      screen.getByRole('button', { name: 'Bestätigen: Rechnungsnummer' }),
    )

    expect(onChange.mock.calls[0]?.[0].number.status).toBe('user-confirmed')
    const completedItem = screen.getByRole('button', {
      name: /Rechnungsnummer: .*erledigt/,
    })
    expect(completedItem.querySelector('.line-through')).toBeInTheDocument()
    expect(completedItem.querySelector('svg')).toHaveClass('text-green-700')
  })

  it('reindexes completed review items when an earlier invoice line is removed', () => {
    const draft = createInvoiceDraft()
    const reviewLine = (description: string) => ({
      occurrence: { page: 1, sourceItemIds: [description] },
      description: { value: description, status: 'extracted' as const },
      quantity: { value: 1, status: 'missing' as const },
      unitCode: { value: 'C62', status: 'missing' as const },
      unitPriceMinor: { value: 100, status: 'missing' as const },
      netAmountMinor: { value: 100, status: 'missing' as const },
      vatRateBasisPoints: { value: 1900, status: 'missing' as const },
    })
    draft.lines = [reviewLine('Erste Position'), reviewLine('Zweite Position')]
    const onChange = vi.fn()
    const { container, rerender } = render(
      <InvoiceEditor draft={draft} onChange={onChange} />,
    )

    fireEvent.click(
      container.querySelector(
        '#invoice-lines-1-description-confirm',
      ) as HTMLButtonElement,
    )
    fireEvent.click(
      container.querySelector('#invoice-lines-0-remove') as HTMLButtonElement,
    )
    const updatedDraft = onChange.mock.calls.at(-1)?.[0]
    if (!updatedDraft) throw new Error('Updated invoice draft was not emitted')
    rerender(<InvoiceEditor draft={updatedDraft} onChange={onChange} />)

    expect(
      screen.getByRole('button', {
        name: /Position 1 · Bezeichnung: .*erledigt/,
      }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', {
        name: /Position 2 · Bezeichnung: .*erledigt/,
      }),
    ).not.toBeInTheDocument()
  })

  it('removes completed review items when their invoice line is deleted', () => {
    const draft = createInvoiceDraft()
    draft.lines = [
      {
        description: { value: 'Zu löschen', status: 'extracted' },
        quantity: { value: 1, status: 'missing' },
        unitCode: { value: 'C62', status: 'missing' },
        unitPriceMinor: { value: 100, status: 'missing' },
        netAmountMinor: { value: 100, status: 'missing' },
        vatRateBasisPoints: { value: 1900, status: 'missing' },
      },
    ]
    const onChange = vi.fn()
    const { container, rerender } = render(
      <InvoiceEditor draft={draft} onChange={onChange} />,
    )

    fireEvent.click(
      container.querySelector(
        '#invoice-lines-0-description-confirm',
      ) as HTMLButtonElement,
    )
    fireEvent.click(
      container.querySelector('#invoice-lines-0-remove') as HTMLButtonElement,
    )
    const updatedDraft = onChange.mock.calls.at(-1)?.[0]
    if (!updatedDraft) throw new Error('Updated invoice draft was not emitted')
    rerender(<InvoiceEditor draft={updatedDraft} onChange={onChange} />)

    expect(screen.queryByRole('button', { name: /erledigt/ })).toBeNull()
  })

  it('allows decimal quantities in the editor', () => {
    const draft = createInvoiceDraft()
    draft.lines = [
      {
        description: { value: 'Beratung', status: 'missing' },
        quantity: { value: 1, status: 'missing' },
        unitCode: { value: 'C62', status: 'missing' },
        unitPriceMinor: { value: 200, status: 'missing' },
        netAmountMinor: { value: 200, status: 'missing' },
        vatRateBasisPoints: { value: 1900, status: 'missing' },
      },
    ]
    const onChange = vi.fn()
    render(<InvoiceEditor draft={draft} onChange={onChange} />)
    const quantity = screen.getByLabelText('Menge 1')
    expect(quantity).toHaveAttribute('step', 'any')
    fireEvent.change(quantity, { target: { value: '1.5' } })
    expect(onChange.mock.calls[0]?.[0].lines[0]?.quantity.value).toBe(1.5)
  })

  it('localizes displayed decimals and accepts comma and dot without changing precision', async () => {
    const draft = createInvoiceDraft()
    draft.lines = [
      {
        description: { value: 'Beratung', status: 'missing' },
        quantity: { value: 1.125, status: 'missing' },
        unitCode: { value: 'C62', status: 'missing' },
        unitPriceMinor: { value: 10000, status: 'missing' },
        priceBasisQuantity: { value: 2.5, status: 'missing' },
        netAmountMinor: { value: 10000, status: 'missing' },
        vatRateBasisPoints: { value: 1900, status: 'missing' },
      },
    ]
    const onDraftChange = vi.fn()
    const user = userEvent.setup()
    render(
      <StatefulEditor initialDraft={draft} onDraftChange={onDraftChange} />,
    )

    const quantity = screen.getByLabelText('Menge 1')
    const priceBasis = screen.getByLabelText('Preiseinheit 1')
    const unitPrice = screen.getByLabelText('Einzelpreis 1')
    expect(quantity).toHaveValue('1,125')
    expect(priceBasis).toHaveValue('2,5')
    expect(unitPrice).toHaveValue('100,00')

    await user.click(quantity)
    await user.keyboard('{Control>}a{/Control}1.375')
    expect(quantity).toHaveValue('1.375')
    expect(onDraftChange.mock.lastCall?.[0].lines[0]?.quantity.value).toBe(
      1.375,
    )
    await user.tab()
    expect(quantity).toHaveValue('1,375')

    await user.click(unitPrice)
    await user.keyboard('{Control>}a{/Control}210,08')
    expect(
      onDraftChange.mock.lastCall?.[0].lines[0]?.unitPriceMinor.value,
    ).toBe(21008)
    await user.tab()
    expect(unitPrice).toHaveValue('210,08')
  })

  it('keeps decimal monetary input intact while typing and pasting', async () => {
    const draft = createInvoiceDraft()
    draft.lines = [
      {
        description: { value: 'Synthetic service', status: 'extracted' },
        quantity: { value: 1, status: 'extracted' },
        unitCode: { value: 'C62', status: 'extracted' },
        unitPriceMinor: {
          value: 10000,
          status: 'extracted',
          source: {
            page: 1,
            sourceText: '100,00',
            sourceItemIds: ['synthetic-price'],
          },
        },
        netAmountMinor: { value: 10000, status: 'extracted' },
        vatRateBasisPoints: { value: 1900, status: 'extracted' },
      },
    ]
    draft.vatBreakdown = [
      {
        rateBasisPoints: { value: 1900, status: 'extracted' },
        taxableAmountMinor: { value: 10000, status: 'extracted' },
        taxAmountMinor: { value: 1900, status: 'extracted' },
      },
    ]
    draft.netTotalMinor = { value: 10000, status: 'extracted' }
    const onDraftChange = vi.fn()
    const user = userEvent.setup()
    render(
      <StatefulEditor initialDraft={draft} onDraftChange={onDraftChange} />,
    )

    const unitPrice = screen.getByLabelText('Einzelpreis 1')
    expect(unitPrice).toHaveAttribute('type', 'text')
    expect(unitPrice).toHaveAttribute('inputmode', 'decimal')
    await user.click(unitPrice)
    await user.keyboard('{Control>}a{/Control}210.08')

    expect(unitPrice).toHaveValue('210.08')
    expect(
      onDraftChange.mock.lastCall?.[0].lines[0]?.unitPriceMinor,
    ).toMatchObject({
      value: 21008,
      status: 'user-edited',
      extractedValue: 10000,
    })

    const taxableAmount = screen.getByLabelText('Nettobetrag 1')
    await user.click(taxableAmount)
    await user.keyboard('{Control>}a{/Control}')
    await user.paste('252.10')
    expect(
      onDraftChange.mock.lastCall?.[0].vatBreakdown[0]?.taxableAmountMinor,
    ).toMatchObject({
      value: 25210,
      status: 'user-edited',
    })

    const taxAmount = screen.getByLabelText('Umsatzsteuerbetrag 1')
    await user.click(taxAmount)
    await user.keyboard('{Control>}a{/Control}')
    await user.paste('42.02')
    expect(
      onDraftChange.mock.lastCall?.[0].vatBreakdown[0]?.taxAmountMinor.value,
    ).toBe(4202)
    expect(
      screen.getByText(
        'Nettosumme entspricht nicht der Umsatzsteueraufschlüsselung',
      ),
    ).toBeInTheDocument()
  })

  it('accepts comma decimals, keeps zero and restores incomplete precision on blur', async () => {
    const draft = createInvoiceDraft()
    draft.lines = [
      {
        description: { value: 'Synthetic service', status: 'extracted' },
        quantity: { value: 1, status: 'extracted' },
        unitCode: { value: 'C62', status: 'extracted' },
        unitPriceMinor: { value: 10000, status: 'extracted' },
        netAmountMinor: { value: 10000, status: 'extracted' },
        vatRateBasisPoints: { value: 1900, status: 'extracted' },
      },
    ]
    const onDraftChange = vi.fn()
    const user = userEvent.setup()
    render(
      <StatefulEditor initialDraft={draft} onDraftChange={onDraftChange} />,
    )

    const unitPrice = screen.getByLabelText('Einzelpreis 1')
    await user.click(unitPrice)
    await user.keyboard('{Control>}a{/Control}0,00')
    expect(
      onDraftChange.mock.lastCall?.[0].lines[0]?.unitPriceMinor.value,
    ).toBe(0)
    await user.tab()
    expect(unitPrice).toHaveValue('0,00')

    await user.click(unitPrice)
    await user.keyboard('{Control>}a{/Control}1.234')
    await user.tab()
    expect(unitPrice).toHaveValue('1,23')
    expect(
      onDraftChange.mock.lastCall?.[0].lines[0]?.unitPriceMinor.value,
    ).toBe(123)

    await user.click(unitPrice)
    await user.keyboard('{Control>}a{/Control}')
    await user.paste('90071992547409.91')
    expect(
      onDraftChange.mock.lastCall?.[0].lines[0]?.unitPriceMinor.value,
    ).toBe(Number.MAX_SAFE_INTEGER)
    await user.keyboard('{Control>}a{/Control}')
    await user.paste('90071992547409.92')
    await user.tab()
    expect(unitPrice).toHaveValue('90071992547409,91')
    expect(
      onDraftChange.mock.lastCall?.[0].lines[0]?.unitPriceMinor.value,
    ).toBe(Number.MAX_SAFE_INTEGER)
  })

  it('preserves a manually edited amount and source evidence after synthetic extraction reruns', async () => {
    const source = {
      page: 1,
      sourceText: '100,00',
      sourceItemIds: ['synthetic-price'],
    }
    const draft = createInvoiceDraft()
    draft.documentIdentity = 'synthetic-decimal-input'
    draft.lines = [
      {
        occurrence: { page: 1, sourceItemIds: ['synthetic-line'] },
        description: { value: 'Synthetic service', status: 'extracted' },
        quantity: { value: 1, status: 'extracted' },
        unitCode: { value: 'C62', status: 'extracted' },
        unitPriceMinor: {
          value: 10000,
          extractedValue: 10000,
          source,
          status: 'extracted',
        },
        netAmountMinor: { value: 10000, status: 'extracted' },
        vatRateBasisPoints: { value: 1900, status: 'extracted' },
      },
    ]
    const onDraftChange = vi.fn()
    const user = userEvent.setup()
    const view = render(
      <StatefulEditor initialDraft={draft} onDraftChange={onDraftChange} />,
    )

    const unitPrice = screen.getByLabelText('Einzelpreis 1')
    await user.click(unitPrice)
    await user.keyboard('{Control>}a{/Control}210.08')
    await user.tab()
    const manuallyEdited = onDraftChange.mock.lastCall?.[0]
    if (!manuallyEdited) throw new Error('Manual edit was not emitted')

    const rerun = structuredClone(draft)
    rerun.lines[0]!.unitPriceMinor = {
      value: 9999,
      extractedValue: 9999,
      source: { ...source, sourceText: '99,99' },
      status: 'extracted',
    }
    const reconciled = reconcileExtraction(rerun, manuallyEdited)
    view.rerender(<InvoiceEditor draft={reconciled} onChange={onDraftChange} />)

    expect(screen.getByLabelText('Einzelpreis 1')).toHaveValue('210,08')
    expect(reconciled.lines[0]?.unitPriceMinor).toMatchObject({
      value: 21008,
      extractedValue: 10000,
      status: 'user-edited',
      source: { ...source, sourceText: '99,99' },
      competingEvidence: { value: 9999 },
    })
  })

  it('formats VAT rates as percentages while storing basis points', () => {
    const draft = createInvoiceDraft()
    draft.lines = [
      {
        description: { value: 'Beratung', status: 'missing' },
        quantity: { value: 1, status: 'missing' },
        unitCode: { value: 'C62', status: 'missing' },
        unitPriceMinor: { value: 200, status: 'missing' },
        netAmountMinor: { value: 200, status: 'missing' },
        vatRateBasisPoints: { value: 1900, status: 'missing' },
      },
    ]
    const onChange = vi.fn()
    render(<InvoiceEditor draft={draft} onChange={onChange} />)

    const rate = screen.getByLabelText('Umsatzsteuersatz 1')
    expect(rate).toHaveValue('19')
    fireEvent.change(rate, { target: { value: '7,5' } })
    expect(onChange.mock.calls[0]?.[0].lines[0]?.vatRateBasisPoints.value).toBe(
      750,
    )
  })

  it('shows extraction metadata on demand instead of as a label line', () => {
    const draft = createInvoiceDraft()
    draft.number = {
      value: 'INV-9',
      status: 'uncertain',
      extractionMethod: 'deterministic',
      confidence: 'high',
      source: { page: 1, sourceText: 'INV-9', sourceItemIds: ['1:0'] },
    }
    render(<InvoiceEditor draft={draft} onChange={vi.fn()} />)

    expect(
      screen.queryByText(/Deterministisch erkannt/),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: /Details zu Rechnungsnummer: Deterministisch erkannt · Sicherheit: hoch · Seite 1 · INV-9/,
      }),
    ).not.toHaveAttribute('title')
  })

  it('applies a suggested amount and its source to the selected total', () => {
    const draft = createInvoiceDraft()
    draft.netTotalMinor = {
      value: 21008,
      status: 'uncertain',
      alternatives: [
        {
          value: 25210,
          label: 'Summe: · 252,10€',
          source: {
            page: 1,
            sourceText: '252,10€',
            sourceItemIds: ['net'],
          },
        },
      ],
    }
    const onChange = vi.fn()
    render(<InvoiceEditor draft={draft} onChange={onChange} />)

    fireEvent.change(
      screen.getByRole('combobox', {
        name: 'Nettosumme – weitere erkannte Beträge',
      }),
      { target: { value: '0' } },
    )

    expect(onChange.mock.calls[0]?.[0].netTotalMinor).toMatchObject({
      value: 25210,
      extractedValue: 25210,
      status: 'user-edited',
      source: { sourceItemIds: ['net'] },
    })
  })
})
