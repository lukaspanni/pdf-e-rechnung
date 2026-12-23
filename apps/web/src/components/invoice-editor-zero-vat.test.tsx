import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  mapExtractionResultToDraft,
  runInvoiceExtraction,
} from '@app/invoice-extraction'
import { verifyInvoiceDraft } from '@app/invoice-core'
import { zeroVatDraft } from '../../../../packages/invoice-core/test/zero-vat-fixture'
import { InvoiceEditor } from './invoice-editor'
import type { InvoiceDraft } from '@app/invoice-core'
import { reconcileExtraction } from '@/lib/reconcile-extraction'

function Editor({
  initial,
  save,
}: {
  initial: InvoiceDraft
  save: (draft: InvoiceDraft) => void
}) {
  const [draft, setDraft] = useState(initial)
  return (
    <InvoiceEditor
      draft={draft}
      onChange={(next) => {
        save(next)
        setDraft(next)
      }}
    />
  )
}

describe('0% VAT selection', () => {
  it('lets a reviewer select E or AE, enter reasons, and reviews the reason again on category changes', () => {
    let current = zeroVatDraft()
    delete current.buyer.vatId // Older drafts did not initialize this field.
    render(
      <Editor
        initial={current}
        save={(next) => {
          current = next
        }}
      />,
    )
    const category = screen.getByLabelText(
      'Umsatzsteuerkategorie für alle 0-%-Positionen',
    )
    expect(category).toHaveValue('')
    fireEvent.change(screen.getByLabelText('Unbedingter Zahlbetrag laut PDF'), {
      target: { value: '100,00' },
    })
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Brutto, Währung, Zahlbetrag und Zahlungsdaten mit aktueller PDF verglichen',
      }),
    )
    fireEvent.change(category, { target: { value: 'E' } })
    fireEvent.click(
      screen.getByRole('button', {
        name: /^Grund für Steuerbefreiung bzw\. Steuerschuldnerschaft: /,
      }),
    )
    expect(
      screen.getByLabelText(
        'Grund für Steuerbefreiung bzw. Steuerschuldnerschaft',
      ),
    ).toHaveFocus()
    fireEvent.change(
      screen.getByLabelText(
        'Grund für Steuerbefreiung bzw. Steuerschuldnerschaft',
      ),
      { target: { value: 'Steuerfrei nach § 4 UStG' } },
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: /Kategorie, Grund und 0-%-Positionen/,
      }),
    )
    expect(verifyInvoiceDraft(current).vatBreakdown[0]?.vatCategory).toBe('E')
    fireEvent.change(category, { target: { value: 'AE' } })
    expect(() => verifyInvoiceDraft(current)).toThrow(/Grund/)
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Grund für diese Kategorie übernehmen',
      }),
    )
    expect(() => verifyInvoiceDraft(current)).toThrow(
      /Umsatzsteuer-ID des Empfängers/,
    )
    fireEvent.change(
      screen.getByLabelText(
        'Grund für Steuerbefreiung bzw. Steuerschuldnerschaft',
      ),
      { target: { value: 'Reverse charge' } },
    )
    fireEvent.change(screen.getByLabelText('Umsatzsteuer-ID des Empfängers'), {
      target: { value: 'DE123456789' },
    })
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Brutto, Währung, Zahlbetrag und Zahlungsdaten mit aktueller PDF verglichen',
      }),
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: /Kategorie, Grund und 0-%-Positionen/,
      }),
    )
    const invoice = verifyInvoiceDraft(current)
    expect(invoice.lines[0]?.vatCategory).toBe('AE')
    expect(invoice.vatBreakdown[0]).toMatchObject({
      vatCategory: 'AE',
      exemptionReason: 'Reverse charge',
    })
  })

  it('navigates to an unresolved 0% category in the review checklist', () => {
    const draft = zeroVatDraft()
    draft.zeroVatCategory = { value: 'E', status: 'extracted' }
    render(<Editor initial={draft} save={() => {}} />)
    fireEvent.click(
      screen.getByRole('button', { name: /^Umsatzsteuerkategorie für 0 %: / }),
    )
    expect(
      screen.getByLabelText('Umsatzsteuerkategorie für alle 0-%-Positionen'),
    ).toHaveFocus()
    fireEvent.click(
      screen.getByRole('button', { name: 'Kategorie bestätigen' }),
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: /Kategorie, Grund und 0-%-Positionen/,
      }),
    )
    expect(
      screen.queryByRole('button', {
        name: /^Umsatzsteuerkategorie für 0 %: /,
      }),
    ).not.toBeInTheDocument()
  })

  it.each(['E', 'AE'] as const)(
    'keeps %s selection and reason through extraction and an in-flight UI reconciliation',
    async (category) => {
      const doc = {
        pages: [
          {
            number: 1,
            textItems: [{ id: 'net', text: 'Nettobetrag 100,00 EUR' }],
          },
        ],
      }
      const first = await runInvoiceExtraction(doc)
      const current = structuredClone(first.draft!)
      current.zeroVatCategory = { value: category, status: 'user-edited' }
      current.zeroVatExemptionReason = {
        value: 'Steuerfrei nach § 4 UStG',
        status: 'user-edited',
      }
      current.zeroVatReasonCategory = { value: category, status: 'user-edited' }
      if (category === 'AE')
        current.buyer.vatId = { value: 'DE123456789', status: 'user-edited' }
      const direct = mapExtractionResultToDraft(first, current, true)
      const rerun = (
        await runInvoiceExtraction(doc, { existingDraft: current })
      ).draft!
      for (const draft of [
        direct,
        rerun,
        reconcileExtraction(first.draft!, current),
      ]) {
        expect(draft.zeroVatCategory).toEqual(current.zeroVatCategory)
        expect(draft.zeroVatExemptionReason).toEqual(
          current.zeroVatExemptionReason,
        )
        expect(draft.zeroVatReasonCategory).toEqual(
          current.zeroVatReasonCategory,
        )
        if (category === 'AE')
          expect(draft.buyer.vatId).toEqual(current.buyer.vatId)
      }
      const other = (
        await runInvoiceExtraction(
          {
            pages: [
              {
                number: 1,
                textItems: [{ id: 'other', text: 'Andere Rechnung' }],
              },
            ],
          },
          { existingDraft: current },
        )
      ).draft!
      expect(other.zeroVatCategory?.value).toBeUndefined()
      expect(other.zeroVatExemptionReason?.value).toBeUndefined()
      expect(other.zeroVatReasonCategory?.value).toBeUndefined()
      expect(other.buyer.vatId?.value).toBeUndefined()
      expect(
        reconcileExtraction(other, current).zeroVatCategory?.value,
      ).toBeUndefined()
    },
  )
})
