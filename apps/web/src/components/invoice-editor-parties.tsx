import {
  affirmSellerProfile,
  canAffirmSellerProfile,
  profileAssociationIsCurrent,
  profileSellerReleaseIsCurrent,
  releaseProfileSeller,
} from '@app/invoice-core'
import { Field, Section } from './invoice-editor-field'
import type { InvoiceDraft, SellerProfile } from '@app/invoice-core'
import type {
  ApplyInvoiceUpdate,
  BindInvoiceField,
  UpdateInvoiceField,
} from './invoice-editor-types'
import { Button } from '@/components/ui/button'

export function InvoiceParties({
  draft,
  sellerProfile,
  bind,
  update,
  applyUpdate,
}: {
  draft: InvoiceDraft
  sellerProfile: SellerProfile
  bind: BindInvoiceField
  update: UpdateInvoiceField
  applyUpdate: ApplyInvoiceUpdate
}) {
  return (
    <>
      <Section title="Rechnungssteller" columns={1}>
        {(Object.values(sellerProfile).some(Boolean) ||
          Object.values(draft.seller).some(
            (field) =>
              field.origin === 'settings-profile' &&
              (!field.profileSellerReleased ||
                !profileSellerReleaseIsCurrent(draft)),
          )) && (
          <div className="text-xs font-normal text-stone-700">
            {profileAssociationIsCurrent(draft)
              ? 'Einstellungsprofil für diese Rechnung zugeordnet. Vorgeschlagene Werte einzeln prüfen.'
              : 'Profil nicht zugeordnet: Angaben prüfen; bei Abweichungen manuell eingeben.'}
            {!profileAssociationIsCurrent(draft) &&
              Object.values(sellerProfile).some(Boolean) && (
                <Button
                  id="invoice-profile-associate"
                  name="invoice-profile-associate"
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  disabled={!canAffirmSellerProfile(draft, sellerProfile)}
                  onClick={() =>
                    applyUpdate((current) =>
                      affirmSellerProfile(current, sellerProfile),
                    )
                  }
                >
                  Diesen Rechnungssteller dem Profil zuordnen
                </Button>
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
          onChange={(v) => update('seller.name', v)}
          inline
        />
        <Field
          label="Straße"
          {...bind('seller.street', draft.seller.street)}
          onChange={(v) => update('seller.street', v)}
          inline
        />
        <Field
          label="PLZ"
          {...bind('seller.postalCode', draft.seller.postalCode)}
          onChange={(v) => update('seller.postalCode', v)}
          inline
        />
        <Field
          label="Ort"
          {...bind('seller.city', draft.seller.city)}
          onChange={(v) => update('seller.city', v)}
          inline
        />
        <Field
          label="Land"
          {...bind('seller.countryCode', draft.seller.countryCode)}
          onChange={(v) => update('seller.countryCode', v)}
          inline
        />
        <Field
          label="USt-IdNr."
          {...bind('seller.vatId', draft.seller.vatId ?? { status: 'missing' })}
          onChange={(v) => update('seller.vatId', v)}
          inline
        />
      </Section>
      <Section title="Rechnungsempfänger" columns={1}>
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
          inline
        />
      </Section>
    </>
  )
}
