import type { DraftParty } from '@app/invoice-core'

export const recipientStorageKey = 'pdf-e-rechnung.recipient-companies.v1'
export const recipientKeys = [
  'name',
  'street',
  'postalCode',
  'city',
  'countryCode',
] as const
export type RecipientKey = (typeof recipientKeys)[number]
export type RecipientValues = Record<RecipientKey, string>
/** revision is an in-memory snapshot token, never part of a recipient record. */
export type Recipient = RecipientValues & { id: string; revision?: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function normalizeRecipient(values: RecipientValues): RecipientValues {
  return {
    name: values.name.trim(),
    street: values.street.trim(),
    postalCode: values.postalCode.trim(),
    city: values.city.trim(),
    countryCode: values.countryCode.trim().toUpperCase(),
  }
}

export function validRecipient(values: RecipientValues): boolean {
  const v = normalizeRecipient(values)
  return Boolean(
    v.name &&
    v.street &&
    v.postalCode &&
    v.city &&
    (!v.countryCode || /^[A-Z]{2}$/.test(v.countryCode)),
  )
}

const comparable = (value: string) =>
  value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()

export function sameRecipient(a: RecipientValues, b: RecipientValues): boolean {
  return recipientKeys.every((key) => comparable(a[key]) === comparable(b[key]))
}

export function valuesFromBuyer(buyer: DraftParty): RecipientValues {
  return {
    name: buyer.name.value ?? '',
    street: buyer.street.value ?? '',
    postalCode: buyer.postalCode.value ?? '',
    city: buyer.city.value ?? '',
    countryCode: buyer.countryCode.value ?? '',
  }
}

export type RecipientComparison = {
  recipient: Recipient
  differing: Array<RecipientKey>
  missing: Array<RecipientKey>
  uncertain: boolean
}

export function compareRecipients(
  buyer: DraftParty,
  recipients: Array<Recipient>,
): Array<RecipientComparison> {
  const detected = valuesFromBuyer(buyer)
  return recipients
    .filter(
      (item) =>
        (Boolean(detected.name.trim()) &&
          comparable(item.name) === comparable(detected.name)) ||
        (['street', 'postalCode', 'city'] as const).filter(
          (key) =>
            detected[key].trim() &&
            comparable(item[key]) === comparable(detected[key]),
        ).length >= 2,
    )
    .map((recipient) => {
      const differing: Array<RecipientKey> = []
      const missing: Array<RecipientKey> = []
      for (const key of recipientKeys) {
        if (!detected[key].trim() || !recipient[key].trim()) missing.push(key)
        else if (comparable(detected[key]) !== comparable(recipient[key]))
          differing.push(key)
      }
      return {
        recipient,
        differing,
        missing,
        uncertain: recipientKeys.some(
          (key) =>
            buyer[key].status === 'uncertain' ||
            buyer[key].confidence === 'low' ||
            Boolean(buyer[key].alternatives?.length),
        ),
      }
    })
}

export function parseLegacyRecipients(text: string): Array<Recipient> | null {
  try {
    const parsed: unknown = JSON.parse(text)
    if (
      !isRecord(parsed) ||
      parsed['version'] !== 1 ||
      Object.keys(parsed).some(
        (key) => !['version', 'recipients'].includes(key),
      ) ||
      !Array.isArray(parsed['recipients'])
    )
      return null
    return parseRecipientRecords(parsed['recipients'])
  } catch {
    return null
  }
}

export function parseRecipientRecords(
  values: Array<unknown>,
): Array<Recipient> | null {
  const recipients: Array<Recipient> = []
  for (const value of values) {
    if (
      !isRecord(value) ||
      Object.keys(value).some(
        (key) => !['id', ...recipientKeys].includes(key),
      ) ||
      typeof value['id'] !== 'string' ||
      !value['id'].trim() ||
      recipientKeys.some((key) => typeof value[key] !== 'string')
    )
      return null
    const { id, name, street, postalCode, city, countryCode } = value
    if (
      typeof name !== 'string' ||
      typeof street !== 'string' ||
      typeof postalCode !== 'string' ||
      typeof city !== 'string' ||
      typeof countryCode !== 'string'
    )
      return null
    const recipient = {
      id: id.trim(),
      ...normalizeRecipient({ name, street, postalCode, city, countryCode }),
    }
    if (
      !validRecipient(recipient) ||
      recipients.some(
        (item) => item.id === recipient.id || sameRecipient(item, recipient),
      )
    )
      return null
    recipients.push(recipient)
  }
  return recipients
}
