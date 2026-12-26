import { describe, expect, it, vi } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import {
  compareRecipients,
  loadRecipients,
  recipientStorageKey,
  sameRecipient,
  saveRecipients,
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
const storage = () => {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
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
    const target = storage()
    expect(loadRecipients(target)).toEqual({ recipients: [], problem: null })
    expect(
      saveRecipients(
        [{ ...recipient, name: ' Fiktiv GmbH ', countryCode: 'de' }],
        target,
      ),
    ).toBeNull()
    expect(loadRecipients(target)).toEqual({
      recipients: [recipient],
      problem: null,
    })
    expect(validRecipient({ ...recipient, city: ' ' })).toBe(false)
    expect(validRecipient({ ...recipient, countryCode: 'DEU' })).toBe(false)
    expect(validRecipient({ ...recipient, countryCode: '' })).toBe(true)
  })

  it.each([
    '{',
    '{"version":2,"recipients":[]}',
    '{"version":1,"recipients":[{"name":"private"}]}',
    JSON.stringify({ version: 1, recipients: [recipient, recipient] }),
  ])('protects invalid stored bytes', (text) => {
    const target = storage()
    target.setItem(recipientStorageKey, text)
    expect(loadRecipients(target).problem).not.toContain('private')
    expect(saveRecipients([], target)).not.toBeNull()
    expect(target.getItem(recipientStorageKey)).toBe(text)
  })

  it('reports inaccessible storage and full quota without leaking errors', () => {
    const broken = {
      getItem: () => {
        throw new Error('private value')
      },
      setItem: vi.fn(),
    }
    expect(loadRecipients(broken).problem).not.toContain('private')
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error('private value')
      },
    }
    expect(saveRecipients([recipient], full)).not.toContain('private')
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
      ),
    ).toEqual([])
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
})
