export type UnconditionalPayableObservation = {
  minor: number
  start: number
  end: number
}

function hasDiscountCondition(text: string): boolean {
  return /\bskonto\b/i.test(text) && /\b(?:bei|innerhalb|mit)\b/i.test(text)
}

/** Recognizes labelled evidence; retained ambiguous balances still need review. */
export function unconditionalPayableObservations(
  text: string,
): Array<UnconditionalPayableObservation> {
  const found: Array<UnconditionalPayableObservation> = []
  const pattern =
    /(?<![\p{L}\p{N}_])(?:zahlbetrag[ \t]+ohne[ \t]+skonto|(?:voller|unverminderter|regulärer)[ \t]+zahlbetrag|(?:ohne[ \t]+(?:abzug|skonto)|regulär)[ \t]+(?:noch[ \t]+)?zu[ \t]+zahlen|zahlbetrag|restbetrag|offener[ \t]+betrag|noch[ \t]+zu[ \t]+zahlen|zu[ \t]+zahlen)[ \t]*[:=]?[ \t]*(?:\r?\n[ \t]*)?(?:(?:EUR|€)[ \t]*)?(\d{1,3}(?:[. ]\d{3})*|\d+)[,.](\d{2})(?!\d)/giu
  const matches = [...text.matchAll(pattern)]
  let previousEnd = 0
  for (const [index, match] of matches.entries()) {
    const end = match.index + match[0].length
    const between = text.slice(previousEnd, match.index)
    const linesBefore = between.split(/\r?\n/)
    const before =
      linesBefore
        .at(-1)
        ?.split(/;|[!?]|\.(?=\s|$)|\b(?:ansonsten|andernfalls|otherwise)\b/i)
        .at(-1) ?? ''
    // A standalone preceding condition can apply to the next generic amount.
    // Do not carry arbitrary earlier mentions of Skonto across row boundaries.
    const previousLine = (linesBefore.at(-2) ?? '')
      .trim()
      .replace(/[.!?:]\s*$/, '')
    const precedingCondition =
      !before.trim() &&
      linesBefore.length > 1 &&
      !/[;!?]|\.(?=\s|$)/.test(previousLine) &&
      hasDiscountCondition(previousLine)
    const after =
      text
        .slice(end, matches[index + 1]?.index ?? text.length)
        .split(
          /\r?\n|;|[!?]|\.(?=\s|$)|\b(?:ansonsten|andernfalls|otherwise)\b/i,
        )[0] ?? ''
    // A trailing qualification belongs to this amount, not the next label.
    const qualifier = after.match(
      /^[ \t]*(?:(?:EUR|€)[ \t]*)?,?[ \t]*\(?[ \t]*(?:[^,;()\n]|(?<=\d),(?=\d))*(?:\))?/i,
    )
    const trailingCondition =
      qualifier &&
      (hasDiscountCondition(qualifier[0]) ||
        (/\bskonto\b/i.test(qualifier[0]) && /\d[ \t]*%/.test(qualifier[0])) ||
        /\b(?:nach|abzüglich)\b.*\bskonto\b/i.test(qualifier[0]))
        ? qualifier
        : null
    const trailingUnconditional = after.match(
      /^[ \t]*(?:(?:EUR|€)[ \t]*)?,?[ \t]*\(?[ \t]*ohne[ \t]+(?:\d+(?:[,.]\d+)?[ \t]*%[ \t]*)?(?:abzug|skonto)\b[ \t]*\)?/i,
    )
    previousEnd = end + (trailingCondition?.[0].length ?? 0)
    // Across rows, accept only an amount-only continuation, not a table row
    // whose unrelated first number happens to follow a label.
    if (match[0].includes('\n')) {
      const remainder = text.slice(end).split(/\r?\n/, 1)[0] ?? ''
      if (
        !/^[ \t]*(?:(?:EUR|€)[ \t]*)?(?:ohne[ \t]+(?:\d+(?:[,.]\d+)?[ \t]*%[ \t]*)?(?:abzug|skonto)[ \t]*)?[.,]?[ \t]*$/i.test(
          remainder,
        ) &&
        (!trailingCondition || remainder.trim() !== trailingCondition[0].trim())
      )
        continue
    }
    const balance = /^(?:restbetrag|offener\s+betrag)/i.test(match[0])
    const explicitlyUnconditional =
      !!trailingUnconditional ||
      /^(?:zahlbetrag\s+ohne\s+skonto|(?:voller|unverminderter|regulärer)\s+zahlbetrag|(?:ohne\s+(?:abzug|skonto)|regulär)\s+(?:noch\s+)?zu\s+zahlen)/i.test(
        match[0],
      )
    if (
      !explicitlyUnconditional &&
      (hasDiscountCondition(before) ||
        /(?:reduzierter|ermäßigter)\s*$/i.test(before) ||
        (!balance && (precedingCondition || trailingCondition)))
    )
      continue
    const minor = Number(`${(match[1] ?? '').replace(/[. ]/g, '')}${match[2]}`)
    if (Number.isSafeInteger(minor)) {
      // The next-row balance may be independent; keep the condition visible.
      const lastNewline = between.lastIndexOf('\n')
      const previousLineStart = between.lastIndexOf('\n', lastNewline - 1) + 1
      const excerptSuffix =
        trailingUnconditional ?? (balance ? trailingCondition : null)
      found.push({
        minor,
        start:
          balance && precedingCondition
            ? match.index - between.length + previousLineStart
            : match.index,
        // Keep directly following qualifications visible in the excerpt.
        end: end + (excerptSuffix?.[0].length ?? 0),
      })
    }
  }
  return found
}

export function unconditionalPaymentAmounts(text: string): Array<number> {
  return unconditionalPayableObservations(text).map((item) => item.minor)
}
