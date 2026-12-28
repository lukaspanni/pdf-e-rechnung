export type UnitCodeOption = {
  code: string
  label: string
}

export const unitCodeOptions = [
  { code: 'C62', label: 'Eins (häufig für Stückzahlen und Pauschalen)' },
  { code: 'H87', label: 'Stück' },
  { code: 'EA', label: 'Je Einheit (each)' },
  { code: 'XPP', label: 'Stück als Packstück' },
  { code: 'HUR', label: 'Stunde' },
  { code: 'MIN', label: 'Minute' },
  { code: 'SEC', label: 'Sekunde' },
  { code: 'DAY', label: 'Tag' },
  { code: 'WEE', label: 'Woche' },
  { code: 'MON', label: 'Monat' },
  { code: 'ANN', label: 'Jahr' },
  { code: 'MMT', label: 'Millimeter' },
  { code: 'CMT', label: 'Zentimeter' },
  { code: 'MTR', label: 'Meter' },
  { code: 'KMT', label: 'Kilometer' },
  { code: 'MTK', label: 'Quadratmeter' },
  { code: 'MTQ', label: 'Kubikmeter' },
  { code: 'GRM', label: 'Gramm' },
  { code: 'KGM', label: 'Kilogramm' },
  { code: 'TNE', label: 'Tonne (metrisch)' },
  { code: 'LTR', label: 'Liter' },
] satisfies ReadonlyArray<UnitCodeOption>

export const unitCodeListHref =
  'https://www.invoice-converter.com/de/resources/code-lists/unit-codes'
