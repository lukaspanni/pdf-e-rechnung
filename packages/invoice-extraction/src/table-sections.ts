import type { DocumentTextItem } from '@app/pdf-core'

/** Section labels shared by position, profile and headerless table parsing. */
export const isSectionBoundary = (text: string) =>
  /^(?:g\s*e\s*s\s*a\s*m\s*t\s*b\s*e\s*t\s*r\s*a\s*g|e\s*n\s*d\s*b\s*e\s*t\s*r\s*a\s*g)(?=\s*(?:$|[:€$]|\d))/i.test(
    text.trim(),
  ) ||
  /^(?:zuzüglich|zuzueglich|zzgl\.?)\s+(?:mwst|ust|umsatzsteuer|mehrwertsteuer)\b/i.test(
    text.trim(),
  ) ||
  /^(?:n\s*e\s*t\s*t\s*o|b\s*r\s*u\s*t\s*t\s*o)(?=\s*(?:$|[:€$]|\d))/i.test(
    text.trim(),
  ) ||
  /^(?:(?:netto|brutto)?(?:summe|gesamt(?:betrag|summe)?|betrag)|(?:gesamt|rechnungs?|zwischen|end)(?:betrag|summe)|zahlungsbetrag|subtotal|grand\s+total|invoice\s+total|(?:net|gross|tax)\s+(?:amount|total)|amount\s+(?:due|payable)|balance\s+due|zahlbar|zahlung|zahlungsbedingungen|zahlungsziel|fällig|faellig|payment\s+(?:terms?|due|within)|payable|pay\s+within|bei\s+zahlung|bankverbindung|iban)\b/i.test(
    text.trim(),
  ) ||
  /^total(?:\s+(?:net|gross|amount))?(?:\s*[:-]?\s*(?:\d|[$€£])|\s*$)/i.test(
    text.trim(),
  ) ||
  /^(?:netto|brutto|net|gross)(?=\s*(?:$|[:€$]|\d|(?:betrag|summe|gesamt)\b))/i.test(
    text.trim(),
  ) ||
  /^(?:\d+(?:[.,]\d+)?\s*%\s*)?(?:mwst|ust|umsatzsteuer|mehrwertsteuer|steuerbetrag|vat|tax|skonto|discount)(?=\s*(?:$|[.:€$]|\d|%|EUR\b))/i.test(
    text.trim(),
  ) ||
  /^(?:(?:vielen\s+dank|thank\s+you)(?:\s*(?:$|[.!]|f[uü]r\b|for\b))|(?:seite|page)\s+\d+\b|(?:tel\.?|telefon|fax|e-?mail)\s*:)/i.test(
    text.trim(),
  )

export const hasSectionLabel = (line: {
  text: string
  items: ReadonlyArray<DocumentTextItem>
}) =>
  isSectionBoundary(line.text) ||
  line.items.some((item) => isSectionBoundary(item.text))
