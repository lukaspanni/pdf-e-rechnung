import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import { RecipientDirectory } from './recipient-directory'
import type { InvoiceDraft } from '@app/invoice-core'
import type { Recipient } from '@/lib/recipient-companies'

const record: Recipient = {
  id: 'one',
  name: 'Fiktiv GmbH',
  street: 'Musterweg 1',
  postalCode: '12345',
  city: 'Musterstadt',
  countryCode: '',
}
function Editor({
  initial,
  onUpdate,
}: {
  initial: InvoiceDraft
  onUpdate: (draft: InvoiceDraft) => void
}) {
  const [draft, setDraft] = useState(initial)
  const [recipients, setRecipients] = useState([record])
  return (
    <RecipientDirectory
      draft={draft}
      applyUpdate={(change) =>
        setDraft((current) => {
          const next = change(current)
          onUpdate(next)
          return next
        })
      }
      directory={{
        recipients,
        problem: null,
        detectedBuyer: initial.buyer,
        onChange: setRecipients,
      }}
    />
  )
}

describe('recipient directory controls', () => {
  it('requires explicit apply, preserves evidence and review, and clears an absent country', async () => {
    const user = userEvent.setup()
    const draft = createInvoiceDraft()
    draft.buyer.name = {
      value: 'Fiktiv GmbH',
      status: 'extracted',
      source: { page: 1, sourceText: 'Fiktiv GmbH', sourceItemIds: ['name'] },
    }
    draft.buyer.street = {
      value: 'Alt 2',
      status: 'uncertain',
      source: { page: 1, sourceText: 'Alt 2', sourceItemIds: ['street'] },
    }
    draft.buyer.countryCode = { value: 'DE', status: 'extracted' }
    draft.buyer.vatId = { value: 'VAT', status: 'extracted' }
    const onUpdate = vi.fn()
    render(<Editor initial={draft} onUpdate={onUpdate} />)
    expect(screen.getByLabelText('Gespeicherter Empfänger')).toHaveValue('')
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    expect(onUpdate).not.toHaveBeenCalled()
    expect(screen.getByText(/Übernehmen ersetzt/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Auswahl übernehmen' }))
    const result = onUpdate.mock.lastCall?.[0] as InvoiceDraft
    expect(result.buyer.name).toEqual(draft.buyer.name)
    expect(result.buyer.street).toMatchObject({
      value: record.street,
      status: 'user-edited',
      source: draft.buyer.street.source,
      extractedValue: 'Alt 2',
      competingEvidence: { value: 'Alt 2' },
      extractionMethod: 'user',
    })
    expect(result.buyer.countryCode).toMatchObject({
      value: '',
      status: 'user-edited',
      competingEvidence: { value: 'DE' },
    })
    expect(result.buyer.vatId).toEqual(draft.buyer.vatId)
    expect(screen.getByText(/Abweichend: Straße/)).toBeInTheDocument()
  })

  it('validates, requires save and delete confirmation, and rejects duplicates', async () => {
    const user = userEvent.setup()
    const draft = createInvoiceDraft()
    for (const key of [
      'name',
      'street',
      'postalCode',
      'city',
      'countryCode',
    ] as const)
      draft.buyer[key] = { value: record[key], status: 'user-edited' }
    render(<Editor initial={draft} onUpdate={vi.fn()} />)
    await user.click(
      screen.getByRole('button', { name: 'Empfänger speichern' }),
    )
    expect(
      screen.getByText('Dieser Empfänger ist bereits gespeichert.'),
    ).toBeInTheDocument()
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    await user.click(screen.getByRole('button', { name: 'Auswahl löschen' }))
    expect(
      screen.getByRole('option', { name: /Fiktiv GmbH/ }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Löschen bestätigen' }))
    expect(
      screen.queryByRole('option', { name: /Fiktiv GmbH/ }),
    ).not.toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: 'Empfänger speichern' }),
    )
    expect(
      screen.queryByRole('option', { name: /Fiktiv GmbH/ }),
    ).not.toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: 'Speichern bestätigen' }),
    )
    expect(
      screen.getByRole('option', { name: /Fiktiv GmbH/ }),
    ).toBeInTheDocument()
    expect(screen.getByText(/unverschlüsselt/)).toHaveTextContent(
      'konfigurierten Dienst',
    )
  })

  it('rejects incomplete values', () => {
    render(<Editor initial={createInvoiceDraft()} onUpdate={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Empfänger speichern' }))
    expect(
      screen.getByText(/Name, Straße, PLZ und Ort sind erforderlich/),
    ).toBeInTheDocument()
  })
})
