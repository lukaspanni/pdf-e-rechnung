export const money = (value: string) => {
  const match = /^(-?)(\d+)(?:[.,](\d{0,2}))?$/.exec(value.trim())
  if (!match) return undefined
  const minor =
    BigInt(match[2]!) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'))
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) return undefined
  return Number(match[1] ? -minor : minor)
}
