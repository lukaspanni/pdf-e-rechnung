import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import {
  confirmPaymentReview,
  editDraftField,
  verifyInvoiceDraft,
} from '@app/invoice-core'
import { reviewedProfileDraft } from '../../../../packages/invoice-core/test/reviewed-profile-fixture'
import { InvoiceEditor } from './invoice-editor'
import type { InvoiceDraft } from '@app/invoice-core'
import { buildReviewQueue } from '@/lib/review'

describe('recipient application and section confirmation', () => {
  it('requires individual review of applied recipient evidence before export', () => {
    let initial = reviewedProfileDraft()
    initial.payment.printedPayable = editDraftField(
      { status: 'missing' },
      35700,
    )
    initial = confirmPaymentReview(initial)
    const buyer = initial.buyer
    const recipient = {
      id: 'one',
      name: buyer.name.value ?? '',
      street: buyer.street.value ?? '',
      postalCode: buyer.postalCode.value ?? '',
      city: buyer.city.value ?? '',
      countryCode: buyer.countryCode.value ?? '',
    }
    const detectedBuyer = structuredClone(initial.buyer)
    detectedBuyer.name = { value: recipient.name, status: 'extracted' }
    detectedBuyer.countryCode = {
      value: recipient.countryCode,
      status: 'extracted',
    }
    initial.buyer.name = { status: 'missing' }
    initial.buyer.countryCode = { status: 'missing' }
    initial.buyer.street = { value: recipient.street, status: 'extracted' }
    detectedBuyer.street = { value: recipient.street, status: 'user-confirmed' }
    const state: { draft: InvoiceDraft } = { draft: initial }
    const directory = {
      recipients: [recipient],
      detectedBuyer,
      problem: null,
      busy: false,
      legacy: { kind: 'none' as const, revision: 0 },
      legacyChanged: false,
      legacyAvailable: true,
      onAdd: () => Promise.resolve(true),
      onDelete: () => Promise.resolve(true),
      onImportLegacy: () => Promise.resolve(true),
    }
    function Editor() {
      const [draft, setDraft] = useState(initial)
      return (
        <InvoiceEditor
          draft={draft}
          recipientDirectory={directory}
          onChange={(next) => {
            state.draft = next
            setDraft(next)
          }}
        />
      )
    }
    render(<Editor />)
    fireEvent.change(screen.getByLabelText('Gespeicherter Empfänger'), {
      target: { value: 'one' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Auswahl übernehmen' }))
    expect(state.draft.buyer.name.reviewRequired).toBe(true)
    expect(state.draft.buyer.countryCode.reviewRequired).toBe(true)

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Prüfbare Felder in Rechnungsempfänger bestätigen: 1',
      }),
    )
    expect(state.draft.buyer.street.status).toBe('user-confirmed')
    expect(state.draft.buyer.name.reviewRequired).toBe(true)
    expect(state.draft.buyer.countryCode.reviewRequired).toBe(true)
    expect(buildReviewQueue(state.draft).map((item) => item.path)).toEqual(
      expect.arrayContaining(['buyer.name', 'buyer.countryCode']),
    )
    // Recipient changes invalidate the separate payment review; isolate it here.
    expect(() => verifyInvoiceDraft(confirmPaymentReview(state.draft))).toThrow(
      'Angaben müssen erneut geprüft werden.',
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Bestätigen: Name (Rechnungsempfänger)',
      }),
    )
    expect(() => verifyInvoiceDraft(confirmPaymentReview(state.draft))).toThrow(
      'Angaben müssen erneut geprüft werden.',
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Bestätigen: Land (Rechnungsempfänger)',
      }),
    )
    expect(state.draft.buyer.name.reviewRequired).toBeUndefined()
    expect(state.draft.buyer.countryCode.reviewRequired).toBeUndefined()
    expect(() =>
      verifyInvoiceDraft(confirmPaymentReview(state.draft)),
    ).not.toThrow()
  })
})
