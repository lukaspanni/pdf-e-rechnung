import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { applySellerProfile, createInvoiceDraft } from '@app/invoice-core'
import { InvoiceEditor } from './invoice-editor'
import type { InvoiceDraft } from '@app/invoice-core'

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
