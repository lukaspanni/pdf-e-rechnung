import { fireEvent, render, screen, within } from '@testing-library/react'
import { StrictMode, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import { InvoiceEditor } from './invoice-editor'
import type { InvoiceDraft } from '@app/invoice-core'

function line(description: string): InvoiceDraft['lines'][number] {
  return {
    description: { value: description, status: 'extracted' },
    quantity: { value: 1, status: 'user-confirmed' },
    unitCode: { value: 'C62', status: 'user-confirmed' },
    unitPriceMinor: { value: 100, status: 'user-confirmed' },
    netAmountMinor: { value: 100, status: 'user-confirmed' },
    vatRateBasisPoints: { value: 1900, status: 'user-confirmed' },
  }
}

function confirmLines(position: number, count = 1) {
  fireEvent.click(
    screen.getByRole('button', {
      name: `Prüfbare Felder in Position ${position} bestätigen: ${count}`,
    }),
  )
}

function completedLine(index: number) {
  return screen.queryByRole('button', {
    name: new RegExp(`Position ${index} · Bezeichnung: .*erledigt`),
  })
}

describe('bulk-confirmed line checklist attribution', () => {
  it('confirms only the selected position', () => {
    const initial = createInvoiceDraft()
    const second = line('Second')
    second.quantity = { value: 2, status: 'extracted' }
    initial.lines = [line('First'), second]
    let updated = initial
    function Editor() {
      const [draft, setDraft] = useState(initial)
      return (
        <InvoiceEditor
          draft={draft}
          onChange={(next) => {
            updated = next
            setDraft(next)
          }}
        />
      )
    }
    render(<Editor />)

    expect(
      screen.getByRole('button', {
        name: 'Prüfbare Felder in Position 1 bestätigen: 1',
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Prüfbare Felder in Position 2 bestätigen: 2',
      }),
    ).toBeInTheDocument()

    confirmLines(2, 2)

    expect(updated.lines.map((item) => item.description.status)).toEqual([
      'extracted',
      'user-confirmed',
    ])
    expect(updated.lines.map((item) => item.quantity.status)).toEqual([
      'user-confirmed',
      'user-confirmed',
    ])
    expect(completedLine(1)).not.toBeInTheDocument()
    expect(completedLine(2)).toBeInTheDocument()
  })

  it('records an unanchored line after the confirmed update is cloned', () => {
    const initial = createInvoiceDraft()
    initial.lines = [line('Unanchored')]
    let updated = initial
    function Editor() {
      const [draft, setDraft] = useState(initial)
      return (
        <InvoiceEditor
          draft={draft}
          onChange={vi.fn()}
          onUpdate={(update) => {
            setDraft((current) => {
              updated = structuredClone(update(current))
              return updated
            })
          }}
        />
      )
    }
    render(<Editor />)

    confirmLines(1)

    expect(updated.lines[0]?.description.status).toBe('user-confirmed')
    const checklist = screen.getByRole('region', { name: 'Prüfcheckliste' })
    expect(
      within(checklist).getByRole('button', {
        name: /Position 1 · Bezeichnung: .*erledigt/,
      }),
    ).toBeInTheDocument()
  })

  it('does not attribute identical unanchored duplicates by position', () => {
    const initial = createInvoiceDraft()
    initial.lines = [line('Duplicate'), line('Duplicate')]
    let updated = initial
    function Editor() {
      const [draft, setDraft] = useState(initial)
      return (
        <InvoiceEditor
          draft={draft}
          onChange={(next) => {
            updated = next
            setDraft(next)
          }}
        />
      )
    }
    render(<Editor />)

    confirmLines(1)

    expect(updated.lines.map((item) => item.description.status)).toEqual([
      'user-confirmed',
      'extracted',
    ])
    expect(completedLine(1)).not.toBeInTheDocument()
    expect(completedLine(2)).not.toBeInTheDocument()
  })

  it('does not attribute lines that become identical after confirmation', () => {
    const initial = createInvoiceDraft()
    const alreadyConfirmed = line('Duplicate')
    alreadyConfirmed.description.status = 'user-confirmed'
    initial.lines = [line('Duplicate'), alreadyConfirmed]
    function Editor() {
      const [draft, setDraft] = useState(initial)
      return <InvoiceEditor draft={draft} onChange={setDraft} />
    }
    render(<Editor />)

    confirmLines(1)

    expect(completedLine(1)).not.toBeInTheDocument()
    expect(completedLine(2)).not.toBeInTheDocument()
  })

  it('records an unanchored confirmation under Strict Mode', () => {
    const initial = createInvoiceDraft()
    initial.lines = [line('Unanchored')]
    function Editor() {
      const [draft, setDraft] = useState(initial)
      return (
        <InvoiceEditor draft={draft} onChange={vi.fn()} onUpdate={setDraft} />
      )
    }
    render(
      <StrictMode>
        <Editor />
      </StrictMode>,
    )

    confirmLines(1)

    expect(completedLine(1)).toBeInTheDocument()
  })

  it('uses the same evidence when a delayed updater is replayed', () => {
    const initial = createInvoiceDraft()
    initial.lines = [line('Unanchored')]
    const updates: Array<(draft: InvoiceDraft) => InvoiceDraft> = []
    const onUpdate = (update: (draft: InvoiceDraft) => InvoiceDraft) =>
      updates.push(update)
    const onChange = vi.fn()
    const { rerender } = render(
      <InvoiceEditor draft={initial} onChange={onChange} onUpdate={onUpdate} />,
    )

    confirmLines(1)
    const update = updates[0]
    if (!update) throw new Error('Expected delayed update')
    const first = update(initial)
    const replay = update(initial)
    expect(replay).toEqual(first)
    expect(initial.lines[0]?.description.status).toBe('extracted')
    rerender(
      <InvoiceEditor
        draft={structuredClone(replay)}
        onChange={onChange}
        onUpdate={onUpdate}
      />,
    )

    expect(completedLine(1)).toBeInTheDocument()
  })

  it('does not attribute an abandoned result when other draft state changes', () => {
    const initial = createInvoiceDraft()
    initial.lines = [line('Unanchored')]
    const updates: Array<(draft: InvoiceDraft) => InvoiceDraft> = []
    const onUpdate = (update: (draft: InvoiceDraft) => InvoiceDraft) =>
      updates.push(update)
    const onChange = vi.fn()
    const { rerender } = render(
      <InvoiceEditor draft={initial} onChange={onChange} onUpdate={onUpdate} />,
    )

    confirmLines(1)
    const update = updates[0]
    if (!update) throw new Error('Expected delayed update')
    const otherResult = structuredClone(update(initial))
    otherResult.number = { value: 'OTHER', status: 'user-edited' }
    rerender(
      <InvoiceEditor
        draft={otherResult}
        onChange={onChange}
        onUpdate={onUpdate}
      />,
    )

    expect(otherResult.lines[0]?.description.status).toBe('user-confirmed')
    expect(completedLine(1)).not.toBeInTheDocument()
  })

  it('does not use the unanchored fallback for ambiguous source anchors', () => {
    const initial = createInvoiceDraft()
    initial.lines = [
      { ...line('First'), occurrence: { page: 1, sourceItemIds: ['shared'] } },
      { ...line('Second'), occurrence: { page: 1, sourceItemIds: ['shared'] } },
    ]
    function Editor() {
      const [draft, setDraft] = useState(initial)
      return <InvoiceEditor draft={draft} onChange={setDraft} />
    }
    render(<Editor />)

    confirmLines(1)

    expect(completedLine(1)).not.toBeInTheDocument()
    expect(completedLine(2)).not.toBeInTheDocument()
  })

  it.each(['reorder', 'replacement'] as const)(
    'does not attribute an unanchored line after a %s following confirmation',
    (change) => {
      const initial = createInvoiceDraft()
      initial.lines = [line('First'), line('Second')]
      let updated = initial
      function Editor() {
        const [draft, setDraft] = useState(initial)
        return (
          <InvoiceEditor
            draft={draft}
            onChange={vi.fn()}
            onUpdate={(update) => {
              setDraft((current) => {
                const next = structuredClone(update(current))
                if (change === 'reorder') next.lines.reverse()
                else {
                  const first = next.lines[0]
                  if (!first) throw new Error('Expected first line')
                  next.lines[0] = {
                    ...first,
                    quantity: { value: 2, status: 'user-confirmed' },
                  }
                }
                updated = next
                return next
              })
            }}
          />
        )
      }
      render(<Editor />)

      confirmLines(1)

      expect(updated.lines.map((item) => item.description.status)).toEqual(
        change === 'reorder'
          ? ['extracted', 'user-confirmed']
          : ['user-confirmed', 'extracted'],
      )
      expect(completedLine(1)).not.toBeInTheDocument()
      expect(completedLine(2)).not.toBeInTheDocument()
    },
  )

  it('does not confirm or attribute an unanchored replacement before a delayed update', () => {
    const initial = createInvoiceDraft()
    initial.lines = [line('Original')]
    const updates: Array<(draft: InvoiceDraft) => InvoiceDraft> = []
    const onUpdate = (update: (draft: InvoiceDraft) => InvoiceDraft) =>
      updates.push(update)
    const onChange = vi.fn()
    const { rerender } = render(
      <InvoiceEditor draft={initial} onChange={onChange} onUpdate={onUpdate} />,
    )

    confirmLines(1)
    const replacement = structuredClone(initial)
    replacement.lines = [line('Replacement')]
    const update = updates[0]
    if (!update) throw new Error('Expected delayed update')
    const updated = update(replacement)
    rerender(
      <InvoiceEditor draft={updated} onChange={onChange} onUpdate={onUpdate} />,
    )

    expect(updated.lines[0]?.description.status).toBe('extracted')
    expect(completedLine(1)).not.toBeInTheDocument()
  })

  it('does not confirm or attribute cloned, reordered lines in a delayed update', () => {
    const initial = createInvoiceDraft()
    initial.lines = [line('First'), line('Second')]
    const updates: Array<(draft: InvoiceDraft) => InvoiceDraft> = []
    const onUpdate = (update: (draft: InvoiceDraft) => InvoiceDraft) =>
      updates.push(update)
    const onChange = vi.fn()
    const { rerender } = render(
      <InvoiceEditor draft={initial} onChange={onChange} onUpdate={onUpdate} />,
    )

    confirmLines(1)
    const reordered = structuredClone(initial)
    reordered.lines.reverse()
    const update = updates[0]
    if (!update) throw new Error('Expected delayed update')
    const updated = update(reordered)
    rerender(
      <InvoiceEditor draft={updated} onChange={onChange} onUpdate={onUpdate} />,
    )

    expect(updated.lines.map((item) => item.description.status)).toEqual([
      'extracted',
      'extracted',
    ])
    expect(completedLine(1)).not.toBeInTheDocument()
    expect(completedLine(2)).not.toBeInTheDocument()
  })
})
