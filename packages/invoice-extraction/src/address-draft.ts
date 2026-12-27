import { fieldWithAlternatives } from './draft-fields'
import { resolveExplicitCountryCode } from './country-codes'
import type { DraftField, DraftParty } from '@app/invoice-core'
import type { AddressCountryEvidence, ExtractedValue } from './contracts'

type CountryCandidate = {
  block: ExtractedValue<Array<string>>
  evidence: AddressCountryEvidence
}

function countryCandidate({
  block,
  evidence,
}: CountryCandidate): ExtractedValue<string> {
  return {
    value: evidence.kind === 'recognized' ? evidence.code : evidence.rawValue,
    certainty: block.certainty === 'high' ? 'medium' : block.certainty,
    page: evidence.source.page,
    sourceText: evidence.source.sourceText,
    sourceItemIds: evidence.source.sourceItemIds,
    ...(evidence.source.boundingBox
      ? { boundingBox: evidence.source.boundingBox }
      : {}),
    ...(block.label ? { label: block.label } : {}),
    ...(evidence.source.provenance
      ? { provenance: evidence.source.provenance }
      : block.provenance
        ? { provenance: block.provenance }
        : {}),
  }
}

function countryEvidence(
  item: ExtractedValue<Array<string>>,
): AddressCountryEvidence | undefined {
  if (item.addressCountryEvidence) return item.addressCountryEvidence
  if (!item.addressCountryCode) return undefined
  const code = resolveExplicitCountryCode(item.addressCountryCode)
  const source = {
    page: item.page,
    sourceText: item.sourceText,
    sourceItemIds: item.sourceItemIds,
    ...(item.boundingBox ? { boundingBox: item.boundingBox } : {}),
    ...(item.provenance ? { provenance: item.provenance } : {}),
  }
  if (!code)
    return {
      kind: 'unrecognized',
      rawValue: item.addressCountryCode,
      source,
    }
  return {
    kind: 'recognized',
    rawValue: item.addressCountryCode,
    code,
    source,
  }
}

function missingCountryField(
  selected: CountryCandidate | undefined,
  alternatives: ReadonlyArray<CountryCandidate>,
): DraftField<string> {
  return {
    status: 'missing',
    ...(selected ? { source: selected.evidence.source } : {}),
    ...(alternatives.length
      ? {
          alternatives: alternatives.map(({ block, evidence }) => ({
            value:
              evidence.kind === 'recognized'
                ? evidence.code
                : evidence.rawValue,
            ...(block.label ? { label: block.label } : {}),
            source: evidence.source,
          })),
        }
      : {}),
  }
}

/** Maps address evidence while keeping country evidence separate from address text. */
export function applyAddress(
  target: DraftParty,
  blocks: ReadonlyArray<ExtractedValue<Array<string>>>,
): void {
  const [first, ...others] = blocks
  const block =
    first && blocks.length > 1 ? { ...first, certainty: 'low' as const } : first
  if (!block) return

  const parts = (item: ExtractedValue<Array<string>>) => {
    const [name, ...address] = item.value
    const city = address.at(-1)?.match(/^(\d{4,6})\s+(.+)/)
    return {
      name,
      street: address.slice(0, -1).join(', '),
      postalCode: city?.[1],
      city: city?.[2],
    }
  }
  const selected = parts(block)
  for (const key of ['name', 'street', 'postalCode', 'city'] as const) {
    const value = selected[key]
    if (!value) continue
    const alternatives = others.flatMap((item) => {
      const alternative = parts(item)[key]
      return alternative && alternative !== value
        ? [{ ...item, value: alternative }]
        : []
    })
    target[key] = fieldWithAlternatives([{ ...block, value }, ...alternatives])
  }

  const selectedEvidence = countryEvidence(block)
  const selectedCountry = selectedEvidence
    ? { block, evidence: selectedEvidence }
    : undefined
  const otherCountries: Array<CountryCandidate> = others.flatMap((item) => {
    const evidence = countryEvidence(item)
    return evidence ? [{ block: item, evidence }] : []
  })
  if (!selectedCountry) {
    if (otherCountries.length)
      target.countryCode = missingCountryField(undefined, otherCountries)
    return
  }
  target.countryCode =
    selectedCountry.evidence.kind === 'recognized'
      ? fieldWithAlternatives(
          [selectedCountry, ...otherCountries].map((candidate) =>
            countryCandidate(candidate),
          ),
        )
      : missingCountryField(selectedCountry, otherCountries)
}
