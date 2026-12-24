/** Calculate a printed line amount without rounding a fractional unit price. */
export function calculateLineAmount(
  quantity: number,
  priceMinor: number,
  basis: number,
): number | undefined {
  const decimal = (value: number): [bigint, bigint] | undefined => {
    if (!Number.isFinite(value) || value <= 0) return undefined
    const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value))
    if (!match) return undefined
    const fraction = match[2] ?? ''
    const scale = fraction.length - Number(match[3] ?? 0)
    if (Math.abs(scale) > 30) return undefined
    const digits = BigInt(`${match[1]}${fraction}`)
    return scale >= 0
      ? [digits, 10n ** BigInt(scale)]
      : [digits * 10n ** BigInt(-scale), 1n]
  }
  if (!Number.isSafeInteger(priceMinor) || priceMinor < 0) return undefined
  const q = decimal(quantity)
  const b = decimal(basis)
  if (!q || !b) return undefined
  const numerator = q[0] * BigInt(priceMinor) * b[1]
  const denominator = q[1] * b[0]
  const result = (numerator * 2n + denominator) / (denominator * 2n)
  return result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : undefined
}
