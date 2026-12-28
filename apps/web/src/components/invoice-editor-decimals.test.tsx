import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import { InvoiceEditor } from './invoice-editor'
import type { InvoiceDraft } from '@app/invoice-core'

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

describe('InvoiceEditor decimal inputs', () => {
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
})
