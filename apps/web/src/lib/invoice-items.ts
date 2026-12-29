export type ReusableInvoiceItemValues = {
  description: string
  unitCode: string
  currencyCode: string
  unitPriceMinor: number
  priceBasisQuantity?: number
  vatRateBasisPoints: number
}

export type ReusableInvoiceItem = ReusableInvoiceItemValues & { id: string }

const itemKeys = [
  'id',
  'description',
  'unitCode',
  'currencyCode',
  'unitPriceMinor',
  'priceBasisQuantity',
  'vatRateBasisPoints',
]

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function parseReusableInvoiceItem(
  value: unknown,
): ReusableInvoiceItem | null {
  if (
    !isRecord(value) ||
    Object.keys(value).some((key) => !itemKeys.includes(key)) ||
    typeof value['id'] !== 'string' ||
    !value['id'].trim() ||
    typeof value['description'] !== 'string' ||
    !value['description'].trim() ||
    typeof value['unitCode'] !== 'string' ||
    !/^[A-Z0-9]{1,3}$/.test(value['unitCode']) ||
    typeof value['currencyCode'] !== 'string' ||
    !/^[A-Z]{3}$/.test(value['currencyCode']) ||
    typeof value['unitPriceMinor'] !== 'number' ||
    !Number.isSafeInteger(value['unitPriceMinor']) ||
    value['unitPriceMinor'] < 0 ||
    typeof value['vatRateBasisPoints'] !== 'number' ||
    !Number.isInteger(value['vatRateBasisPoints']) ||
    value['vatRateBasisPoints'] < 0 ||
    value['vatRateBasisPoints'] > 10000 ||
    ('priceBasisQuantity' in value &&
      (typeof value['priceBasisQuantity'] !== 'number' ||
        !Number.isFinite(value['priceBasisQuantity']) ||
        value['priceBasisQuantity'] <= 0))
  )
    return null

  return {
    id: value['id'].trim(),
    description: value['description'].trim(),
    unitCode: value['unitCode'],
    currencyCode: value['currencyCode'],
    unitPriceMinor: value['unitPriceMinor'],
    ...(typeof value['priceBasisQuantity'] === 'number'
      ? { priceBasisQuantity: value['priceBasisQuantity'] }
      : {}),
    vatRateBasisPoints: value['vatRateBasisPoints'],
  }
}

export function parseReusableInvoiceItems(
  values: Array<unknown>,
): Array<ReusableInvoiceItem> | null {
  const items: Array<ReusableInvoiceItem> = []
  for (const value of values) {
    const item = parseReusableInvoiceItem(value)
    if (!item || items.some((existing) => existing.id === item.id)) return null
    items.push(item)
  }
  return items
}
