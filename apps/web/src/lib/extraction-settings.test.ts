import { describe, expect, it } from 'vitest'
import {
  loadExtractionSettings,
  loadExtractionSettingsState,
  normalizeSellerProfile,
  saveExtractionSettings,
  validateInvoiceNumberPatterns,
  validateSellerProfile,
} from './extraction-settings'

function storageStub(initial?: string) {
  const values = new Map<string, string>()
  if (initial !== undefined) values.set('pdf-e-rechnung.settings.v1', initial)
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, next: string) => {
      values.set(key, next)
    },
  }
}

function clearStoredSettings() {
  try {
    localStorage.removeItem('pdf-e-rechnung.settings.v1')
  } catch {
    // Some test runtimes do not expose browser storage.
  }
}

describe('extraction settings', () => {
  it('clears persisted patterns after the test', () => {
    clearStoredSettings()
  })

  it('loads and saves invoice number patterns', () => {
    const storage = storageStub()
    const settings = { invoiceNumberPatterns: ['\\bEW-\\d+\\b'] }

    saveExtractionSettings(settings, storage)

    expect(loadExtractionSettings(storage)).toEqual({
      ...settings,
      sellerProfile: {},
    })
  })

  it('falls back to defaults for malformed saved data', () => {
    expect(loadExtractionSettings(storageStub('{'))).toEqual({
      invoiceNumberPatterns: [],
    })
    expect(
      loadExtractionSettings(storageStub('{"invoiceNumberPatterns":4}')),
    ).toEqual({
      invoiceNumberPatterns: [],
    })
  })

  it('identifies invalid regex strings and accepts empty rows', () => {
    expect(validateInvoiceNumberPatterns(['\\bEW-\\d+\\b', '[', ''])).toEqual([
      null,
      'Ungültiger regulärer Ausdruck.',
      null,
    ])
  })

  it('migrates v1 patterns without deleting v1 and round trips a normalized profile', () => {
    const storage = storageStub('{"invoiceNumberPatterns":["INV-\\\\d+"]}')
    const migrated = loadExtractionSettings(storage)
    expect(migrated.invoiceNumberPatterns).toEqual(['INV-\\d+'])
    expect(migrated.sellerProfile).toBeUndefined()
    expect(
      saveExtractionSettings(
        {
          ...migrated,
          sellerProfile: {
            name: ' Synthetic ',
            countryCode: 'de',
            iban: 'de89 3704 0044 0532 0130 00',
            bic: 'cobadeffxxx',
          },
        },
        storage,
      ),
    ).toBeNull()
    expect(storage.getItem('pdf-e-rechnung.settings.v1')).not.toBeNull()
    expect(loadExtractionSettings(storage).sellerProfile).toEqual({
      name: 'Synthetic',
      countryCode: 'DE',
      iban: 'DE89370400440532013000',
      bic: 'COBADEFFXXX',
    })
    expect(
      saveExtractionSettings({ ...migrated, sellerProfile: {} }, storage),
    ).toBeNull()
    expect(loadExtractionSettings(storage)).toEqual({
      ...migrated,
      sellerProfile: {},
    })
  })

  it('round trips optional line defaults and reads legacy v2 without them', () => {
    const storage = storageStub('{"invoiceNumberPatterns":["legacy"]}')
    expect(loadExtractionSettings(storage).lineDefaults).toBeUndefined()
    storage.setItem(
      'pdf-e-rechnung.settings.v2',
      JSON.stringify({
        version: 2,
        invoiceNumberPatterns: ['v2'],
        sellerProfile: {},
      }),
    )
    expect(loadExtractionSettings(storage).lineDefaults).toBeUndefined()
    const settings = {
      invoiceNumberPatterns: ['v2'],
      lineDefaults: { unitCode: null, vatRateBasisPoints: 700 },
    }
    expect(saveExtractionSettings(settings, storage)).toBeNull()
    expect(loadExtractionSettings(storage)).toEqual({
      ...settings,
      sellerProfile: {},
    })
  })

  it.each([
    { unitCode: 'toolong', vatRateBasisPoints: 1900 },
    { unitCode: 'C62', vatRateBasisPoints: -1 },
    { unitCode: 'C62', vatRateBasisPoints: 10100 },
    { unitCode: 'C62', vatRateBasisPoints: 19.5 },
    { unitCode: null },
    { unitCode: null, vatRateBasisPoints: null, future: true },
  ])(
    'does not overwrite invalid or unknown line default storage',
    (lineDefaults) => {
      const storage = storageStub()
      const saved = JSON.stringify({
        version: 2,
        invoiceNumberPatterns: [],
        lineDefaults,
      })
      storage.setItem('pdf-e-rechnung.settings.v2', saved)
      expect(loadExtractionSettingsState(storage).problem).toMatch(
        /nicht überschrieben/,
      )
      expect(
        saveExtractionSettings({ invoiceNumberPatterns: [] }, storage),
      ).toMatch(/nicht überschrieben/)
      expect(storage.getItem('pdf-e-rechnung.settings.v2')).toBe(saved)
    },
  )

  it.each([
    '{',
    '{"version":3,"invoiceNumberPatterns":[]}',
    '{"version":2,"invoiceNumberPatterns":[],"sellerProfile":{"iban":42}}',
  ])('never overwrites corrupt or unknown v2', (v2) => {
    const values = new Map([
      ['pdf-e-rechnung.settings.v1', '{"invoiceNumberPatterns":["legacy"]}'],
      ['pdf-e-rechnung.settings.v2', v2],
    ])
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    }
    const loaded = loadExtractionSettingsState(storage)
    expect(loaded.settings.invoiceNumberPatterns).toEqual(['legacy'])
    expect(loaded.problem).toMatch(/nicht überschrieben/)
    expect(
      saveExtractionSettings(
        {
          invoiceNumberPatterns: [],
          sellerProfile: { name: 'Synthetic secret' },
        },
        storage,
      ),
    ).toMatch(/nicht überschrieben/)
    expect(values.get('pdf-e-rechnung.settings.v2')).toBe(v2)
  })

  it('reports inaccessible and quota-failed storage without leaking profile values', () => {
    const secret = 'Synthetic secret'
    const unavailable = {
      getItem: () => {
        throw new Error(secret)
      },
    }
    expect(loadExtractionSettingsState(unavailable).problem).not.toContain(
      secret,
    )
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error(secret)
      },
    }
    expect(
      saveExtractionSettings(
        { invoiceNumberPatterns: [], sellerProfile: { name: secret } },
        full,
      ),
    ).not.toContain(secret)
  })

  it('normalizes safe syntax and validates optional country, IBAN and BIC', () => {
    expect(
      normalizeSellerProfile({
        countryCode: ' de ',
        iban: 'de89 3704 0044 0532 0130 00',
        bic: 'cobadeff',
        name: '  X  ',
      }),
    ).toEqual({
      countryCode: 'DE',
      iban: 'DE89370400440532013000',
      bic: 'COBADEFF',
      name: 'X',
    })
    expect(
      Object.keys(
        validateSellerProfile({ countryCode: 'D', iban: 'no', bic: 'bad' }),
      ).sort(),
    ).toEqual(['bic', 'countryCode', 'iban'])
    expect(validateSellerProfile({})).toEqual({})
  })
})
