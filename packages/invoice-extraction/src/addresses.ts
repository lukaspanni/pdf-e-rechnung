import { resolveCountryCode, resolveExplicitCountryCode } from './country-codes'
import {
  addressLines,
  adjacentLine,
  cityPattern,
  headingPattern,
  plausibleContinuation,
  plausibleName,
  postalCityPattern,
  streetPattern,
  unionAddressBoxes,
} from './address-lines'
import type { AddressLine } from './address-lines'
import type { BoundingBox, DocumentPage } from '@app/pdf-core'
import type { FieldSource } from '@app/invoice-core'
import type { ExtractionContext } from './context'
import type {
  AddressCountryEvidence,
  AddressOccurrenceEvidence,
  ExtractedValue,
} from './contracts'

type Role = 'seller' | 'buyer'
type Occurrence = {
  value: Array<string>
  evidence: AddressOccurrenceEvidence
  role?: Role
  label?: string
  countryEvidence?: AddressCountryEvidence
}
type Group = { occurrences: Array<Occurrence> }

const countryLabelPattern =
  /^(country(?:\s+code)?|land|ländercode|pays|país|paese)\s*[:#]\s*(.*?)\s*$/iu
const nonCountryLinePattern =
  /^(?:invoice(?:\s+(?:number|no\.?|date|total|amount|recipient|issuer))?|rechnung(?:s(?:nummer|nr\.?|datum|summe|betrag|adresse|steller|empfänger))?|issue\s+date|delivery\s+date|date|datum|total|subtotal|grand\s+total|summe|gesamt(?:betrag|summe)?|fälligkeit|zahlungsziel|due(?:\s+date)?|payment(?:\s+terms|\s+due)?|customer(?:\s+(?:number|no\.?|id|reference))?|reference|referenz|order(?:\s+(?:number|no\.?))?|bestell(?:nummer|nr\.?)|steuernummer|tax(?:\s+(?:id|number|amount))?|vat(?:\s+id)?|ust(?:\s*id)?|iban|bic|bankverbindung|seite|page)\b/i

function occurrence(
  page: DocumentPage,
  lines: Array<AddressLine>,
  value: Array<string>,
  role?: Role,
  label?: string,
  countryReading?: AddressCountryEvidence,
): Occurrence {
  return {
    value,
    evidence: {
      page: page.number,
      sourceText: lines.map((line) => line.text).join('\n'),
      sourceItemIds: lines.flatMap((line) => line.items.map((item) => item.id)),
      boundingBox: unionAddressBoxes(lines.map((line) => line.box)),
      ...(role ? { role } : {}),
      ...(label ? { label } : {}),
    },
    ...(role ? { role } : {}),
    ...(label ? { label } : {}),
    ...(countryReading ? { countryEvidence: countryReading } : {}),
  }
}

function countrySource(
  page: DocumentPage,
  lines: ReadonlyArray<AddressLine>,
  label?: string,
): FieldSource {
  return {
    page: page.number,
    sourceText: lines.map((line) => line.text).join('\n'),
    sourceItemIds: lines.flatMap((line) => line.items.map((item) => item.id)),
    boundingBox: unionAddressBoxes(lines.map((line) => line.box)),
    ...(label ? { label } : {}),
    provenance: { source: 'pdf-text', pluginId: 'document-fields' },
  }
}

function countryEvidence(
  page: DocumentPage,
  line: AddressLine,
  splitValue?: AddressLine,
): AddressCountryEvidence | undefined {
  const label = countryLabelPattern.exec(line.text)
  const inlineValue = label?.[2]?.trim() ?? ''
  const rawValue = label
    ? inlineValue || splitValue?.text.trim() || ''
    : line.text.trim()
  const source = countrySource(
    page,
    splitValue && !inlineValue ? [line, splitValue] : [line],
    label?.[1],
  )
  if (!rawValue)
    return label ? { kind: 'unrecognized', rawValue, source } : undefined
  const code = label
    ? resolveExplicitCountryCode(rawValue)
    : resolveCountryCode(rawValue)
  if (code) return { kind: 'recognized', rawValue, code, source }

  // Unknown prose and ordinary field labels are not country evidence. Preserve
  // only explicit country labels or short, plausible text in the country slot.
  if (!label) {
    if (headingPattern.test(line.text) || nonCountryLinePattern.test(line.text))
      return undefined
    if (!plausibleUnrecognizedCountryValue(rawValue)) return undefined
  }
  return { kind: 'unrecognized', rawValue, source }
}

function plausibleUnrecognizedCountryValue(value: string): boolean {
  return (
    /^[A-Z]{2}$/i.test(value) ||
    (value.length <= 48 &&
      value.split(/\s+/).length <= 3 &&
      plausibleCountryName(value))
  )
}

function plausibleCountryName(value: string): boolean {
  return (
    value.length >= 3 &&
    !nonCountryLinePattern.test(value) &&
    plausibleName(value)
  )
}

function headingRole(text: string): Role | undefined {
  const additional =
    /^(?:invoice\s+recipient|billing\s+address|rechnungsanschrift|rechnungsadresse|invoice\s+issuer|rechnungsaussteller)\s*:?$/i
  if (!headingPattern.test(text) && !additional.test(text)) return undefined
  return /^(?:buyer|bill\s*to|rechnungsempfänger|invoice\s+recipient|billing\s+address|rechnungsanschrift|rechnungsadresse)/i.test(
    text,
  )
    ? 'buyer'
    : 'seller'
}

function followsPostalLine(
  lines: ReadonlyArray<AddressLine>,
  line: AddressLine,
) {
  const previous = adjacentLine(lines, line, 'above')
  if (!previous) return false
  if (postalCityPattern.test(previous.text)) return true
  const beforeCity = adjacentLine(lines, previous, 'above')
  return (
    cityPattern.test(previous.text) &&
    !!beforeCity &&
    /^\d{4,6}$/.test(beforeCity.text)
  )
}

function discover(page: DocumentPage): Array<Occurrence> {
  const lines = addressLines(page)
  const found: Array<Occurrence> = []
  for (const street of lines.filter((line) => streetPattern.test(line.text))) {
    const names: Array<AddressLine> = []
    let above = adjacentLine(lines, street, 'above')
    while (
      above &&
      !headingRole(above.text) &&
      plausibleName(above.text) &&
      !(
        names.length > 0 &&
        resolveCountryCode(above.text) !== undefined &&
        followsPostalLine(lines, above)
      )
    ) {
      names.unshift(above)
      above = adjacentLine(lines, above, 'above')
    }
    if (!names.length) continue
    const label = above && headingRole(above.text) ? above : undefined
    const addressLinesFound = [...names, street]
    const continuations: Array<string> = []
    let below = adjacentLine(lines, street, 'below')
    while (
      below &&
      plausibleContinuation(below.text) &&
      addressLinesFound.length < 5
    ) {
      addressLinesFound.push(below)
      continuations.push(below.text)
      below = adjacentLine(lines, below, 'below')
    }
    if (!below) continue
    let postalCity = below.text
    addressLinesFound.push(below)
    if (/^\d{4,6}$/.test(postalCity)) {
      const city = adjacentLine(lines, below, 'below')
      if (!city || !cityPattern.test(city.text) || !plausibleName(city.text))
        continue
      addressLinesFound.push(city)
      postalCity += ` ${city.text}`
      below = city
    }
    if (
      !postalCityPattern.test(postalCity) ||
      names[0]!.box.y - below.box.y > 90
    )
      continue
    const country = adjacentLine(lines, below, 'below')
    const countryLabel = country && countryLabelPattern.exec(country.text)
    const splitValueCandidate =
      country && countryLabel && !countryLabel[2]?.trim()
        ? adjacentLine(lines, country, 'below')
        : undefined
    const splitValueText = splitValueCandidate?.text.trim()
    const splitValueFollowing = splitValueCandidate
      ? adjacentLine(lines, splitValueCandidate, 'below')
      : undefined
    const splitValueIsKnown = Boolean(
      splitValueText && resolveExplicitCountryCode(splitValueText),
    )
    const splitValueIsCountry = Boolean(
      splitValueCandidate &&
      !headingRole(splitValueCandidate.text) &&
      !streetPattern.test(splitValueCandidate.text) &&
      (!splitValueFollowing || !streetPattern.test(splitValueFollowing.text)) &&
      (splitValueIsKnown ||
        (splitValueText &&
          plausibleUnrecognizedCountryValue(splitValueText) &&
          !nonCountryLinePattern.test(splitValueText))),
    )
    const splitValue = splitValueIsCountry ? splitValueCandidate : undefined
    const countryFollowing = country && adjacentLine(lines, country, 'below')
    const countryReading =
      country &&
      !streetPattern.test(country.text) &&
      (countryLabel ||
        !countryFollowing ||
        !streetPattern.test(countryFollowing.text)) &&
      !headingRole(country.text)
        ? countryEvidence(page, country, splitValue)
        : undefined
    if (countryReading?.kind === 'recognized') {
      addressLinesFound.push(country!)
      if (splitValue) addressLinesFound.push(splitValue)
    }
    const value = [
      names.map((line) => line.text).join(' '),
      street.text,
      ...continuations,
      postalCity,
    ]
    found.push(
      occurrence(
        page,
        addressLinesFound,
        value,
        label ? headingRole(label.text) : undefined,
        label?.text,
        countryReading,
      ),
    )
  }
  return found
}

function compactSender(
  page: DocumentPage,
  recipients: Array<Occurrence>,
): Array<Occurrence> {
  const lines = addressLines(page)
  const first = lines[0]
  if (!first) return []
  const parts = first.text.split(/\s*(?:[•·|,])\s*/).filter(Boolean)
  const [name, street, postal, ...extra] = parts
  if (
    !name ||
    !street ||
    !postal ||
    extra.length ||
    !plausibleName(name) ||
    !streetPattern.test(street)
  )
    return []
  let postalCity = postal
  const source = [first]
  if (/^\d{4,6}$/.test(postal)) {
    const city = adjacentLine(lines, first, 'below')
    if (!city || !cityPattern.test(city.text)) return []
    source.push(city)
    postalCity += ` ${city.text}`
  }
  if (
    !postalCityPattern.test(postalCity) ||
    !recipients.some(
      (item) =>
        item.evidence.page === page.number &&
        item.evidence.boundingBox.y < first.box.y,
    )
  )
    return []
  return [occurrence(page, source, [name, street, postalCity], 'seller')]
}

function sameAddress(a: Occurrence, b: Occurrence): boolean {
  const normalize = (value: string) =>
    value.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, ' ').trim()
  return (
    JSON.stringify(a.value.map(normalize)) ===
    JSON.stringify(b.value.map(normalize))
  )
}

function sameValue(a: Occurrence, b: Occurrence): boolean {
  const countryKey = (country: AddressCountryEvidence | undefined) =>
    country?.kind === 'recognized'
      ? `recognized:${country.code}`
      : country?.kind === 'unrecognized'
        ? `unrecognized:${country.rawValue.normalize('NFKC').toLowerCase().trim()}`
        : undefined
  return (
    sameAddress(a, b) &&
    countryKey(a.countryEvidence) === countryKey(b.countryEvidence)
  )
}

function similarPosition(a: BoundingBox, b: BoundingBox): boolean {
  return (
    Math.abs(a.x - b.x) <= 12 &&
    Math.abs(a.y - b.y) <= 12 &&
    Math.abs(a.width - b.width) <= 20 &&
    Math.abs(a.height - b.height) <= 12
  )
}

function groupOccurrences(occurrences: Array<Occurrence>): Array<Group> {
  const groups: Array<Group> = []
  for (const item of occurrences.sort(
    (a, b) =>
      Number(Boolean(b.role)) - Number(Boolean(a.role)) ||
      a.evidence.page - b.evidence.page ||
      b.evidence.boundingBox.y - a.evidence.boundingBox.y ||
      a.evidence.boundingBox.x - b.evidence.boundingBox.x,
  )) {
    const matching = groups.filter((group) => {
      const first = group.occurrences[0]!
      return (
        sameValue(first, item) &&
        similarPosition(
          first.evidence.boundingBox,
          item.evidence.boundingBox,
        ) &&
        !group.occurrences.some(
          (other) =>
            other.evidence.page === item.evidence.page ||
            (other.role && item.role && other.role !== item.role),
        )
      )
    })
    if (matching.length === 1) matching[0]!.occurrences.push(item)
    else groups.push({ occurrences: [item] })
  }
  return groups
}

function groupRole(group: Group): Role | undefined {
  return group.occurrences.find((item) => item.role)?.role
}

function candidate(group: Group): ExtractedValue<Array<string>> {
  const representative =
    group.occurrences.find((item) => item.role) ?? group.occurrences[0]!
  return {
    value: representative.value,
    // A positional or unlabelled role is a proposal, not an association.
    certainty: representative.label ? 'medium' : 'low',
    page: representative.evidence.page,
    sourceText: representative.evidence.sourceText,
    sourceItemIds: representative.evidence.sourceItemIds,
    boundingBox: representative.evidence.boundingBox,
    addressOccurrences: group.occurrences.map((item) => item.evidence),
    ...(representative.label ? { label: representative.label } : {}),
    ...(representative.countryEvidence?.kind === 'recognized'
      ? { addressCountryCode: representative.countryEvidence.code }
      : {}),
    ...(representative.countryEvidence
      ? { addressCountryEvidence: representative.countryEvidence }
      : {}),
  }
}

/** Only layouts with a clear same-page left/right or top/bottom ordering qualify. */
function orderedPair(a: Group, b: Group): [Group, Group] | undefined {
  for (const left of a.occurrences)
    for (const right of b.occurrences) {
      if (
        left.evidence.page !== right.evidence.page ||
        sameAddress(left, right)
      )
        continue
      const x = left.evidence.boundingBox.x - right.evidence.boundingBox.x
      const y = left.evidence.boundingBox.y - right.evidence.boundingBox.y
      if (Math.abs(x) >= 100 && Math.abs(y) <= 30)
        return x < 0 ? [a, b] : [b, a]
      if (Math.abs(x) <= 20 && Math.abs(y) >= 20 && Math.abs(y) <= 100)
        return y > 0 ? [a, b] : [b, a]
      // DIN-style sender at the upper right, recipient below at the left.
      if (
        Math.abs(x) >= 100 &&
        Math.abs(y) >= 40 &&
        Math.abs(y) <= 100 &&
        x * y > 0
      )
        return y > 0 ? [a, b] : [b, a]
    }
  return undefined
}

/** Preserve unassigned discoveries even when offering a tentative party prefill. */
export function extractAddressBlocks(context: ExtractionContext) {
  const occurrences = context.pages.flatMap((page) => {
    const blocks = discover(page)
    return [...blocks, ...compactSender(page, blocks)]
  })
  const groups = groupOccurrences(occurrences)
  const seller = groups.filter((group) => groupRole(group) === 'seller')
  const buyer = groups.filter((group) => groupRole(group) === 'buyer')
  const generic = groups.filter((group) => !groupRole(group))
  const assigned = new Set<Group>([...seller, ...buyer])
  if (!seller.length && !buyer.length && generic.length === 1) {
    buyer.push(generic[0]!)
    assigned.add(generic[0]!)
  } else if (groups.length === 2) {
    const pair = orderedPair(groups[0]!, groups[1]!)
    if (
      pair &&
      (!groupRole(pair[0]) || groupRole(pair[0]) === 'seller') &&
      (!groupRole(pair[1]) || groupRole(pair[1]) === 'buyer')
    ) {
      if (!seller.length) seller.push(pair[0])
      if (!buyer.length) buyer.push(pair[1])
      assigned.add(pair[0])
      assigned.add(pair[1])
    }
  }
  // When geometry cannot establish a role, still offer a deterministic,
  // reviewable prefill. Keep the same groups in unassigned for evidence and
  // avoid assigning one physical occurrence to both parties.
  const remaining = generic.filter((group) => !assigned.has(group))
  if (!seller.length && !buyer.length && remaining.length > 1) {
    const first = remaining[0]!
    const second = remaining.find(
      (group) => !sameAddress(first.occurrences[0]!, group.occurrences[0]!),
    )
    if (second) {
      seller.push(first)
      buyer.push(second)
    } else buyer.push(first)
  } else {
    if (!buyer.length && remaining[0]) buyer.push(remaining[0])
    else if (!seller.length && remaining[0]) seller.push(remaining[0])
  }
  return {
    seller: seller.map(candidate),
    buyer: buyer.map(candidate),
    unassigned: groups.filter((group) => !assigned.has(group)).map(candidate),
  }
}
