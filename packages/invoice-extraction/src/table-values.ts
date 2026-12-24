import { normalizeHeader } from './table-layout'

export function amountMinor(text: string): number | null {
  const match =
    /^(?:(?:EUR|USD|GBP|CHF|€|\$|£)\s*)?(\d[\d.,]*)(?:\s*(?:EUR|USD|GBP|CHF|€|\$|£))?$/i.exec(
      text.trim(),
    )
  const value = match?.[1]
  if (
    !value ||
    /^\d{1,3}[.,]\d{3}$/.test(value) ||
    !/^\d+(?:[.,]\d+)*$/.test(value)
  )
    return null
  const last = Math.max(value.lastIndexOf('.'), value.lastIndexOf(','))
  const decimals = value.length - last - 1
  if (last >= 0 && decimals !== 2 && decimals !== 3) return null
  const hasDecimal = last >= 0 && decimals === 2
  const grouped = hasDecimal ? value.slice(0, last) : value
  if (/[.,]/.test(grouped)) {
    const groups = /^\d{1,3}([.,])\d{3}(?:\1\d{3})*$/.exec(grouped)
    if (!groups || (hasDecimal && groups[1] === value[last])) return null
  }
  const whole = grouped.replace(/[.,]/g, '')
  const fraction = hasDecimal ? value.slice(last + 1) : ''
  const amount = Number(`${whole}${fraction.padEnd(2, '0')}`)
  return Number.isSafeInteger(amount) ? amount : null
}

export function quantityValue(value: string): number | null {
  const text = value.replace(/\s/g, '')
  let normalized: string
  if (/^\d+(?:[.,]\d+)?$/.test(text)) normalized = text.replace(',', '.')
  else if (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(text))
    normalized = text.replaceAll('.', '').replace(',', '.')
  else if (/^\d{1,3}(?:,\d{3})+\.\d+$/.test(text))
    normalized = text.replaceAll(',', '')
  else return null
  const quantity = Number(normalized)
  return Number.isFinite(quantity) && quantity > 0 ? quantity : null
}

export function taxBasisPoints(value: string): number | undefined {
  const match = value.trim().match(/^(\d{1,3}(?:[.,]\d{1,2})?)\s*%?$/)
  if (!match?.[1]) return undefined
  const rate = Number(match[1].replace(',', '.'))
  return Number.isFinite(rate) && rate >= 0 && rate <= 100
    ? Math.round(rate * 100)
    : undefined
}

const unitCodes: Record<string, string> = {
  stk: 'C62',
  stck: 'C62',
  c62: 'C62',
  st: 'C62',
  stueck: 'C62',
  stuck: 'C62',
  pcs: 'C62',
  piece: 'C62',
  pieces: 'C62',
  std: 'HUR',
  hur: 'HUR',
  stunde: 'HUR',
  stunden: 'HUR',
  hour: 'HUR',
  hours: 'HUR',
  h: 'HUR',
  kg: 'KGM',
  kgm: 'KGM',
  m: 'MTR',
  mtr: 'MTR',
}

export function unitCodeFor(value: string): string | undefined {
  return unitCodes[normalizeHeader(value)]
}
