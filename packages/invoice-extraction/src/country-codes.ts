// ISO 3166-1 alpha-2 assigned country codes; regional and user-assigned codes
// are deliberately not accepted as country codes.
const isoAlpha2Codes = new Set(
  `AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`.split(
    /\s+/,
  ),
)

const aliasesByCode: Partial<Record<string, ReadonlyArray<string>>> = {
  DE: ['Deutschland', 'Germany'],
  NL: ['Niederlande', 'Netherlands', 'The Netherlands'],
  AT: ['Österreich', 'Austria'],
  CH: ['Schweiz', 'Switzerland'],
  FR: ['Frankreich', 'France'],
  GB: [
    'Vereinigtes Königreich',
    'United Kingdom',
    'U.K.',
    'Britain',
    'Great Britain',
  ],
  US: ['Vereinigte Staaten', 'USA', 'U.S.A.', 'United States of America'],
  BE: ['Belgien', 'Belgium'],
  DK: ['Dänemark', 'Denmark'],
  FI: ['Finnland', 'Finland'],
  GR: ['Griechenland', 'Greece'],
  IE: ['Irland', 'Ireland'],
  IT: ['Italien', 'Italy'],
  LU: ['Luxemburg', 'Luxembourg'],
  NO: ['Norwegen', 'Norway'],
  PL: ['Polen', 'Poland'],
  RU: ['Russland', 'Russia'],
  ES: ['Spanien', 'Spain'],
  SE: ['Schweden', 'Sweden'],
  TR: ['Türkei', 'Turkey'],
  CZ: ['Tschechien', 'Czech Republic'],
  KR: ['Südkorea', 'South Korea', 'Republic of Korea'],
  KP: ['Nordkorea', 'North Korea', "Democratic People's Republic of Korea"],
  CI: ['Ivory Coast'],
  BO: ['Bolivia'],
  VE: ['Venezuela'],
  TZ: ['Tanzania'],
  MD: ['Moldova'],
  MK: ['North Macedonia'],
  VA: ['Vatican City'],
  PS: ['Palestine'],
  MM: ['Burma'],
  SZ: ['Swaziland'],
  TL: ['East Timor'],
  MO: ['Macau'],
}

function normalizeName(value: string): string {
  return value
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[.,]$/, '')
    .replace(/\s+/g, ' ')
}

const codesByName = new Map<string, Set<string>>()

function addName(name: string, code: string): void {
  const normalized = normalizeName(name)
  if (!normalized) return
  const codes = codesByName.get(normalized) ?? new Set<string>()
  codes.add(code)
  codesByName.set(normalized, codes)
}

// Use the platform's exact localized ISO display names when available; the
// static aliases below cover common names and older WebViews without ICU data.
if (typeof Intl.DisplayNames === 'function') {
  for (const locale of ['de', 'en']) {
    try {
      const displayNames = new Intl.DisplayNames([locale], { type: 'region' })
      for (const code of isoAlpha2Codes) {
        const name = displayNames.of(code)
        if (name && name.toUpperCase() !== code) addName(name, code)
      }
    } catch {
      // Static aliases remain available if this runtime lacks locale data.
    }
  }
}

for (const [code, aliases] of Object.entries(aliasesByCode)) {
  if (!aliases) continue
  for (const alias of aliases) addName(alias, code)
}

function resolveCountryValue(
  value: string,
  allowLowercaseCode: boolean,
): string | undefined {
  const trimmed = value.normalize('NFKC').trim()
  if (/^[A-Za-z]{2}$/.test(trimmed)) {
    if (!allowLowercaseCode && !/^[A-Z]{2}$/.test(trimmed)) return undefined
    const code = trimmed.toUpperCase()
    return isoAlpha2Codes.has(code) ? code : undefined
  }
  const normalized = normalizeName(value)
  const matches = codesByName.get(normalized)
  return matches?.size === 1 ? matches.values().next().value : undefined
}

/** Exact uppercase ISO alpha-2 codes or unambiguous German/English names. */
export function resolveCountryCode(value: string): string | undefined {
  return resolveCountryValue(value, false)
}

/** Normalize case only when the source explicitly labels a country field. */
export function resolveExplicitCountryCode(value: string): string | undefined {
  return resolveCountryValue(value, true)
}
