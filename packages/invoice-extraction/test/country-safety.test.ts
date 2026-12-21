import { describe, expect, it } from 'vitest'
import { runInvoiceExtraction } from '../src/index'
import type { DocumentModel, DocumentTextItem } from '@app/pdf-core'

const item = (
  id: string,
  text: string,
  x: number,
  y: number,
): DocumentTextItem => ({
  id,
  text,
  boundingBox: { x, y, width: 90, height: 10 },
})

function address(
  role: 'seller' | 'buyer',
  x: number,
  postalCity: string,
  country?: string,
): Array<DocumentTextItem> {
  return [
    item(
      `${role}-heading`,
      role === 'seller' ? 'Verkäufer' : 'Rechnungsempfänger',
      x,
      514,
    ),
    item(`${role}-name`, 'Beispiel GmbH', x, 500),
    item(`${role}-street`, 'Gartenweg 8', x, 486),
    item(`${role}-city`, postalCity, x, 472),
    ...(country ? [item(`${role}-country`, country, x, 458)] : []),
  ]
}

function document(items: Array<DocumentTextItem>): DocumentModel {
  return {
    pages: [
      {
        number: 1,
        textItems: [
          item('header', 'Rechnung', 100, 700),
          item('currency', 'Gesamtbetrag 100,00 EUR', 100, 650),
          ...items,
        ],
      },
    ],
  }
}

describe('country evidence safety', () => {
  it('does not infer either country from German language and foreign five-digit addresses', async () => {
    const result = await runInvoiceExtraction(
      document([
        ...address('seller', 100, '75001 Paris'),
        ...address('buyer', 350, '90210 Beverly Hills'),
      ]),
    )
    expect(result.draft.seller.city.value).toBe('Paris')
    expect(result.draft.buyer.city.value).toBe('Beverly Hills')
    expect(result.draft.seller.countryCode).toEqual({ status: 'missing' })
    expect(result.draft.buyer.countryCode).toEqual({ status: 'missing' })
  })

  it('leaves ambiguous mismatched city and postcode combinations unresolved', async () => {
    const result = await runInvoiceExtraction(
      document([
        ...address('seller', 100, '75001 Berlin'),
        ...address('buyer', 350, '90210 Hamburg'),
      ]),
    )
    expect(result.draft.seller.countryCode).toEqual({ status: 'missing' })
    expect(result.draft.buyer.countryCode).toEqual({ status: 'missing' })
  })

  it('prefers explicit foreign country evidence even alongside German-looking addresses', async () => {
    const result = await runInvoiceExtraction(
      document([
        ...address('seller', 100, '10115 Berlin', 'France'),
        ...address('buyer', 350, '20095 Hamburg', 'France'),
      ]),
    )
    for (const role of ['seller', 'buyer'] as const) {
      expect(result.draft[role].countryCode).toMatchObject({
        value: 'FR',
        status: 'uncertain',
        source: { sourceItemIds: expect.arrayContaining([`${role}-country`]) },
      })
    }
  })
})
