import {
  profileAssociationIsCurrent,
  profileSellerReleaseIsCurrent,
  releaseProfileSeller,
} from '@app/invoice-core'
import { Field, Section } from './invoice-editor-field'
import { useSellerProfileSaveAction } from './invoice-editor-seller-profile-save'
import { RecipientDirectory } from './recipient-directory'
import type { RecipientDirectoryProps } from './recipient-directory'
import type { InvoiceDraft, SellerProfile } from '@app/invoice-core'
import type {
  ApplyInvoiceUpdate,
  BindInvoiceField,
  GetBulkConfirmationControl,
  UpdateInvoiceField,
} from './invoice-editor-types'
import { Button } from '@/components/ui/button'

export type {
  SellerProfileSaveChoice,
  SellerProfileSaveConfirmation,
  SellerProfileSaveOutcome,
  SellerProfileSaveRequest,
} from './invoice-editor-seller-profile-save'

type SaveSellerProfile = NonNullable<
  Parameters<typeof useSellerProfileSaveAction>[0]['onSaveSellerProfile']
>

export function InvoiceParties({
  draft,
  sellerProfile,
  bind,
  update,
  applyUpdate,
  chooseAlternative,
  getBulkConfirmationControl,
  onSaveSellerProfile,
  recipientDirectory,
}: {
  draft: InvoiceDraft
  sellerProfile: SellerProfile
  bind: BindInvoiceField
  update: UpdateInvoiceField
  applyUpdate: ApplyInvoiceUpdate
  chooseAlternative: (path: string, index: number) => void
  getBulkConfirmationControl: GetBulkConfirmationControl
  onSaveSellerProfile?: SaveSellerProfile
  recipientDirectory?: RecipientDirectoryProps | undefined
}) {
  const { updateSeller, action: sellerProfileSaveAction } =
    useSellerProfileSaveAction({
      draft,
      sellerProfile,
      update,
      ...(onSaveSellerProfile ? { onSaveSellerProfile } : {}),
    })
  const profileFields = [
    ['Name', draft.seller.name, sellerProfile.name],
    ['Straße', draft.seller.street, sellerProfile.street],
    ['PLZ', draft.seller.postalCode, sellerProfile.postalCode],
    ['Ort', draft.seller.city, sellerProfile.city],
    ['Land', draft.seller.countryCode, sellerProfile.countryCode],
    ['USt-IdNr.', draft.seller.vatId, sellerProfile.vatId],
    ['IBAN', draft.payment.iban, sellerProfile.iban],
    ['BIC', draft.payment.bic, sellerProfile.bic],
  ] as const
  const conflicts = profileFields.filter(([label, field, expected]) => {
    const value = field?.value?.trim()
    if (!value || !expected?.trim()) return false
    const normalize = (text: string) =>
      label === 'IBAN' || label === 'BIC'
        ? text.replace(/\s/g, '').toUpperCase()
        : text.trim()
    return normalize(value) !== normalize(expected)
  })
  const bic = draft.payment.bic
  const normalizedIban = draft.payment.iban.value
    ?.replace(/\s/g, '')
    .toUpperCase()
  const unpairedProfileBic = Boolean(
    bic?.origin === 'settings-profile' &&
    bic.value &&
    (bic.profileValue === undefined ||
      bic.value.replace(/\s/g, '').toUpperCase() ===
        bic.profileValue.replace(/\s/g, '').toUpperCase()) &&
    bic.profileAccountIban &&
    normalizedIban !== bic.profileAccountIban.replace(/\s/g, '').toUpperCase(),
  )

  return (
    <>
      <Section
        title="Rechnungssteller"
        columns={1}
        bulkConfirm={getBulkConfirmationControl('seller')}
      >
        {(Object.values(sellerProfile).some(Boolean) ||
          unpairedProfileBic ||
          Object.values(draft.seller).some(
            (field) =>
              field.origin === 'settings-profile' &&
              (!field.profileSellerReleased ||
                !profileSellerReleaseIsCurrent(draft)),
          )) && (
          <div className="text-xs font-normal text-stone-700">
            Vorgeschlagene Werte aus den Einstellungen einzeln prüfen.
            {conflicts.length > 0 && (
              <div className="mt-2 text-amber-800">
                Abweichungen von den Einstellungen:
                <ul>
                  {conflicts.map(([label, field, expected]) => (
                    <li key={label}>
                      {label}: {field?.value} (Einstellungen: {expected})
                    </li>
                  ))}
                </ul>
                Angaben prüfen und bei Bedarf ändern oder manuell übernehmen.
              </div>
            )}
            {unpairedProfileBic && (
              <div className="mt-2 text-amber-800">
                Die BIC aus den Einstellungen gehört zu einer anderen IBAN. BIC
                ändern oder entfernen, bevor die Kontodaten übernommen werden.
              </div>
            )}
            {!profileAssociationIsCurrent(draft) &&
              Object.values(draft.seller).some(
                (field) =>
                  field.origin === 'settings-profile' &&
                  (!field.profileSellerReleased ||
                    !profileSellerReleaseIsCurrent(draft)) &&
                  field.status !== 'profile-suggested' &&
                  field.value,
              ) && (
                <Button
                  id="invoice-seller-manual"
                  name="invoice-seller-manual"
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  onClick={() =>
                    applyUpdate((current) =>
                      releaseProfileSeller(current, sellerProfile),
                    )
                  }
                >
                  Rechnungssteller manuell übernehmen
                </Button>
              )}
          </div>
        )}
        <Field
          label="Name"
          {...bind('seller.name', draft.seller.name)}
          onChange={(v) => updateSeller('seller.name', v)}
          inline
        />
        <Field
          label="Straße"
          {...bind('seller.street', draft.seller.street)}
          onChange={(v) => updateSeller('seller.street', v)}
          inline
        />
        <Field
          label="PLZ"
          {...bind('seller.postalCode', draft.seller.postalCode)}
          onChange={(v) => updateSeller('seller.postalCode', v)}
          inline
        />
        <Field
          label="Ort"
          {...bind('seller.city', draft.seller.city)}
          onChange={(v) => updateSeller('seller.city', v)}
          inline
        />
        <Field
          label="Land"
          {...bind('seller.countryCode', draft.seller.countryCode)}
          onChange={(v) => updateSeller('seller.countryCode', v)}
          onChooseAlternative={(index) =>
            chooseAlternative('seller.countryCode', index)
          }
          inline
        />
        <p className="text-xs font-normal text-stone-600">
          Land bitte mit dem Beleg abgleichen.
        </p>
        <Field
          label="USt-IdNr."
          {...bind('seller.vatId', draft.seller.vatId ?? { status: 'missing' })}
          onChange={(v) => updateSeller('seller.vatId', v)}
          inline
        />
        {sellerProfileSaveAction}
      </Section>
      <Section
        title="Rechnungsempfänger"
        columns={1}
        bulkConfirm={getBulkConfirmationControl('buyer')}
      >
        {recipientDirectory && (
          <RecipientDirectory
            draft={draft}
            applyUpdate={applyUpdate}
            directory={recipientDirectory}
          />
        )}
        <Field
          label="Name"
          {...bind('buyer.name', draft.buyer.name)}
          onChange={(v) => update('buyer.name', v)}
          inline
        />
        <Field
          label="Straße"
          {...bind('buyer.street', draft.buyer.street)}
          onChange={(v) => update('buyer.street', v)}
          inline
        />
        <Field
          label="PLZ"
          {...bind('buyer.postalCode', draft.buyer.postalCode)}
          onChange={(v) => update('buyer.postalCode', v)}
          inline
        />
        <Field
          label="Ort"
          {...bind('buyer.city', draft.buyer.city)}
          onChange={(v) => update('buyer.city', v)}
          inline
        />
        <Field
          label="Land"
          {...bind('buyer.countryCode', draft.buyer.countryCode)}
          onChange={(v) => update('buyer.countryCode', v)}
          onChooseAlternative={(index) =>
            chooseAlternative('buyer.countryCode', index)
          }
          inline
        />
        <p className="text-xs font-normal text-stone-600">
          Land bitte mit dem Beleg abgleichen.
        </p>
        <Field
          label="Umsatzsteuer-ID des Empfängers"
          {...bind('buyer.vatId', draft.buyer.vatId ?? { status: 'missing' })}
          onChange={(v) => update('buyer.vatId', v)}
          inline
        />
        <p className="text-xs font-normal text-stone-700">
          Die Umsatzsteuer-ID des Empfängers wird nur bei Reverse Charge
          exportiert.
        </p>
      </Section>
    </>
  )
}
