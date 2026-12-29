import type { SellerProfile } from '@app/invoice-core'

export type ExtractionSettings = {
  invoiceNumberPatterns: Array<string>
  skipPdfaValidation?: boolean
  localDraftEnabled: boolean
  sellerProfile?: SellerProfile
  lineDefaults?: LineDefaults
}
export type ExtractionSettingsInput = Omit<
  ExtractionSettings,
  'localDraftEnabled'
> &
  Partial<Pick<ExtractionSettings, 'localDraftEnabled'>>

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
  localDraftEnabled: false,
}
const v1Key = 'pdf-e-rechnung.settings.v1'
const v2Key = 'pdf-e-rechnung.settings.v2'
const v3Key = 'pdf-e-rechnung.settings.v3'
const fallbackKey = 'pdf-e-rechnung.settings.non-draft.v1'
export const DRAFT_LOCK_NAME = 'invoice-review-draft:v1'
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
            ...(version === 3
              ? ['skipPdfaValidation', 'localDraftEnabled']
              : []),
          ].includes(key),
      )
    )
      return undefined
    let skipPdfaValidation = true
    if (version === 3) {
      const storedSkipPdfaValidation = value['skipPdfaValidation']
      if (typeof storedSkipPdfaValidation !== 'boolean') return undefined
      skipPdfaValidation = storedSkipPdfaValidation
      if (
        value['localDraftEnabled'] !== undefined &&
        typeof value['localDraftEnabled'] !== 'boolean'
      )
        return undefined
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
      localDraftEnabled: version === 3 && value['localDraftEnabled'] === true,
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
      settings: {
        invoiceNumberPatterns: [],
        skipPdfaValidation: true,
        localDraftEnabled: false,
      },
      problem: null,
    }
  const problem =
    'Alte Einstellungen sind teilweise ungültig; verwendbare Muster wurden übernommen.'
  try {
    const value: unknown = JSON.parse(text)
    if (!isRecord(value) || !Array.isArray(value['invoiceNumberPatterns']))
      return {
        settings: {
          invoiceNumberPatterns: [],
          skipPdfaValidation: true,
          localDraftEnabled: false,
        },
        problem,
      }
    const patterns = value['invoiceNumberPatterns'].filter(
      (item: unknown): item is string => typeof item === 'string',
    )
    return {
      settings: {
        invoiceNumberPatterns: patterns,
        skipPdfaValidation: true,
        localDraftEnabled: false,
      },
      problem:
        patterns.length === value['invoiceNumberPatterns'].length
          ? null
          : problem,
    }
  } catch {
    return {
      settings: {
        invoiceNumberPatterns: [],
        skipPdfaValidation: true,
        localDraftEnabled: false,
      },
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
const revocationError =
  'Der Widerruf konnte nicht dauerhaft gespeichert oder überprüft werden. Die lokale Entwurfsspeicherung kann nach dem Neuladen wieder aktiviert sein. Bitte die Speicherung in den Browser-Einstellungen deaktivieren oder die Website-Daten dort löschen.'
const revocationSavedWarning =
  'Der Widerruf wurde gespeichert, aber die übrigen Änderungen konnten nicht gespeichert werden.'

function recoverRevocation(target: StorageWriter | undefined): string {
  if (!target) return revocationError
  try {
    const raw = target.getItem(v3Key)
    if (raw === null) return revocationSavedWarning
    const existing = parseV3(raw)
    // Unknown settings must not be overwritten or deleted.
    if (!existing) return revocationError
    if (!existing.localDraftEnabled) return revocationSavedWarning
    const stored: unknown = JSON.parse(raw)
    if (!isRecord(stored)) return revocationError
    try {
      target.setItem(
        v3Key,
        JSON.stringify({ ...stored, localDraftEnabled: false }),
      )
      const saved = target.getItem(v3Key)
      if (saved !== null && parseV3(saved)?.localDraftEnabled === false)
        return revocationSavedWarning
    } catch {
      // Preserve the existing settings if storage rejects the retry.
    }
  } catch {
    // Inaccessible storage cannot establish whether an old opt-in remains.
  }
  return revocationError
}

/** Preserve unknown settings while attempting a consent-only recovery under the lock. */
export function settingsLoadFailure(
  problem: string,
  withdrawal: boolean,
  locked: boolean,
): string {
  if (!withdrawal) return problem
  let warning = revocationError
  if (locked) {
    try {
      warning = recoverRevocation(
        typeof localStorage === 'undefined' ? undefined : localStorage,
      )
    } catch {
      // Storage access itself may throw.
    }
  }
  return `${problem} ${warning}`
}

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
      if (settings)
        return {
          settings: applyFallbackSettings(settings, target),
          problem: null,
        }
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
      if (settings)
        return {
          settings: applyFallbackSettings(settings, target),
          problem: null,
        }
      return {
        settings: parseV1(target.getItem(v1Key)).settings,
        problem: incompatibleError,
      }
    }
    const legacy = parseV1(target.getItem(v1Key))
    return {
      ...legacy,
      settings: applyFallbackSettings(legacy.settings, target),
    }
  } catch {
    return { settings: { ...defaultExtractionSettings }, problem: storageError }
  }
}

function applyFallbackSettings(
  settings: ExtractionSettings,
  storage: StorageReader,
): ExtractionSettings {
  const raw = storage.getItem(fallbackKey)
  const fallback = raw === null ? undefined : parseV3(raw)
  return fallback
    ? { ...fallback, localDraftEnabled: settings.localDraftEnabled }
    : settings
}

/**
 * Runs a complete read/modify/write transaction under the draft slot lock.
 * The fallback never writes the consent-bearing settings key.
 */
export async function withSettingsLock<T>(
  action: (locked: boolean) => T,
): Promise<T> {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (typeof navigator === 'undefined' || !navigator.locks) return action(false)
  let entered = false
  try {
    return await navigator.locks.request(DRAFT_LOCK_NAME, () => {
      entered = true
      return action(true)
    })
  } catch (error) {
    // The lock callback runs asynchronously, after this function yields.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (entered) throw error
    return action(false)
  }
}

/** Call only inside withSettingsLock. */
export function saveCoordinatedSettings(
  settings: ExtractionSettings,
  locked: boolean,
  consentChange: boolean,
): string | null {
  if (locked) {
    const problem = saveExtractionSettings(settings)
    if (!problem) {
      try {
        localStorage.removeItem(fallbackKey)
      } catch {
        /* Overlay remains readable. */
      }
    }
    return problem
  }
  const failure = (problem: string) =>
    consentChange && !settings.localDraftEnabled
      ? `${problem} ${revocationError}`
      : problem
  try {
    const loaded = loadExtractionSettingsState()
    if (loaded.problem) return failure(loaded.problem)
    const payload = JSON.stringify({
      version: 3,
      ...settings,
      localDraftEnabled: false,
      sellerProfile: normalizeSellerProfile(settings.sellerProfile ?? {}),
      skipPdfaValidation: settings.skipPdfaValidation ?? true,
    })
    if (!parseV3(payload))
      return failure('Einstellungen sind ungültig und wurden nicht gespeichert.')
    localStorage.setItem(fallbackKey, payload)
    return consentChange
      ? 'Die Zustimmung konnte ohne tabübergreifende Sperre nicht geändert werden. Ein Widerruf ist nicht dauerhaft gespeichert; löschen Sie bei Bedarf die Website-Daten in den Browser-Einstellungen. Lokale Entwürfe sind nicht verfügbar.'
      : null
  } catch {
    return failure(storageError)
  }
}

export function loadExtractionSettings(
  storage?: StorageReader,
): ExtractionSettings {
  return loadExtractionSettingsState(storage).settings
}

/** A failed write never destroys an unknown v2 or the original v1. */
export function saveExtractionSettings(
  settings: ExtractionSettingsInput,
  storage?: StorageWriter,
): string | null {
  let target: StorageWriter | undefined
  const failure = (problem: string) =>
    settings.localDraftEnabled === false
      ? `${problem} ${recoverRevocation(target)}`
      : problem
  try {
    target =
      storage ??
      (typeof localStorage === 'undefined' ? undefined : localStorage)
    if (!target) return failure(storageError)
    const existingV3 = target.getItem(v3Key)
    if (existingV3 !== null && !parseV3(existingV3))
      return failure(incompatibleError)
    const existingV2 = target.getItem(v2Key)
    if (existingV3 === null && existingV2 !== null && !parseV2(existingV2))
      return failure(incompatibleError)
    const payload = JSON.stringify({
      version: 3,
      invoiceNumberPatterns: settings.invoiceNumberPatterns,
      sellerProfile: normalizeSellerProfile(settings.sellerProfile ?? {}),
      skipPdfaValidation: settings.skipPdfaValidation ?? true,
      localDraftEnabled: settings.localDraftEnabled ?? false,
      ...(settings.lineDefaults ? { lineDefaults: settings.lineDefaults } : {}),
    })
    if (!parseV3(payload))
      return failure(
        'Einstellungen sind ungültig und wurden nicht gespeichert.',
      )
    target.setItem(v3Key, payload)
    if (settings.localDraftEnabled === false) {
      const saved = target.getItem(v3Key)
      if (saved === null || parseV3(saved)?.localDraftEnabled !== false)
        return failure(storageError)
    }
    return null
  } catch {
    return failure(storageError)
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
