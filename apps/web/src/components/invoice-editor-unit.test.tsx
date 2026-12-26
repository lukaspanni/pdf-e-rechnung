import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import { InvoiceEditor } from './invoice-editor'
import type { InvoiceDraft } from '@app/invoice-core'

function draftWithUnit(code: string, extracted = false): InvoiceDraft {
  const draft = createInvoiceDraft()
  draft.lines = [
    {
      description: { value: 'Artikel', status: 'missing' },
      quantity: { value: 1, status: 'missing' },
      unitCode: extracted
        ? {
            value: code,
            status: 'extracted',
            source: { page: 1, sourceText: code, sourceItemIds: ['unit-code'] },
          }
        : { value: code, status: 'missing' },
      unitPriceMinor: { value: 100, status: 'missing' },
      netAmountMinor: { value: 100, status: 'missing' },
      vatRateBasisPoints: { value: 1900, status: 'missing' },
    },
  ]
  return draft
}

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

describe('InvoiceEditor unit control', () => {
  it('selects readable unit labels while storing their EN codes', async () => {
    const onDraftChange = vi.fn()
    const user = userEvent.setup()
    render(
      <StatefulEditor
        initialDraft={draftWithUnit('C62')}
        onDraftChange={onDraftChange}
      />,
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

  it('shows the custom-code input and link only after choosing custom', async () => {
    const onDraftChange = vi.fn()
    const user = userEvent.setup()
    render(
      <StatefulEditor
        initialDraft={draftWithUnit('C62')}
        onDraftChange={onDraftChange}
      />,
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
    render(
      <InvoiceEditor draft={draftWithUnit('ZZZ', true)} onChange={vi.fn()} />,
    )
    expect(screen.getByLabelText('Einheit 1 – eigener Code')).toHaveValue('ZZZ')
    expect(
      screen.getByRole('link', { name: 'Einheitencodes nachschlagen' }),
    ).toBeInTheDocument()
  })

  it('keeps custom mode while clearing and replacing an existing code', async () => {
    const onDraftChange = vi.fn()
    const user = userEvent.setup()
    render(
      <StatefulEditor
        initialDraft={draftWithUnit('ZZZ', true)}
        onDraftChange={onDraftChange}
      />,
    )
    const custom = screen.getByLabelText('Einheit 1 – eigener Code')
    await user.clear(custom)
    expect(custom).toBeInTheDocument()
    expect(custom).toHaveFocus()
    expect(custom).toHaveValue('')
    await user.type(custom, 'KWH')
    expect(onDraftChange.mock.lastCall?.[0].lines[0]?.unitCode.value).toBe(
      'KWH',
    )
  })

  it('keeps custom mode through a preset prefix until a preset is selected', async () => {
    const onDraftChange = vi.fn()
    const user = userEvent.setup()
    render(
      <StatefulEditor
        initialDraft={draftWithUnit('C62')}
        onDraftChange={onDraftChange}
      />,
    )
    const unit = screen.getByLabelText('Einheit 1')
    await user.selectOptions(unit, '__custom_unit_code__')
    const custom = screen.getByLabelText('Einheit 1 – eigener Code')
    await user.type(custom, 'EA')
    expect(custom).toBeInTheDocument()
    expect(custom).toHaveFocus()
    expect(unit).toHaveValue('__custom_unit_code__')
    await user.type(custom, 'M')
    expect(custom).toHaveValue('EAM')
    expect(onDraftChange.mock.lastCall?.[0].lines[0]?.unitCode.value).toBe(
      'EAM',
    )
    await user.selectOptions(unit, 'H87')
    expect(
      screen.queryByLabelText('Einheit 1 – eigener Code'),
    ).not.toBeInTheDocument()
    expect(onDraftChange.mock.lastCall?.[0].lines[0]?.unitCode.value).toBe(
      'H87',
    )
  })
})
