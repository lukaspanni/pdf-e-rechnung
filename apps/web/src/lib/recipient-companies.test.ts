import { describe, expect, it } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import {
  compareRecipients,
  parseLegacyRecipients,
  sameRecipient,
  validRecipient,
} from './recipient-companies'
import type { Recipient, RecipientKey } from './recipient-companies'

const recipient: Recipient = {
  id: 'one',
  name: 'Fiktiv GmbH',
  street: 'Musterweg 1',
  postalCode: '12345',
  city: 'Musterstadt',
  countryCode: 'DE',
}
const buyer = () => {
  const value = createInvoiceDraft().buyer
  for (const key of [
    'name',
    'street',
    'postalCode',
    'city',
    'countryCode',
  ] as const)
    value[key] = { value: recipient[key], status: 'extracted' }
  return value
}

describe('recipient directory', () => {
  it('round trips normalized records and handles an empty directory', () => {
    expect(
      parseLegacyRecipients(
        JSON.stringify({
          version: 1,
          recipients: [
            { ...recipient, name: ' Fiktiv GmbH ', countryCode: 'de' },
          ],
        }),
      ),
    ).toEqual([recipient])
    expect(validRecipient({ ...recipient, city: ' ' })).toBe(false)
    expect(validRecipient({ ...recipient, countryCode: 'DEU' })).toBe(false)
    expect(validRecipient({ ...recipient, countryCode: '' })).toBe(true)
  })

  it('retains distinct padded legacy IDs without rewriting or merging them', () => {
    const entries = [
      { ...recipient, id: ' one ' },
      { ...recipient, id: 'one', name: 'Andere GmbH' },
    ]
    expect(
      parseLegacyRecipients(
        JSON.stringify({ version: 1, recipients: entries }),
      ),
    ).toEqual(entries)
    expect(
      parseLegacyRecipients(
        JSON.stringify({
          version: 1,
          recipients: [{ ...recipient, id: '  ' }],
        }),
      ),
    ).toBeNull()
  })

  it.each([
    '{',
    '{"version":2,"recipients":[]}',
    '{"version":1,"recipients":[{"name":"private"}]}',
    JSON.stringify({ version: 1, recipients: [recipient, recipient] }),
  ])('protects invalid stored bytes', (text) => {
    expect(parseLegacyRecipients(text)).toBeNull()
  })

  it('normalizes conservatively, compares branches separately and reports uncertainty', () => {
    const detected = buyer()
    detected.name = { value: '  FIKTIV   GmbH ', status: 'uncertain' }
    const branch = { ...recipient, id: 'two', street: 'Musterweg 2' }
    const result = compareRecipients(detected, [recipient, branch])
    expect(result).toHaveLength(2)
    expect(result[0]).toMatchObject({
      differing: [],
      missing: [],
      uncertain: true,
    })
    expect(result[1]?.differing).toEqual(['street'])
    expect(
      sameRecipient(recipient, { ...recipient, name: 'Fiktiv-GmbH' }),
    ).toBe(false)
    expect(
      sameRecipient(recipient, { ...recipient, name: 'Fiktív GmbH' }),
    ).toBe(false)
    expect(
      compareRecipients(
        { ...detected, name: { value: 'Other', status: 'extracted' } },
        [recipient],
      )[0]?.differing,
    ).toContain('name')
    expect(
      compareRecipients({ ...detected, name: { status: 'missing' } }, [
        recipient,
      ])[0]?.missing,
    ).toContain('name')
    expect(
      compareRecipients(
        {
          ...detected,
          name: { status: 'missing' },
          street: { status: 'missing' },
        },
        [recipient],
      )[0]?.missing,
    ).toEqual(['name', 'street'])
  })

  it.each([
    'street',
    'postalCode',
    'city',
    'countryCode',
  ] satisfies Array<RecipientKey>)(
    'reports differing and missing %s',
    (key) => {
      const detected = buyer()
      detected[key] = { value: 'different', status: 'extracted' }
      expect(compareRecipients(detected, [recipient])[0]?.differing).toContain(
        key,
      )
      detected[key] = { status: 'missing' }
      expect(compareRecipients(detected, [recipient])[0]?.missing).toContain(
        key,
      )
    },
  )

  it('finds an incomplete candidate by street and postal code despite a different name', () => {
    const detected = buyer()
    detected.name = { value: 'Andere GmbH', status: 'extracted' }
    detected.city = { status: 'missing' }
    expect(compareRecipients(detected, [recipient])[0]).toMatchObject({
      recipient,
      differing: ['name'],
      missing: ['city'],
    })
  })
})
