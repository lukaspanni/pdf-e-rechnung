import type { PaymentAmountKey } from './payment-conditions'

export type PaymentAmountObservation = {
  key: PaymentAmountKey
  minor: number
  start: number
  end: number
  interpretation: 'labelled'
}

/** Observations only: amounts must be printed, never calculated from percentages. */
export function paymentAmountObservations(
  text: string,
): Array<PaymentAmountObservation> {
  const sections: Array<{ text: string; start: number }> = []
  const separators = /\n|\b(?:ansonsten|andernfalls|otherwise)\b/gi
  let start = 0
  for (const match of text.matchAll(separators)) {
    sections.push({ text: text.slice(start, match.index), start })
    start = match.index + match[0].length
  }
  sections.push({ text: text.slice(start), start })
  const observations: Array<PaymentAmountObservation> = []
  for (const section of sections) {
    const discount = /\bskonto(?:betrag|abzug)?\b/i.test(section.text)
    const net = /\b(?:netto|ohne\s+abzug)\b/i.test(section.text)
    if (!discount && !net && !/\bzahlbetrag\b/i.test(section.text)) continue
    const pattern =
      /(?<![\d.,])(\d{1,3}(?:[. ]\d{3})*|\d+)\s*([,.])\s*(\d{2})(?!\d|[.,]\d)(?:\s*(?:EUR|€))?/gi
    const values = [...section.text.matchAll(pattern)].flatMap((match) => {
      const end = match.index + match[0].length
      if (
        /^\s*%/.test(section.text.slice(end)) ||
        /[-−]\s*$/.test(section.text.slice(0, match.index))
      )
        return []
      const whole = (match[1] ?? '').replace(/[.\s]/g, '')
      const minor = Number(`${whole}${match[3]}`)
      if (!Number.isSafeInteger(minor)) return []
      return [
        { minor, start: section.start + match.index, end: section.start + end },
      ]
    })
    const labeled = values.flatMap((value): Array<PaymentAmountObservation> => {
      const before = text.slice(section.start, value.start)
      const key: PaymentAmountKey | undefined =
        /(?:skontobetrag|skontoabzug|rabattbetrag)\s*[:=]?\s*$/i.test(before)
          ? 'discountAmountMinor'
          : /(?:zahlbetrag\s+(?:mit|nach)\s+skonto|(?:reduzierter|ermäßigter)\s+zahlbetrag)\s*[:=]?\s*$/i.test(
                before,
              )
            ? 'discountedPayableAmountMinor'
            : /(?:zahlbetrag\s+ohne\s+skonto|(?:voller|unverminderter)\s+zahlbetrag)\s*[:=]?\s*$/i.test(
                  before,
                )
              ? 'netPayableAmountMinor'
              : undefined
      return key ? [{ key, ...value, interpretation: 'labelled' }] : []
    })
    // Unlabelled columns can be reversed or describe something else. Keep
    // them in the authoritative text rather than assigning financial meaning.
    observations.push(...labeled)
  }
  return observations.filter(
    (item) =>
      observations.filter((other) => other.key === item.key).length === 1,
  )
}
