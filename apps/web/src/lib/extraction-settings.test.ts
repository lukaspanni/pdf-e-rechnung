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
    localStorage.removeItem('pdf-e-rechnung.settings.v2')
    localStorage.removeItem('pdf-e-rechnung.settings.v3')
  } catch {
    // Some test runtimes do not expose browser storage.
  }
}

describe('extraction settings', () => {
  it('requires an explicit, persisted opt-in and preserves it when other settings change', () => {
    const storage = storageStub()
    expect(loadExtractionSettings(storage).localDraftEnabled).not.toBe(true)
    expect(
      saveExtractionSettings(
        { invoiceNumberPatterns: [], localDraftEnabled: true },
        storage,
      ),
    ).toBeNull()
    const enabled = loadExtractionSettings(storage)
    expect(enabled.localDraftEnabled).toBe(true)
    expect(
      saveExtractionSettings(
        { ...enabled, invoiceNumberPatterns: ['test'] },
        storage,
      ),
    ).toBeNull()
    expect(loadExtractionSettings(storage).localDraftEnabled).toBe(true)
    expect(
      saveExtractionSettings({ ...enabled, localDraftEnabled: false }, storage),
    ).toBeNull()
    expect(loadExtractionSettings(storage).localDraftEnabled).toBe(false)
  })

  it('fails closed and preserves malformed consent settings', () => {
    const storage = storageStub()
    const raw = JSON.stringify({
      version: 3,
      invoiceNumberPatterns: [],
      skipPdfaValidation: true,
      localDraftEnabled: 'true',
    })
    storage.setItem('pdf-e-rechnung.settings.v3', raw)
    expect(
      loadExtractionSettingsState(storage).settings.localDraftEnabled,
    ).not.toBe(true)
    expect(
      saveExtractionSettings(
        { invoiceNumberPatterns: [], localDraftEnabled: true },
        storage,
      ),
    ).toMatch(/nicht überschrieben/)
    expect(storage.getItem('pdf-e-rechnung.settings.v3')).toBe(raw)
  })

  it('falls back to disabling consent in the previous settings if the new settings are invalid', () => {
    const storage = storageStub()
    saveExtractionSettings(
      { invoiceNumberPatterns: ['previous'], localDraftEnabled: true },
      storage,
    )
    const problem = saveExtractionSettings(
      {
        invoiceNumberPatterns: ['new'],
        localDraftEnabled: false,
        lineDefaults: { unitCode: 'too long', vatRateBasisPoints: 1900 },
      },
      storage,
    )
    expect(problem).toMatch(/Widerruf wurde gespeichert/)
    expect(loadExtractionSettings(storage)).toMatchObject({
      invoiceNumberPatterns: ['previous'],
      localDraftEnabled: false,
    })
  })

  it('retries revocation with existing settings after a failed write', () => {
    const storage = storageStub()
    const previous = {
      version: 3,
      invoiceNumberPatterns: ['previous'],
      skipPdfaValidation: true,
      localDraftEnabled: true,
      sellerProfile: { name: ' Original ' },
    }
    storage.setItem('pdf-e-rechnung.settings.v3', JSON.stringify(previous))
    let firstWrite = true
    const flaky = {
      ...storage,
      setItem: (key: string, value: string) => {
        if (firstWrite) {
          firstWrite = false
          throw new Error('quota')
        }
        storage.setItem(key, value)
      },
    }
    expect(
      saveExtractionSettings(
        { invoiceNumberPatterns: ['new'], localDraftEnabled: false },
        flaky,
      ),
    ).toMatch(/Widerruf wurde gespeichert/)
    expect(loadExtractionSettings(storage)).toMatchObject({
      invoiceNumberPatterns: ['previous'],
      localDraftEnabled: false,
    })
    expect(
      JSON.parse(storage.getItem('pdf-e-rechnung.settings.v3') ?? '{}'),
    ).toEqual({ ...previous, localDraftEnabled: false })
  })

  it('never deletes existing settings when revocation writes fail', () => {
    const storage = storageStub()
    saveExtractionSettings(
      {
        invoiceNumberPatterns: ['saved'],
        sellerProfile: { name: 'Profile' },
        localDraftEnabled: true,
      },
      storage,
    )
    const original = storage.getItem('pdf-e-rechnung.settings.v3')
    let deletionAttempted = false
    const blockedWrites = {
      getItem: storage.getItem,
      setItem: () => {
        throw new Error('quota')
      },
      removeItem: () => {
        deletionAttempted = true
      },
    }
    const warning = saveExtractionSettings(
      { invoiceNumberPatterns: [], localDraftEnabled: false },
      blockedWrites,
    )
    expect(warning).toMatch(/kann nach dem Neuladen wieder aktiviert sein/)
    expect(warning).toMatch(/Browser-Einstellungen.*Website-Daten/)
    expect(deletionAttempted).toBe(false)
    expect(storage.getItem('pdf-e-rechnung.settings.v3')).toBe(original)
    expect(loadExtractionSettings(storage).localDraftEnabled).toBe(true)
  })

  it('warns explicitly when revocation cannot be persisted and old opt-in remains', () => {
    const storage = storageStub()
    saveExtractionSettings(
      { invoiceNumberPatterns: [], localDraftEnabled: true },
      storage,
    )
    const blocked = {
      getItem: storage.getItem,
      setItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {
        throw new Error('blocked')
      },
    }
    expect(
      saveExtractionSettings(
        { invoiceNumberPatterns: [], localDraftEnabled: false },
        blocked,
      ),
    ).toMatch(
      /Widerruf konnte nicht dauerhaft gespeichert.*nach dem Neuladen wieder aktiviert/,
    )
    expect(loadExtractionSettings(storage).localDraftEnabled).toBe(true)
  })

  it('warns explicitly when storage cannot be read', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {},
    }
    expect(
      saveExtractionSettings(
        { invoiceNumberPatterns: [], localDraftEnabled: false },
        blocked,
      ),
    ).toMatch(/Widerruf konnte nicht dauerhaft gespeichert/)
  })

  it('does not destroy unknown settings when a withdrawal cannot be verified', () => {
    const storage = storageStub()
    const raw = '{"version":4,"localDraftEnabled":true}'
    storage.setItem('pdf-e-rechnung.settings.v3', raw)
    expect(
      saveExtractionSettings(
        { invoiceNumberPatterns: [], localDraftEnabled: false },
        storage,
      ),
    ).toMatch(/Widerruf konnte nicht dauerhaft gespeichert/)
    expect(storage.getItem('pdf-e-rechnung.settings.v3')).toBe(raw)
  })
  it('clears persisted patterns after the test', () => {
    clearStoredSettings()
  })

  it('loads and saves invoice number patterns', () => {
    const storage = storageStub()
    const settings = { invoiceNumberPatterns: ['\\bEW-\\d+\\b'] }

    saveExtractionSettings(settings, storage)

    expect(loadExtractionSettings(storage)).toEqual({
      ...settings,
      localDraftEnabled: false,
      skipPdfaValidation: true,
      sellerProfile: {},
    })
  })

  it('falls back to defaults for malformed saved data', () => {
    expect(loadExtractionSettings(storageStub('{'))).toEqual({
      invoiceNumberPatterns: [],
      localDraftEnabled: false,
      skipPdfaValidation: true,
    })
    expect(
      loadExtractionSettings(storageStub('{"invoiceNumberPatterns":4}')),
    ).toEqual({
      invoiceNumberPatterns: [],
      localDraftEnabled: false,
      skipPdfaValidation: true,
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
    expect(migrated.skipPdfaValidation).toBe(true)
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

  it('migrates legacy v2 settings with skip enabled and round trips v3 fields', () => {
    const storage = storageStub('{"invoiceNumberPatterns":["legacy"]}')
    expect(loadExtractionSettings(storage).lineDefaults).toBeUndefined()
    expect(loadExtractionSettings(storage).skipPdfaValidation).toBe(true)
    storage.setItem(
      'pdf-e-rechnung.settings.v2',
      JSON.stringify({
        version: 2,
        invoiceNumberPatterns: ['v2'],
        sellerProfile: {},
      }),
    )
    expect(loadExtractionSettings(storage).lineDefaults).toBeUndefined()
    expect(loadExtractionSettings(storage).skipPdfaValidation).toBe(true)
    const settings = {
      invoiceNumberPatterns: ['v2'],
      lineDefaults: { unitCode: null, vatRateBasisPoints: 700 },
      skipPdfaValidation: false,
    }
    expect(saveExtractionSettings(settings, storage)).toBeNull()
    expect(loadExtractionSettings(storage)).toEqual({
      ...settings,
      localDraftEnabled: false,
      sellerProfile: {},
    })
    expect(storage.getItem('pdf-e-rechnung.settings.v2')).not.toBeNull()
    expect(
      JSON.parse(storage.getItem('pdf-e-rechnung.settings.v3') ?? '{}'),
    ).toEqual({
      version: 3,
      invoiceNumberPatterns: ['v2'],
      sellerProfile: {},
      skipPdfaValidation: false,
      localDraftEnabled: false,
      lineDefaults: { unitCode: null, vatRateBasisPoints: 700 },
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

  it.each([
    '{',
    '{"version":4,"invoiceNumberPatterns":[],"skipPdfaValidation":false}',
    '{"version":3,"invoiceNumberPatterns":[],"skipPdfaValidation":"false"}',
  ])('does not overwrite corrupt or unknown v3 settings', (v3) => {
    const values = new Map([
      [
        'pdf-e-rechnung.settings.v2',
        '{"version":2,"invoiceNumberPatterns":["legacy"]}',
      ],
      ['pdf-e-rechnung.settings.v3', v3],
    ])
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    }

    expect(loadExtractionSettingsState(storage)).toMatchObject({
      settings: {
        invoiceNumberPatterns: ['legacy'],
        skipPdfaValidation: true,
      },
      problem: expect.stringMatching(/nicht überschrieben/),
    })
    expect(
      saveExtractionSettings(
        { invoiceNumberPatterns: [], skipPdfaValidation: false },
        storage,
      ),
    ).toMatch(/nicht überschrieben/)
    expect(values.get('pdf-e-rechnung.settings.v3')).toBe(v3)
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

  it('explains the required ISO country code instead of accepting a country name', () => {
    expect(validateSellerProfile({ countryCode: 'Deutschland' })).toEqual({
      countryCode:
        'Bitte den zweistelligen ISO-Ländercode eingeben (z. B. DE statt Deutschland).',
    })
    expect(validateSellerProfile({ countryCode: 'de' })).toEqual({})
  })
})
