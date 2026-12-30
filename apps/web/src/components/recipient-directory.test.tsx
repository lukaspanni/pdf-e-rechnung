import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  confirmDraftField,
  createInvoiceDraft,
  editDraftField,
  verifyInvoiceDraft,
} from '@app/invoice-core'
import { RecipientDirectory } from './recipient-directory'
import type { DraftParty, InvoiceDraft } from '@app/invoice-core'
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
  detectedBuyer = initial.buyer,
}: {
  initial: InvoiceDraft
  onUpdate: (draft: InvoiceDraft) => void
  detectedBuyer?: DraftParty | null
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
        detectedBuyer,
        busy: false,
        legacy: { kind: 'none', revision: 0 },
        legacyChanged: false,
        legacyAvailable: true,
        onAdd: (recipient) => {
          setRecipients((current) => [...current, recipient])
          return Promise.resolve(true)
        },
        onDelete: (recipient) => {
          setRecipients((current) =>
            current.filter((entry) => entry.id !== recipient.id),
          )
          return Promise.resolve(true)
        },
        onImportLegacy: () => Promise.resolve(true),
      }}
    />
  )
}

describe('recipient directory controls', () => {
  it('confirms deletion of the shown snapshot even if the list refreshes', async () => {
    const user = userEvent.setup()
    const original = { ...record, revision: 'old' }
    const replacement = { ...record, name: 'Neue GmbH', revision: 'new' }
    const onDelete = vi.fn().mockResolvedValue(false)
    const draft = createInvoiceDraft()
    const directory = {
      recipients: [original],
      detectedBuyer: draft.buyer,
      problem: null,
      busy: false,
      legacy: { kind: 'none' as const, revision: 0 },
      legacyChanged: false,
      legacyAvailable: true,
      onAdd: vi.fn(),
      onDelete,
      onImportLegacy: vi.fn(),
    }
    const { rerender } = render(
      <RecipientDirectory
        draft={draft}
        applyUpdate={vi.fn()}
        directory={directory}
      />,
    )
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    await user.click(screen.getByRole('button', { name: 'Auswahl löschen' }))
    rerender(
      <RecipientDirectory
        draft={draft}
        applyUpdate={vi.fn()}
        directory={{ ...directory, recipients: [replacement] }}
      />,
    )
    expect(
      screen.getByText(/Gespeicherten Empfänger Fiktiv GmbH/),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Löschen bestätigen' }))
    expect(onDelete).toHaveBeenCalledWith(original)
    expect(
      await screen.findByText(/Verzeichnis wurde geändert/),
    ).toBeInTheDocument()
  })
  it('requires review for alternatives retained in the current draft even if absent from the latest detection', async () => {
    const user = userEvent.setup()
    const draft = createInvoiceDraft()
    draft.buyer.countryCode = {
      status: 'missing',
      alternatives: [
        {
          value: 'AT',
          source: {
            page: 1,
            sourceText: 'Österreich',
            sourceItemIds: ['country'],
          },
        },
      ],
    }
    const detectedBuyer = createInvoiceDraft().buyer
    const onUpdate = vi.fn()
    render(
      <Editor
        initial={draft}
        detectedBuyer={detectedBuyer}
        onUpdate={onUpdate}
      />,
    )
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    await user.click(screen.getByRole('button', { name: 'Auswahl übernehmen' }))
    const next = onUpdate.mock.lastCall?.[0] as InvoiceDraft
    expect(next.buyer.countryCode).toMatchObject({
      reviewRequired: true,
      alternatives: draft.buyer.countryCode.alternatives,
    })
    expect(() => verifyInvoiceDraft(next)).toThrow(
      'Angaben müssen erneut geprüft werden.',
    )
  })
  it('requires explicit review of matching unconfirmed PDF evidence and retained VAT', async () => {
    const user = userEvent.setup()
    const draft = createInvoiceDraft()
    draft.buyer.vatId = { value: 'DE123', status: 'user-confirmed' }
    const detectedBuyer = structuredClone(draft.buyer)
    detectedBuyer.name = { value: record.name, status: 'extracted' }
    const onUpdate = vi.fn()
    render(
      <Editor
        initial={draft}
        detectedBuyer={detectedBuyer}
        onUpdate={onUpdate}
      />,
    )
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    await user.click(screen.getByRole('button', { name: 'Auswahl übernehmen' }))
    const next = onUpdate.mock.lastCall?.[0] as InvoiceDraft
    expect(next.buyer.name).toMatchObject({
      value: record.name,
      reviewRequired: true,
    })
    expect(next.buyer.vatId).toMatchObject({
      value: 'DE123',
      reviewRequired: true,
    })
    expect(() => verifyInvoiceDraft(next)).toThrow(
      'Angaben müssen erneut geprüft werden.',
    )
    next.buyer.name = confirmDraftField(next.buyer.name)
    expect(() => verifyInvoiceDraft(next)).toThrow(
      'Angaben müssen erneut geprüft werden.',
    )
    next.buyer.vatId = confirmDraftField(next.buyer.vatId!)
    expect(next.buyer.vatId).not.toHaveProperty('reviewRequired')
  })

  it('preserves ambiguous missing PDF alternatives and requires review', async () => {
    const user = userEvent.setup()
    const draft = createInvoiceDraft()
    const detectedBuyer = structuredClone(draft.buyer)
    const source = {
      page: 1,
      sourceText: 'Deutschland / Österreich',
      sourceItemIds: ['country'],
    }
    detectedBuyer.countryCode = {
      status: 'missing',
      alternatives: [
        { value: 'DE', source },
        { value: 'AT', source },
      ],
    }
    const onUpdate = vi.fn()
    render(
      <Editor
        initial={draft}
        detectedBuyer={detectedBuyer}
        onUpdate={onUpdate}
      />,
    )
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    await user.click(screen.getByRole('button', { name: 'Auswahl übernehmen' }))
    const next = onUpdate.mock.lastCall?.[0] as InvoiceDraft
    expect(next.buyer.countryCode).toMatchObject({
      reviewRequired: true,
      alternatives: detectedBuyer.countryCode.alternatives,
    })
    expect(() => verifyInvoiceDraft(next)).toThrow(
      'Angaben müssen erneut geprüft werden.',
    )
  })

  it('requires review for a missing country with unrecognized source text', async () => {
    const user = userEvent.setup()
    const draft = createInvoiceDraft()
    const detectedBuyer = structuredClone(draft.buyer)
    const source = {
      page: 1,
      sourceText: 'Unbekanntes Land',
      sourceItemIds: ['country'],
    }
    detectedBuyer.countryCode = { status: 'missing', source }
    const onUpdate = vi.fn()
    render(
      <Editor
        initial={draft}
        detectedBuyer={detectedBuyer}
        onUpdate={onUpdate}
      />,
    )
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    await user.click(screen.getByRole('button', { name: 'Auswahl übernehmen' }))
    const next = onUpdate.mock.lastCall?.[0] as InvoiceDraft
    expect(next.buyer.countryCode).toMatchObject({
      reviewRequired: true,
      source,
    })
    expect(() => verifyInvoiceDraft(next)).toThrow(
      'Angaben müssen erneut geprüft werden.',
    )
    next.buyer.countryCode = confirmDraftField(next.buyer.countryCode)
    expect(next.buyer.countryCode).not.toHaveProperty('reviewRequired')
  })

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
    expect(result.buyer.vatId).toMatchObject({
      value: 'VAT',
      status: 'user-edited',
      reviewRequired: true,
    })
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

  it('displays a partial address candidate with differing name and missing city', () => {
    const draft = createInvoiceDraft()
    draft.buyer.name = { value: 'Andere GmbH', status: 'extracted' }
    draft.buyer.street = { value: record.street, status: 'extracted' }
    draft.buyer.postalCode = { value: record.postalCode, status: 'extracted' }
    render(<Editor initial={draft} onUpdate={vi.fn()} />)
    expect(screen.getByText(/Abweichend: Name/)).toHaveTextContent(
      'Vergleich unvollständig: Ort',
    )
  })

  it('reopens confirmed PDF conflicts and requires VAT review on recipient change', async () => {
    const user = userEvent.setup()
    const draft = createInvoiceDraft()
    draft.buyer.name = {
      value: 'Andere GmbH',
      extractedValue: 'Andere GmbH',
      status: 'user-confirmed',
      source: { page: 1, sourceText: 'Andere GmbH', sourceItemIds: ['name'] },
    }
    draft.buyer.vatId = { value: 'DE123', status: 'user-confirmed' }
    const onUpdate = vi.fn()
    render(<Editor initial={draft} onUpdate={onUpdate} />)
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    await user.click(screen.getByRole('button', { name: 'Auswahl übernehmen' }))
    const next = onUpdate.mock.lastCall?.[0] as InvoiceDraft
    expect(next.buyer.name).toMatchObject({
      value: record.name,
      status: 'user-edited',
      competingEvidence: {
        value: 'Andere GmbH',
        source: draft.buyer.name.source,
      },
    })
    expect(next.buyer.vatId).toMatchObject({
      value: 'DE123',
      status: 'user-edited',
      reviewRequired: true,
    })
  })

  it('requires review when a previously confirmed value has no retained PDF metadata', async () => {
    const user = userEvent.setup()
    const draft = createInvoiceDraft()
    draft.buyer.name = { value: 'Andere GmbH', status: 'user-confirmed' }
    const onUpdate = vi.fn()
    render(<Editor initial={draft} onUpdate={onUpdate} />)
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    await user.click(screen.getByRole('button', { name: 'Auswahl übernehmen' }))
    expect(
      (onUpdate.mock.lastCall?.[0] as InvoiceDraft).buyer.name,
    ).toMatchObject({ value: record.name, reviewRequired: true })
  })

  it.each(['name', 'street', 'postalCode', 'city', 'countryCode'] as const)(
    'requires renewed review for a confirmed %s even when PDF evidence matches',
    async (key) => {
      const user = userEvent.setup()
      const draft = createInvoiceDraft()
      draft.buyer[key] = {
        value: 'Vorher',
        status: 'user-confirmed',
        pdfEvidence: { value: record[key] },
      }
      const detectedBuyer = {
        ...draft.buyer,
        [key]: { value: record[key], status: 'extracted' as const },
      }
      const onUpdate = vi.fn()
      render(
        <Editor
          initial={draft}
          onUpdate={onUpdate}
          detectedBuyer={detectedBuyer}
        />,
      )
      await user.selectOptions(
        screen.getByLabelText('Gespeicherter Empfänger'),
        'one',
      )
      await user.click(
        screen.getByRole('button', { name: 'Auswahl übernehmen' }),
      )
      const next = onUpdate.mock.lastCall?.[0] as InvoiceDraft
      expect(next.buyer[key]).toMatchObject({
        value: record[key],
        status: 'user-edited',
        reviewRequired: true,
        pdfEvidence: { value: record[key] },
      })
      expect(() => verifyInvoiceDraft(next)).toThrow(
        'Angaben müssen erneut geprüft werden.',
      )
      expect(confirmDraftField(next.buyer[key])).not.toHaveProperty(
        'reviewRequired',
      )
    },
  )

  it.each(['name', 'street', 'postalCode', 'city', 'countryCode'] as const)(
    'requires renewed review when applying over a manual %s correction',
    async (key) => {
      const user = userEvent.setup()
      const draft = createInvoiceDraft()
      const extracted = {
        value: record[key],
        status: 'extracted' as const,
        source: { page: 1, sourceText: record[key], sourceItemIds: [key] },
      }
      const detectedBuyer = { ...draft.buyer, [key]: extracted }
      draft.buyer[key] = editDraftField(extracted, 'Manuell korrigiert')
      const onUpdate = vi.fn()
      render(
        <Editor
          initial={draft}
          onUpdate={onUpdate}
          detectedBuyer={detectedBuyer}
        />,
      )
      await user.selectOptions(
        screen.getByLabelText('Gespeicherter Empfänger'),
        'one',
      )
      await user.click(
        screen.getByRole('button', { name: 'Auswahl übernehmen' }),
      )
      const next = onUpdate.mock.lastCall?.[0] as InvoiceDraft
      expect(next.buyer[key]).toMatchObject({
        value: record[key],
        status: 'user-edited',
        reviewRequired: true,
        extractedValue: record[key],
        source: extracted.source,
      })
      expect(next.buyer[key].competingEvidence).toBeUndefined()
      expect(() => verifyInvoiceDraft(next)).toThrow(
        'Angaben müssen erneut geprüft werden.',
      )
      expect(confirmDraftField(next.buyer[key])).not.toHaveProperty(
        'reviewRequired',
      )
    },
  )

  it('does not re-review an unchanged manual value when its PDF evidence agrees', async () => {
    const user = userEvent.setup()
    const draft = createInvoiceDraft()
    draft.buyer.name = {
      value: record.name,
      extractedValue: record.name,
      status: 'user-edited',
    }
    const onUpdate = vi.fn()
    render(<Editor initial={draft} onUpdate={onUpdate} />)
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    await user.click(screen.getByRole('button', { name: 'Auswahl übernehmen' }))
    const next = onUpdate.mock.lastCall?.[0] as InvoiceDraft
    expect(next.buyer.name).toEqual(draft.buyer.name)
  })

  it('retains unresolved competing evidence when a later detection differs', async () => {
    const user = userEvent.setup()
    const draft = createInvoiceDraft()
    draft.buyer.name = {
      value: 'Andere GmbH',
      status: 'user-confirmed',
      competingEvidence: { value: 'Früher GmbH' },
    }
    const detectedBuyer = {
      ...draft.buyer,
      name: { value: 'PDF GmbH', status: 'extracted' as const },
    }
    const onUpdate = vi.fn()
    render(
      <Editor
        initial={draft}
        onUpdate={onUpdate}
        detectedBuyer={detectedBuyer}
      />,
    )
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    await user.click(screen.getByRole('button', { name: 'Auswahl übernehmen' }))
    const next = onUpdate.mock.lastCall?.[0] as InvoiceDraft
    expect(next.buyer.name.competingEvidence?.value).toBe('PDF GmbH')
    expect(next.buyer.name.competingEvidenceHistory).toEqual([
      { value: 'Früher GmbH' },
    ])
  })

  it('retains the latest PDF detection even when an applied value matches older conflict evidence', async () => {
    const user = userEvent.setup()
    const draft = createInvoiceDraft()
    draft.buyer.name = {
      value: record.name,
      status: 'user-edited',
      competingEvidence: { value: record.name },
    }
    const detectedBuyer = {
      ...draft.buyer,
      name: { value: 'PDF GmbH', status: 'extracted' as const },
    }
    const onUpdate = vi.fn()
    render(
      <Editor
        initial={draft}
        onUpdate={onUpdate}
        detectedBuyer={detectedBuyer}
      />,
    )
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    await user.click(screen.getByRole('button', { name: 'Auswahl übernehmen' }))
    const next = onUpdate.mock.lastCall?.[0] as InvoiceDraft
    expect(next.buyer.name.competingEvidence).toEqual({ value: 'PDF GmbH' })
    expect(next.buyer.name.competingEvidenceHistory).toEqual([
      { value: record.name },
    ])
    expect(confirmDraftField(next.buyer.name).pdfEvidence).toEqual({
      value: 'PDF GmbH',
    })
  })

  it('blocks verification of the preserved VAT ID until explicitly reviewed', () => {
    const draft = createInvoiceDraft()
    draft.buyer.vatId = {
      value: 'DE123',
      status: 'user-edited',
      reviewRequired: true,
    }
    expect(() => verifyInvoiceDraft(draft)).toThrow(
      'Angaben müssen erneut geprüft werden.',
    )
    const confirmed = confirmDraftField(draft.buyer.vatId)
    expect(confirmed).not.toHaveProperty('reviewRequired')
    expect(confirmed.value).toBe('DE123')
  })

  it('retains the source of an earlier unresolved observation with the same text', async () => {
    const user = userEvent.setup()
    const draft = createInvoiceDraft()
    const earlier = {
      value: 'Andere GmbH',
      source: { page: 1, sourceText: 'Andere GmbH', sourceItemIds: ['a'] },
    }
    const latest = {
      value: 'Andere GmbH',
      source: { page: 2, sourceText: 'Andere GmbH', sourceItemIds: ['b'] },
    }
    draft.buyer.name = {
      value: 'Andere GmbH',
      status: 'user-edited',
      competingEvidence: earlier,
    }
    const onUpdate = vi.fn()
    render(
      <Editor
        initial={draft}
        onUpdate={onUpdate}
        detectedBuyer={{
          ...draft.buyer,
          name: { ...latest, status: 'extracted' },
        }}
      />,
    )
    await user.selectOptions(
      screen.getByLabelText('Gespeicherter Empfänger'),
      'one',
    )
    await user.click(screen.getByRole('button', { name: 'Auswahl übernehmen' }))
    const next = onUpdate.mock.lastCall?.[0] as InvoiceDraft
    expect(next.buyer.name.competingEvidence).toEqual(latest)
    expect(next.buyer.name.competingEvidenceHistory).toEqual([earlier])
  })
})
