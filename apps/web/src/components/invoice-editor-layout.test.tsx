import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import { Field } from './invoice-editor-field'
import { InvoiceReview } from './invoice-editor-review'

describe('invoice review layout', () => {
  it('keeps the toolbar sticky and the checklist in normal flow', () => {
    const issue = {
      path: 'dueDate',
      message: 'Fälligkeit prüfen',
      severity: 'warning' as const,
      priority: 1,
    }
    render(
      <InvoiceReview
        draft={createInvoiceDraft()}
        reviewQueue={[issue]}
        reviewItems={[issue]}
        completedReviews={new Map()}
        selectedPath={null}
        canGenerate={false}
        generating={false}
      />,
    )

    const toolbar = document.getElementById('invoice-review-global')
    const checklist = screen.getByRole('region', { name: 'Prüfcheckliste' })
    expect(toolbar).toHaveClass('sticky', 'top-0', 'z-20')
    expect(toolbar).not.toContainElement(checklist)
    expect(checklist).not.toHaveClass('sticky')
  })

  it('keeps line-item fields top-aligned when helper/status content differs', () => {
    const onSelect = vi.fn()
    const onChange = vi.fn()
    render(
      <div className="grid grid-cols-2 gap-2">
        <Field
          path="lines.0.unitCode"
          label="Einheit 1"
          field={{
            value: 'C62',
            status: 'profile-suggested',
            origin: 'settings-default',
          }}
          onChange={onChange}
          onSelect={onSelect}
          selected={false}
          invalid={false}
          control={{ kind: 'unit-code' }}
        />
        <Field
          path="lines.0.unitPriceMinor"
          label="Einzelpreis 1"
          field={{ value: 19000, status: 'extracted' }}
          onChange={onChange}
          onSelect={onSelect}
          selected={false}
          invalid={false}
          numeric
        />
      </div>,
    )

    const unitField = screen
      .getByLabelText('Einheit 1')
      .closest('[data-invoice-field]')
    const priceField = screen
      .getByLabelText('Einzelpreis 1')
      .closest('[data-invoice-field]')

    expect(unitField).toHaveClass('self-start')
    expect(priceField).toHaveClass('self-start')
    expect(unitField?.parentElement).toBe(priceField?.parentElement)
    expect(
      screen.getByText(/Standardwert aus Einstellungen/),
    ).toBeInTheDocument()
  })
})
