import { describe, expect, it } from 'vitest'
import { runInvoiceExtraction } from '../src/index'
import {
  resolveCountryCode,
  resolveExplicitCountryCode,
} from '../src/country-codes'
import type { DocumentModel, DocumentTextItem } from '@app/pdf-core'

const item = (
  id: string,
  text: string,
  x: number,
  y: number,
): DocumentTextItem => ({
  id,
  text,
  boundingBox: { x, y, width: 120, height: 10 },
})

function address(
  role: 'seller' | 'buyer',
  x: number,
  country?: string,
): Array<DocumentTextItem> {
  return [
    item(`${role}-heading`, role === 'seller' ? 'Seller' : 'Buyer', x, 514),
    item(`${role}-name`, `${role} Example GmbH`, x, 500),
    item(`${role}-street`, 'Birch Lane 7', x, 486),
    item(`${role}-city`, '12345 Exampletown', x, 472),
    ...(country ? [item(`${role}-country`, country, x, 458)] : []),
  ]
}

const document = (...pages: Array<Array<DocumentTextItem>>): DocumentModel => ({
  pages: pages.map((textItems, index) => ({ number: index + 1, textItems })),
})

describe('address country evidence', () => {
  it.each([
    ['NL', 'NL'],
    ['Niederlande', 'NL'],
    ['Netherlands', 'NL'],
    ['Deutschland', 'DE'],
  ])('resolves exact ISO country codes and names: %s', (value, code) => {
    expect(resolveCountryCode(value)).toBe(code)
  })

  it('does not fuzzy-match names or treat invalid two-letter strings as ISO codes', () => {
    expect(resolveCountryCode('Netherland')).toBeUndefined()
    expect(resolveCountryCode('nl')).toBeUndefined()
    expect(resolveCountryCode('ZZ')).toBeUndefined()
    expect(resolveCountryCode('UK')).toBeUndefined()
    expect(resolveCountryCode('XK')).toBeUndefined()
  })

  it('normalizes lowercase ISO codes only when the country label is explicit', async () => {
    const result = await runInvoiceExtraction(
      document([...address('seller', 100, 'Country: nl')]),
    )

    expect(resolveExplicitCountryCode('nl')).toBe('NL')
    expect(result.draft.seller.countryCode).toMatchObject({
      value: 'NL',
      status: 'uncertain',
      source: {
        sourceText: 'Country: nl',
        sourceItemIds: ['seller-country'],
      },
    })
  })

  it('joins a split Country label and value with both source lines', async () => {
    const result = await runInvoiceExtraction(
      document([
        ...address('seller', 100),
        item('seller-country-label', 'Country:', 100, 458),
        item('seller-country-code', 'nl', 100, 444),
      ]),
    )

    expect(result.draft.seller.countryCode).toMatchObject({
      value: 'NL',
      status: 'uncertain',
      source: {
        sourceText: 'Country:\nnl',
        sourceItemIds: ['seller-country-label', 'seller-country-code'],
      },
    })
  })

  it('preserves a split country label when its value is missing', async () => {
    const result = await runInvoiceExtraction(
      document([
        ...address('seller', 100),
        item('seller-country-label', 'Country:', 100, 458),
      ]),
    )

    expect(result.draft.seller.countryCode).toMatchObject({
      status: 'missing',
      source: {
        sourceText: 'Country:',
        sourceItemIds: ['seller-country-label'],
      },
    })
    expect(result.draft.seller.countryCode.value).toBeUndefined()
  })

  it('does not consume an adjacent invoice heading as a split country value', async () => {
    const result = await runInvoiceExtraction(
      document([
        ...address('seller', 100),
        item('seller-country-label', 'Country:', 100, 458),
        item('invoice-total', 'Invoice total', 100, 444),
      ]),
    )

    expect(result.draft.seller.countryCode).toMatchObject({
      status: 'missing',
      source: {
        sourceText: 'Country:',
        sourceItemIds: ['seller-country-label'],
      },
    })
  })

  it('does not consume the next party name as a known split country value', async () => {
    const result = await runInvoiceExtraction(
      document([
        item('seller-heading', 'Seller', 100, 600),
        item('seller-name', 'German GmbH', 100, 586),
        item('seller-street', 'Birch Lane 7', 100, 572),
        item('seller-city', '10115 Berlin', 100, 558),
        item('seller-country-label', 'Country:', 100, 544),
        item('buyer-name', 'France', 100, 530),
        item('buyer-street', 'Rue de Paris 1', 100, 516),
        item('buyer-city', '75001 Paris', 100, 502),
      ]),
    )

    expect(result.draft.seller.countryCode).toMatchObject({
      status: 'missing',
      source: {
        sourceText: 'Country:',
        sourceItemIds: ['seller-country-label'],
      },
    })
    expect(result.draft.seller.countryCode.value).toBeUndefined()
    expect(result.draft.buyer.name.value).toBe('France')
  })

  it('keeps unlabeled lowercase country-position snippets ambiguous', async () => {
    const result = await runInvoiceExtraction(
      document([
        ...address('seller', 100, 'in'),
        ...address('buyer', 350, 'it'),
      ]),
    )

    expect(result.draft.seller.countryCode).toMatchObject({
      status: 'missing',
      source: { sourceText: 'in', sourceItemIds: ['seller-country'] },
    })
    expect(result.draft.buyer.countryCode).toMatchObject({
      status: 'missing',
      source: { sourceText: 'it', sourceItemIds: ['buyer-country'] },
    })
    expect(result.draft.seller.countryCode.value).toBeUndefined()
    expect(result.draft.buyer.countryCode.value).toBeUndefined()
  })

  it('recognizes exact ISO codes and common country names for both parties', async () => {
    const result = await runInvoiceExtraction(
      document([
        ...address('seller', 100, 'NL'),
        ...address('buyer', 350, 'Niederlande'),
      ]),
    )

    for (const role of ['seller', 'buyer'] as const) {
      expect(result.draft[role].countryCode).toMatchObject({
        value: 'NL',
        status: 'uncertain',
        source: {
          sourceItemIds: expect.arrayContaining([`${role}-country`]),
          provenance: { source: 'pdf-text', pluginId: 'document-fields' },
        },
      })
    }
  })

  it('keeps plausible unknown country-position text as source-only evidence', async () => {
    const result = await runInvoiceExtraction(
      document([
        ...address('seller', 100, 'ZZ'),
        ...address('buyer', 350, 'Country: Freedonia'),
      ]),
    )

    expect(result.draft.seller.countryCode).toMatchObject({
      status: 'missing',
      source: {
        sourceText: 'ZZ',
        sourceItemIds: ['seller-country'],
        provenance: { source: 'pdf-text', pluginId: 'document-fields' },
      },
    })
    expect(result.draft.buyer.countryCode).toMatchObject({
      status: 'missing',
      source: {
        sourceText: 'Country: Freedonia',
        sourceItemIds: ['buyer-country'],
      },
    })
    expect(result.draft.seller.countryCode.value).toBeUndefined()
    expect(result.draft.buyer.countryCode.value).toBeUndefined()
  })

  it('retains a competing country reading with its own source', async () => {
    const result = await runInvoiceExtraction(
      document(
        address('seller', 100, 'NL'),
        address('seller', 100, 'Atlantis'),
      ),
    )

    expect(result.draft.seller.countryCode).toMatchObject({
      value: 'NL',
      status: 'uncertain',
      alternatives: [
        {
          value: 'Atlantis',
          source: {
            sourceText: 'Atlantis',
            sourceItemIds: ['seller-country'],
          },
        },
      ],
    })
  })

  it('does not treat ordinary adjacent invoice text or an unrelated country mention as country evidence', async () => {
    const result = await runInvoiceExtraction(
      document([
        item('invoice-mention', 'Versand nach Niederlande', 100, 700),
        ...address('seller', 100),
        item('seller-due', 'Fälligkeit: 14 Tage', 100, 458),
        ...address('buyer', 350),
        item('buyer-thanks', 'Vielen Dank für Ihren Auftrag', 350, 458),
      ]),
    )

    for (const role of ['seller', 'buyer'] as const) {
      expect(result.draft[role].countryCode).toEqual({ status: 'missing' })
    }
  })

  it.each([
    'Invoice total',
    'Rechnungssumme',
    'Fälligkeit',
    'Vielen Dank für Ihren Auftrag',
  ])('does not classify nearby invoice text as a country: %s', async (text) => {
    const result = await runInvoiceExtraction(
      document([...address('buyer', 100), item('nearby-text', text, 100, 458)]),
    )

    expect(result.draft.buyer.countryCode).toEqual({ status: 'missing' })
  })
})
