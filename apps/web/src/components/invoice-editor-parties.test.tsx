import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { applySellerProfile, createInvoiceDraft } from '@app/invoice-core'
import { InvoiceEditor } from './invoice-editor'
import type { InvoiceDraft } from '@app/invoice-core'
import {
  applyInvoiceDefaults,
  reconcileInvoiceDefaults,
} from '@/lib/invoice-defaults'
import { buildReviewQueue } from '@/lib/review'

const profile = {
  name: 'Fiktiv GmbH',
  street: 'Musterweg 1',
  iban: 'DE89370400440532013000',
  bic: 'COBADEFFXXX',
}

function Editor({ initial }: { initial: InvoiceDraft }) {
  const [draft, setDraft] = useState(() => applySellerProfile(initial, profile))
  return (
    <InvoiceEditor
      draft={draft}
      sellerProfile={profile}
      onChange={setDraft}
      onUpdate={(update) =>
        setDraft((current) => applySellerProfile(update(current), profile))
      }
    />
  )
}

describe('seller profile suggestions', () => {
  it('warns that country extraction may be incomplete and requires checking', () => {
    render(<Editor initial={createInvoiceDraft()} />)
    expect(
      screen.getAllByText(
        'Nicht erkannte Länderangaben können fehlen. Bitte das Land anhand des Belegs prüfen und fehlende Angaben manuell ergänzen.',
      ),
    ).toHaveLength(2)
  })

  it('requires individual confirmation for default countries and keeps review available', () => {
    let updated: InvoiceDraft | undefined
    function EditorWithCountryDefaults() {
      const [draft, setDraft] = useState(() =>
        applyInvoiceDefaults(
          createInvoiceDraft(),
          { invoiceNumberPatterns: [] },
          '2026-01-01',
        ),
      )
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

    const { container } = render(<EditorWithCountryDefaults />)
    const sellerConfirm = container.querySelector<HTMLButtonElement>(
      '#invoice-seller-countryCode-confirm',
    )
    const buyerConfirm = container.querySelector<HTMLButtonElement>(
      '#invoice-buyer-countryCode-confirm',
    )
    expect(sellerConfirm).toBeInTheDocument()
    expect(buyerConfirm).toBeInTheDocument()
    expect(
      screen.queryByRole('button', {
        name: /Prüfbare Felder in (Rechnungssteller|Rechnungsempfänger) bestätigen/,
      }),
    ).not.toBeInTheDocument()
    expect(
      screen.getAllByText(
        'Nicht erkannte Länderangaben können fehlen. Bitte das Land anhand des Belegs prüfen und fehlende Angaben manuell ergänzen.',
      ),
    ).toHaveLength(2)

    fireEvent.click(sellerConfirm!)

    expect(updated?.seller.countryCode.status).toBe('user-confirmed')
    expect(updated?.buyer.countryCode.status).toBe('profile-suggested')
    expect(
      container.querySelector('#invoice-buyer-countryCode-confirm'),
    ).toBeInTheDocument()
  })

  it('keeps an alternative selected in the editor resolved on an identical retry', () => {
    const frenchSource = {
      page: 2,
      sourceText: 'France',
      sourceItemIds: ['country-fr'],
    }
    const extracted = createInvoiceDraft()
    extracted.documentIdentity = 'country-document'
    extracted.seller.countryCode = {
      status: 'missing',
      alternatives: [{ value: 'FR', source: frenchSource }],
    }
    let updated = extracted
    function AlternativeEditor() {
      const [draft, setDraft] = useState(extracted)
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

    const { container } = render(<AlternativeEditor />)
    const countryAlternatives = container.querySelector<HTMLSelectElement>(
      '#invoice-seller-countryCode-alternatives',
    )
    expect(countryAlternatives).toBeInTheDocument()
    fireEvent.change(countryAlternatives!, { target: { value: '0' } })
    expect(updated.seller.countryCode).toMatchObject({
      value: 'FR',
      status: 'user-edited',
      source: frenchSource,
    })

    const retry = reconcileInvoiceDefaults(
      structuredClone(extracted),
      updated,
      { invoiceNumberPatterns: [] },
      '2026-01-02',
    )

    expect(retry.seller.countryCode).toMatchObject({
      value: 'FR',
      status: 'user-edited',
    })
    expect(retry.seller.countryCode.competingEvidence).toBeUndefined()
    expect(buildReviewQueue(retry)).not.toContainEqual(
      expect.objectContaining({ path: 'seller.countryCode' }),
    )
  })

  it('prefills and labels suggestions alongside matching PDF seller evidence', () => {
    const draft = createInvoiceDraft()
    draft.seller.name = {
      value: profile.name,
      status: 'extracted',
      source: { page: 1, sourceText: profile.name, sourceItemIds: ['name'] },
    }
    const { container } = render(<Editor initial={draft} />)
    expect(container.querySelector('#invoice-seller-street')).toHaveValue(
      profile.street,
    )
    expect(screen.getByLabelText('IBAN')).toHaveValue(profile.iban)
    expect(screen.getAllByText('Aus Einstellungen – prüfen')).toHaveLength(3)
    expect(
      screen.queryByRole('button', { name: /dem Profil zuordnen/ }),
    ).not.toBeInTheDocument()
    for (const field of [
      'seller-name',
      'seller-street',
      'payment-iban',
      'payment-bic',
    ]) {
      const button = container.querySelector(`#invoice-${field}-confirm`)
      expect(button).toBeInTheDocument()
      fireEvent.click(button!)
    }
    expect(
      screen.queryByText('Aus Einstellungen – prüfen'),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /manuell übernehmen/ }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Kontodaten als zusammengehörig/ }),
    ).not.toBeInTheDocument()
  })

  it('shows conflicting seller evidence and profile values without replacing either', () => {
    const draft = createInvoiceDraft()
    draft.seller.name = { value: 'Andere GmbH', status: 'extracted' }
    const { container } = render(<Editor initial={draft} />)
    expect(container.querySelector('#invoice-seller-name')).toHaveValue(
      'Andere GmbH',
    )
    expect(container.querySelector('#invoice-seller-street')).toHaveValue(
      profile.street,
    )
    expect(
      screen.getByText('Name: Andere GmbH (Einstellungen: Fiktiv GmbH)'),
    ).toBeInTheDocument()
    expect(screen.getAllByText('Aus Einstellungen – prüfen')).toHaveLength(3)
  })

  it('explains an unchanged profile BIC paired with a different IBAN', () => {
    render(<Editor initial={createInvoiceDraft()} />)
    fireEvent.click(document.querySelector('#invoice-payment-bic-confirm')!)
    fireEvent.change(screen.getByLabelText('IBAN'), {
      target: { value: 'DE00123456789012345678' },
    })
    expect(
      screen.getByText(
        /Die BIC aus den Einstellungen gehört zu einer anderen IBAN/,
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /Die BIC aus den Einstellungen gehört nicht zur aktuellen IBAN/,
      ),
    ).toHaveTextContent('BIC ändern oder entfernen')
    expect(
      screen.queryByRole('button', {
        name: 'Kontodaten als zusammengehörig manuell bestätigen',
      }),
    ).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('BIC'), { target: { value: '' } })
    expect(
      screen.queryByText(
        /Die BIC aus den Einstellungen gehört zu einer anderen IBAN/,
      ),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(
        /Die BIC aus den Einstellungen gehört nicht zur aktuellen IBAN/,
      ),
    ).not.toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Kontodaten als zusammengehörig manuell bestätigen',
      }),
    )
    expect(screen.getByLabelText('IBAN')).toHaveValue('DE00123456789012345678')
    expect(screen.getByLabelText('BIC')).toHaveValue('')
    expect(
      screen.queryByRole('button', {
        name: 'Kontodaten als zusammengehörig manuell bestätigen',
      }),
    ).not.toBeInTheDocument()
  })
})
