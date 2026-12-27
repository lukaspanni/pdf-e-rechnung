import type { SellerProfile } from '@app/invoice-core'

export type ExtractionSettings = {
  invoiceNumberPatterns: Array<string>
  skipPdfaValidation?: boolean
  sellerProfile?: SellerProfile
  lineDefaults?: LineDefaults
}

export type LineDefaults = {
  unitCode: string | null
  vatRateBasisPoints: number | null
}

export const defaultLineDefaults: LineDefaults = {
  unitCode: 'C62',
  vatRateBasisPoints: 1900,
}

export const defaultExtractionSettings: ExtractionSettings = {
  invoiceNumberPatterns: [],
  skipPdfaValidation: true,
}
const v1Key = 'pdf-e-rechnung.settings.v1'
const v2Key = 'pdf-e-rechnung.settings.v2'
const v3Key = 'pdf-e-rechnung.settings.v3'
const profileKeys = [
  'name',
  'street',
  'postalCode',
  'city',
  'countryCode',
  'vatId',
  'iban',
  'bic',
] as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function normalizeSellerProfile(profile: SellerProfile): SellerProfile {
  const result: SellerProfile = {}
  for (const key of profileKeys) {
    let value = profile[key]?.trim() ?? ''
    if (key === 'countryCode' || key === 'bic') value = value.toUpperCase()
    if (key === 'iban') value = value.replace(/\s/g, '').toUpperCase()
    if (value) result[key] = value
  }
  return result
}

export function validateSellerProfile(
  profile: SellerProfile,
): Partial<Record<keyof SellerProfile, string>> {
  const value = normalizeSellerProfile(profile)
  return {
    ...(value.countryCode && !/^[A-Z]{2}$/.test(value.countryCode)
      ? {
          countryCode:
            'Bitte den zweistelligen ISO-Ländercode eingeben (z. B. DE statt Deutschland).',
        }
      : {}),
    ...(value.iban && !/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(value.iban)
      ? { iban: 'Ungültiges IBAN-Format.' }
      : {}),
    ...(value.bic && !/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(value.bic)
      ? { bic: 'Ungültiges BIC-Format.' }
      : {}),
  }
}

function parseVersionedSettings(
  text: string,
  version: 2 | 3,
): ExtractionSettings | undefined {
  try {
    const value: unknown = JSON.parse(text)
    if (
      !isRecord(value) ||
      value['version'] !== version ||
      Object.keys(value).some(
        (key) =>
          ![
            'version',
            'invoiceNumberPatterns',
            'sellerProfile',
            'lineDefaults',
            ...(version === 3 ? ['skipPdfaValidation'] : []),
          ].includes(key),
      )
    )
      return undefined
    let skipPdfaValidation = true
    if (version === 3) {
      const storedSkipPdfaValidation = value['skipPdfaValidation']
      if (typeof storedSkipPdfaValidation !== 'boolean') return undefined
      skipPdfaValidation = storedSkipPdfaValidation
    }
    if (
      !Array.isArray(value['invoiceNumberPatterns']) ||
      !value['invoiceNumberPatterns'].every(
        (item: unknown) => typeof item === 'string',
      )
    )
      return undefined
    const profile = value['sellerProfile'] ?? {}
    if (
      !isRecord(profile) ||
      Object.entries(profile).some(
        ([key, item]) =>
          !profileKeys.some((allowed) => allowed === key) ||
          typeof item !== 'string',
      )
    )
      return undefined
    const parsed: SellerProfile = {}
    for (const key of profileKeys) {
      const item = profile[key]
      if (typeof item === 'string') parsed[key] = item
    }
    const normalized = normalizeSellerProfile(parsed)
    if (Object.keys(validateSellerProfile(normalized)).length) return undefined
    const defaults = value['lineDefaults']
    let lineDefaults: LineDefaults | undefined
    if (defaults !== undefined) {
      if (
        !isRecord(defaults) ||
        Object.keys(defaults).some(
          (key) => !['unitCode', 'vatRateBasisPoints'].includes(key),
        ) ||
        !(
          defaults['unitCode'] === null ||
          (typeof defaults['unitCode'] === 'string' &&
            /^[A-Z0-9]{1,3}$/.test(defaults['unitCode']))
        ) ||
        !(
          defaults['vatRateBasisPoints'] === null ||
          (typeof defaults['vatRateBasisPoints'] === 'number' &&
            Number.isInteger(defaults['vatRateBasisPoints']) &&
            defaults['vatRateBasisPoints'] >= 0 &&
            defaults['vatRateBasisPoints'] <= 10000)
        )
      )
        return undefined
      lineDefaults = {
        unitCode: defaults['unitCode'],
        vatRateBasisPoints: defaults['vatRateBasisPoints'],
      }
    }
    return {
      invoiceNumberPatterns: value['invoiceNumberPatterns'],
      skipPdfaValidation,
      sellerProfile: normalized,
      ...(lineDefaults ? { lineDefaults } : {}),
    }
  } catch {
    return undefined
  }
}

function parseV2(text: string): ExtractionSettings | undefined {
  return parseVersionedSettings(text, 2)
}

function parseV3(text: string): ExtractionSettings | undefined {
  return parseVersionedSettings(text, 3)
}

function parseV1(text: string | null): SettingsLoad {
  if (text === null)
    return {
      settings: { invoiceNumberPatterns: [], skipPdfaValidation: true },
      problem: null,
    }
  const problem =
    'Alte Einstellungen sind teilweise ungültig; verwendbare Muster wurden übernommen.'
  try {
    const value: unknown = JSON.parse(text)
    if (!isRecord(value) || !Array.isArray(value['invoiceNumberPatterns']))
      return {
        settings: { invoiceNumberPatterns: [], skipPdfaValidation: true },
        problem,
      }
    const patterns = value['invoiceNumberPatterns'].filter(
      (item: unknown): item is string => typeof item === 'string',
    )
    return {
      settings: { invoiceNumberPatterns: patterns, skipPdfaValidation: true },
      problem:
        patterns.length === value['invoiceNumberPatterns'].length
          ? null
          : problem,
    }
  } catch {
    return {
      settings: { invoiceNumberPatterns: [], skipPdfaValidation: true },
      problem,
    }
  }
}

type StorageReader = Pick<Storage, 'getItem'>
type StorageWriter = Pick<Storage, 'getItem' | 'setItem'>
export type SettingsLoad = {
  settings: ExtractionSettings
  problem: string | null
}
const storageError =
  'Einstellungen sind nicht dauerhaft verfügbar. Änderungen gelten nur bis zum Schließen.'
const incompatibleError =
  'Gespeicherte Einstellungen sind beschädigt oder haben eine unbekannte Version und werden nicht überschrieben.'

export function loadExtractionSettingsState(
  storage?: StorageReader,
): SettingsLoad {
  try {
    const target =
      storage ??
      (typeof localStorage === 'undefined' ? undefined : localStorage)
    if (!target)
      return {
        settings: { ...defaultExtractionSettings },
        problem: storageError,
      }
    const v3 = target.getItem(v3Key)
    if (v3 !== null) {
      const settings = parseV3(v3)
      if (settings) return { settings, problem: null }
      const legacyV2 = target.getItem(v2Key)
      return {
        settings:
          (legacyV2 === null ? undefined : parseV2(legacyV2)) ??
          parseV1(target.getItem(v1Key)).settings,
        problem: incompatibleError,
      }
    }
    const v2 = target.getItem(v2Key)
    if (v2 !== null) {
      const settings = parseV2(v2)
      if (settings) return { settings, problem: null }
      return {
        settings: parseV1(target.getItem(v1Key)).settings,
        problem: incompatibleError,
      }
    }
    return parseV1(target.getItem(v1Key))
  } catch {
    return { settings: { ...defaultExtractionSettings }, problem: storageError }
  }
}

export function loadExtractionSettings(
  storage?: StorageReader,
): ExtractionSettings {
  return loadExtractionSettingsState(storage).settings
}

/** A failed write never destroys an unknown v2 or the original v1. */
export function saveExtractionSettings(
  settings: ExtractionSettings,
  storage?: StorageWriter,
): string | null {
  try {
    const target =
      storage ??
      (typeof localStorage === 'undefined' ? undefined : localStorage)
    if (!target) return storageError
    const existingV3 = target.getItem(v3Key)
    if (existingV3 !== null && !parseV3(existingV3)) return incompatibleError
    const existingV2 = target.getItem(v2Key)
    if (existingV3 === null && existingV2 !== null && !parseV2(existingV2))
      return incompatibleError
    const payload = JSON.stringify({
      version: 3,
      invoiceNumberPatterns: settings.invoiceNumberPatterns,
      sellerProfile: normalizeSellerProfile(settings.sellerProfile ?? {}),
      skipPdfaValidation: settings.skipPdfaValidation ?? true,
      ...(settings.lineDefaults ? { lineDefaults: settings.lineDefaults } : {}),
    })
    if (!parseV3(payload))
      return 'Einstellungen sind ungültig und wurden nicht gespeichert.'
    target.setItem(v3Key, payload)
    return null
  } catch {
    return storageError
  }
}

export function validateInvoiceNumberPatterns(
  patterns: ReadonlyArray<string>,
): Array<string | null> {
  return patterns.map((pattern) => {
    if (!pattern.trim()) return null
    try {
      new RegExp(pattern, 'giu')
      return null
    } catch {
      return 'Ungültiger regulärer Ausdruck.'
    }
  })
}
