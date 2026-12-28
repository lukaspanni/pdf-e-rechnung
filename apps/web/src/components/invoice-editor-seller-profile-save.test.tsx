import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  confirmDraftField,
  createInvoiceDraft,
  editDraftField,
} from '@app/invoice-core'
import { InvoiceEditor } from './invoice-editor'
import type {
  SellerProfileSaveOutcome,
  SellerProfileSaveRequest,
} from './invoice-editor-parties'
import type { InvoiceDraft, SellerProfile } from '@app/invoice-core'

const identity = {
  name: 'Fiktiv GmbH',
  street: 'Musterweg 1',
  postalCode: '12345',
  city: 'Musterstadt',
  countryCode: 'DE',
}

const existingProfile = {
  name: 'Alte GmbH',
  street: 'Altweg 2',
  iban: 'DE89370400440532013000',
  bic: 'COBADEFFXXX',
} satisfies SellerProfile

function eligibleDraft(): InvoiceDraft {
  const draft = createInvoiceDraft()
  draft.seller.name = editDraftField(draft.seller.name, identity.name)
  draft.seller.street = confirmDraftField({
    value: identity.street,
    status: 'extracted',
    source: {
      page: 1,
      sourceText: identity.street,
      sourceItemIds: ['street'],
    },
  })
  draft.seller.postalCode = confirmDraftField({
    value: identity.postalCode,
    status: 'extracted',
    source: {
      page: 1,
      sourceText: identity.postalCode,
      sourceItemIds: ['postal-code'],
    },
  })
  draft.seller.city = editDraftField(draft.seller.city, identity.city)
  draft.seller.countryCode = confirmDraftField({
    value: identity.countryCode,
    status: 'extracted',
    source: {
      page: 1,
      sourceText: 'Deutschland',
      sourceItemIds: ['country'],
    },
  })
  return draft
}

function EditorHarness({
  initial,
  sellerProfile = {},
  onSaveSellerProfile,
}: {
  initial: InvoiceDraft
  sellerProfile?: SellerProfile
  onSaveSellerProfile?: (
    request: SellerProfileSaveRequest,
  ) => SellerProfileSaveOutcome
}) {
  const [draft, setDraft] = useState(initial)
  return (
    <InvoiceEditor
      draft={draft}
      onChange={setDraft}
      sellerProfile={sellerProfile}
      {...(onSaveSellerProfile ? { onSaveSellerProfile } : {})}
    />
  )
}

describe('invoice seller profile save action', () => {
  it('saves manually entered name with reviewed PDF-backed address without changing draft evidence', () => {
    const draft = eligibleDraft()
    const before = structuredClone(draft)
    const onSaveSellerProfile = vi.fn((): SellerProfileSaveOutcome => ({
      kind: 'saved',
    }))

    render(
      <EditorHarness
        initial={draft}
        onSaveSellerProfile={onSaveSellerProfile}
      />,
    )
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Als Standard-Rechnungssteller speichern',
      }),
    )

    expect(onSaveSellerProfile).toHaveBeenCalledWith({ kind: 'initial', draft })
    expect(
      screen.getByText(/lokal unverschlüsselt gespeichert/),
    ).toBeInTheDocument()
    expect(draft).toEqual(before)
    expect(draft.seller.street.source).toBeDefined()
    expect(draft.seller.name).not.toHaveProperty('source')
    expect(screen.getByRole('status')).toHaveTextContent(
      'Standard-Rechnungssteller gespeichert.',
    )
  })

  it('previews existing identity and requires an explicit merge or replace choice', () => {
    const draft = eligibleDraft()
    const onSaveSellerProfile = vi.fn((): SellerProfileSaveOutcome => ({
      kind: 'saved',
    }))
    render(
      <EditorHarness
        initial={draft}
        sellerProfile={existingProfile}
        onSaveSellerProfile={onSaveSellerProfile}
      />,
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Als Standard-Rechnungssteller speichern',
      }),
    )
    const preview = screen.getByRole('region', {
      name: 'Vorschau zum gespeicherten Rechnungsstellerprofil',
    })
    expect(preview).toHaveTextContent('Alte GmbH')
    expect(preview).toHaveTextContent(identity.name)
    expect(preview).toHaveTextContent(
      'Gespeicherte IBAN und BIC bleiben in beiden Fällen unverändert.',
    )
    expect(preview).not.toHaveTextContent(existingProfile.iban)
    expect(onSaveSellerProfile).not.toHaveBeenCalled()

    fireEvent.click(
      screen.getByRole('button', { name: 'Zusammenführen und speichern' }),
    )
    expect(onSaveSellerProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'confirm',
        draft,
        choice: 'merge',
        confirmation: expect.objectContaining({
          expectedProfile: existingProfile,
          candidate: identity,
          draftSnapshot: draft,
        }),
      }),
    )
  })

  it('passes the replacement choice only after the preview is shown', () => {
    const draft = eligibleDraft()
    const onSaveSellerProfile = vi.fn((): SellerProfileSaveOutcome => ({
      kind: 'saved',
    }))
    render(
      <EditorHarness
        initial={draft}
        sellerProfile={existingProfile}
        onSaveSellerProfile={onSaveSellerProfile}
      />,
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Als Standard-Rechnungssteller speichern',
      }),
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Verkäuferangaben ersetzen' }),
    )

    expect(onSaveSellerProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'confirm',
        draft,
        choice: 'replace',
        confirmation: expect.objectContaining({
          expectedProfile: existingProfile,
          candidate: identity,
          draftSnapshot: draft,
        }),
      }),
    )
  })

  it('refreshes a preview after seller fields change instead of applying the stale choice', () => {
    const onSaveSellerProfile = vi.fn((): SellerProfileSaveOutcome => ({
      kind: 'saved',
    }))
    const { container } = render(
      <EditorHarness
        initial={eligibleDraft()}
        sellerProfile={existingProfile}
        onSaveSellerProfile={onSaveSellerProfile}
      />,
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Als Standard-Rechnungssteller speichern',
      }),
    )
    fireEvent.change(container.querySelector('#invoice-seller-city')!, {
      target: { value: 'Neustadt' },
    })
    expect(screen.getByRole('status')).toHaveTextContent(
      'Angaben haben sich seit der Vorschau geändert.',
    )
    expect(onSaveSellerProfile).not.toHaveBeenCalled()

    fireEvent.click(
      screen.getByRole('button', { name: 'Vorschau aktualisieren' }),
    )
    const preview = screen.getByRole('region', {
      name: 'Vorschau zum gespeicherten Rechnungsstellerprofil',
    })
    expect(preview).toHaveTextContent('Neustadt')
    expect(onSaveSellerProfile).not.toHaveBeenCalled()

    fireEvent.click(
      screen.getByRole('button', { name: 'Zusammenführen und speichern' }),
    )
    expect(onSaveSellerProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'confirm',
        choice: 'merge',
        confirmation: expect.objectContaining({
          expectedProfile: existingProfile,
          candidate: { ...identity, city: 'Neustadt' },
          draftSnapshot: expect.objectContaining({
            seller: expect.objectContaining({
              city: expect.objectContaining({
                value: 'Neustadt',
                status: 'user-edited',
              }),
            }),
          }),
        }),
      }),
    )
  })

  it('uses a fresh profile preview when the route reports a changed profile', () => {
    const draft = eligibleDraft()
    let calls = 0
    const updatedProfile = {
      ...existingProfile,
      name: 'Neue gespeicherte GmbH',
    }
    const onSaveSellerProfile = vi.fn((): SellerProfileSaveOutcome => {
      calls += 1
      return calls === 1
        ? {
            kind: 'confirmation-required',
            candidate: identity,
            existingProfile,
          }
        : calls === 2
          ? {
              kind: 'confirmation-required',
              candidate: identity,
              existingProfile: updatedProfile,
            }
          : { kind: 'saved' }
    })
    render(
      <EditorHarness
        initial={draft}
        onSaveSellerProfile={onSaveSellerProfile}
      />,
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Als Standard-Rechnungssteller speichern',
      }),
    )
    expect(
      screen.getByRole('region', {
        name: 'Vorschau zum gespeicherten Rechnungsstellerprofil',
      }),
    ).toHaveTextContent('Alte GmbH')
    expect(onSaveSellerProfile).toHaveBeenCalledWith({
      kind: 'initial',
      draft,
    })

    fireEvent.click(
      screen.getByRole('button', { name: 'Zusammenführen und speichern' }),
    )
    expect(onSaveSellerProfile).toHaveBeenCalledTimes(2)
    expect(
      screen.getByRole('region', {
        name: 'Vorschau zum gespeicherten Rechnungsstellerprofil',
      }),
    ).toHaveTextContent('Neue gespeicherte GmbH')
    expect(
      screen.queryByText('Standard-Rechnungssteller gespeichert.'),
    ).not.toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: 'Zusammenführen und speichern' }),
    )
    expect(onSaveSellerProfile).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: 'confirm',
        draft,
        choice: 'merge',
        confirmation: expect.objectContaining({
          expectedProfile: updatedProfile,
          candidate: identity,
          draftSnapshot: draft,
        }),
      }),
    )
  })

  it('does not show the save action until the default country is reviewed', () => {
    const draft = eligibleDraft()
    draft.seller.countryCode = {
      value: 'DE',
      origin: 'settings-default',
      status: 'profile-suggested',
    }
    const onSaveSellerProfile = vi.fn((): SellerProfileSaveOutcome => ({
      kind: 'saved',
    }))
    const { container } = render(
      <EditorHarness
        initial={draft}
        onSaveSellerProfile={onSaveSellerProfile}
      />,
    )

    expect(
      screen.queryByRole('button', {
        name: 'Als Standard-Rechnungssteller speichern',
      }),
    ).not.toBeInTheDocument()
    fireEvent.click(
      container.querySelector('#invoice-seller-countryCode-confirm')!,
    )
    expect(
      screen.getByRole('button', {
        name: 'Als Standard-Rechnungssteller speichern',
      }),
    ).toBeInTheDocument()
  })

  it('shows persistence failure without claiming the profile was saved', () => {
    const onSaveSellerProfile = vi.fn((): SellerProfileSaveOutcome => ({
      kind: 'error',
      message: 'Einstellungen konnten nicht gespeichert werden.',
    }))
    render(
      <EditorHarness
        initial={eligibleDraft()}
        onSaveSellerProfile={onSaveSellerProfile}
      />,
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Als Standard-Rechnungssteller speichern',
      }),
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Einstellungen konnten nicht gespeichert werden.',
    )
    expect(
      screen.queryByText('Standard-Rechnungssteller gespeichert.'),
    ).not.toBeInTheDocument()
  })
})
