import { describe, expect, it } from 'vitest'
import {
  createExtractionContext,
  extractAddressBlocks,
  runInvoiceExtraction,
} from '../src/index'
import type { DocumentModel, DocumentTextItem } from '@app/pdf-core'

const item = (
  id: string,
  text: string,
  x: number,
  y: number,
  width = 60,
): DocumentTextItem => ({
  id,
  text,
  boundingBox: { x, y, width, height: 10 },
})
const document = (items: Array<DocumentTextItem>): DocumentModel => ({
  pages: [{ number: 1, textItems: items }],
})
const block = (
  prefix: string,
  x: number,
  y: number,
  name = 'Example GmbH',
  postal = '12345 Exampletown',
) => [
  item(`${prefix}-name`, name, x, y),
  item(`${prefix}-street`, 'Birch Lane 7', x, y - 14),
  item(`${prefix}-city`, postal, x, y - 28),
]
const repeated = (items: Array<DocumentTextItem>): DocumentModel => ({
  pages: [
    {
      number: 1,
      textItems: items.map((entry) => ({ ...entry, id: `1-${entry.id}` })),
    },
    {
      number: 2,
      textItems: items.map((entry) => ({ ...entry, id: `2-${entry.id}` })),
    },
  ],
})

describe('address occurrences', () => {
  it.each(['row', 'line'])(
    'joins split %s postcode and city, multiline name and hyphenated street with original evidence',
    async (split) => {
      const items = [
        item('name1', 'Example Services', 100, 500, 90),
        item('name2', 'Northern Division GmbH', 100, 486, 115),
        item('street', 'Anna-Maria-Weg 12', 100, 472, 100),
        item('postal', '75001', 100, 458, 30),
        item(
          'city',
          'Paris',
          split === 'row' ? 135 : 100,
          split === 'row' ? 458 : 444,
          35,
        ),
      ]
      for (const order of [items, [...items].reverse()]) {
        const result = await runInvoiceExtraction(document(order))
        const candidate = result.candidates.buyerBlocks[0]
        expect(candidate?.value).toEqual([
          'Example Services Northern Division GmbH',
          'Anna-Maria-Weg 12',
          '75001 Paris',
        ])
        expect(candidate?.sourceItemIds).toEqual([
          'name1',
          'name2',
          'street',
          'postal',
          'city',
        ])
        expect(candidate?.boundingBox).toEqual({
          x: 100,
          y: split === 'row' ? 458 : 444,
          width: 115,
          height: split === 'row' ? 52 : 66,
        })
        expect(candidate?.sourceText).toBe(
          split === 'row'
            ? 'Example Services\nNorthern Division GmbH\nAnna-Maria-Weg 12\n75001 Paris'
            : 'Example Services\nNorthern Division GmbH\nAnna-Maria-Weg 12\n75001\nParis',
        )
        expect(result.draft.buyer.name).toMatchObject({
          value: 'Example Services Northern Division GmbH',
          status: 'uncertain',
        })
        expect(result.draft.buyer.street.value).toBe('Anna-Maria-Weg 12')
        expect(result.draft.buyer.postalCode.value).toBe('75001')
        expect(result.draft.buyer.city.value).toBe('Paris')
        expect(result.draft.seller.name.status).toBe('missing')
      }
    },
  )

  it('ignores customer metadata, associates only a nearby explicit heading, and avoids unrelated fragments', async () => {
    const items = [
      item('customer-label', 'Customer', 100, 528),
      item('reference', 'Customer number: 12345', 100, 514),
      ...block('recipient', 100, 500),
      item('neighbor', 'Invoice metadata', 300, 500),
      item('neighbor-number', '90210', 300, 486),
      item('neighbor-city', 'Faraway', 440, 486),
      item('prose', 'Please transfer payment', 100, 400),
      item('incomplete-street', 'Other Road 3', 100, 386),
      item('postcode-alone', '12345', 100, 372),
      { id: 'missing', text: 'Nowhere' },
    ]
    const result = await runInvoiceExtraction(document(items))
    expect(result.candidates.buyerBlocks).toHaveLength(1)
    expect(result.candidates.buyerBlocks[0]?.value[0]).toBe('Example GmbH')
    expect(result.candidates.buyerBlocks[0]?.label).toBeUndefined()
    expect(result.candidates.sellerBlocks).toEqual([])
    const labelled = await runInvoiceExtraction(
      document([
        item('heading', 'Rechnungsempfänger:', 100, 514),
        ...block('buyer', 100, 500),
      ]),
    )
    expect(labelled.candidates.buyerBlocks[0]).toMatchObject({
      label: 'Rechnungsempfänger:',
      sourceItemIds: ['buyer-name', 'buyer-street', 'buyer-city'],
    })
    expect(labelled.candidates.buyerBlocks[0]?.boundingBox).toEqual({
      x: 100,
      y: 472,
      width: 60,
      height: 38,
    })
  })

  it('groups matching page-local occurrences before role assignment, retaining each source', async () => {
    const input = repeated(block('buyer', 100, 500))
    const result = await runInvoiceExtraction(input)
    expect(result.candidates.sellerBlocks).toEqual([])
    expect(result.candidates.buyerBlocks).toHaveLength(1)
    expect(result.candidates.buyerBlocks[0]).toMatchObject({
      page: 1,
      sourceItemIds: ['1-buyer-name', '1-buyer-street', '1-buyer-city'],
      addressOccurrences: [
        {
          page: 1,
          sourceItemIds: ['1-buyer-name', '1-buyer-street', '1-buyer-city'],
        },
        {
          page: 2,
          sourceItemIds: ['2-buyer-name', '2-buyer-street', '2-buyer-city'],
        },
      ],
    })
    expect(input.pages).toHaveLength(2)
    expect(input.pages[1]?.textItems).toHaveLength(3)
    expect(
      createExtractionContext(input).itemsByNormalizedText.get('example gmbh'),
    ).toHaveLength(2)
  })

  it('preserves repeated genuine two-party layouts and explicit same-address roles', async () => {
    const input = repeated([
      ...block('seller', 100, 500),
      ...block('buyer', 300, 500, 'Other AG', '90210 Beverly Hills'),
    ])
    const result = await runInvoiceExtraction(input)
    expect(result.draft.seller.name.value).toBe('Example GmbH')
    expect(result.draft.buyer.name.value).toBe('Other AG')
    expect(result.candidates.sellerBlocks[0]?.addressOccurrences).toHaveLength(
      2,
    )
    expect(result.candidates.buyerBlocks[0]?.addressOccurrences).toHaveLength(2)
    const same = await runInvoiceExtraction(
      repeated([
        item('seller-heading', 'Seller', 100, 514),
        ...block('seller', 100, 500),
        item('buyer-heading', 'Buyer', 300, 514),
        ...block('buyer', 300, 500),
      ]),
    )
    expect(same.draft.seller.name.value).toBe('Example GmbH')
    expect(same.draft.buyer.name.value).toBe('Example GmbH')
    expect(same.candidates.sellerBlocks[0]?.addressOccurrences).toHaveLength(2)
    expect(same.candidates.buyerBlocks[0]?.addressOccurrences).toHaveLength(2)
  })

  it('recognizes a right-aligned sender above a left-aligned recipient', async () => {
    const result = await runInvoiceExtraction(
      document([
        item('subject', 'Invoice subject', 70, 779, 230),
        item('seller-name', 'Example Software GmbH', 427, 779, 112),
        item('seller-street', 'Birch Lane 7', 493, 766, 46),
        item('seller-city', '12345 Exampletown', 474, 753, 65),
        item(
          'sender-line',
          'Example Software GmbH, Birch Lane 7, 12345 Exampletown',
          70,
          727,
          155,
        ),
        ...block('buyer', 70, 709, 'Other AG', '90210 Beverly Hills'),
      ]),
    )
    expect(result.draft.seller.name.value).toBe('Example Software GmbH')
    expect(result.draft.seller.street.value).toBe('Birch Lane 7')
    expect(result.draft.buyer.name.value).toBe('Other AG')
  })

  it('keeps same-page or incompatible-page occurrences separate and ambiguous', async () => {
    const samePage = document([
      ...block('one', 100, 500),
      ...block('two', 300, 500),
    ])
    const discovered = extractAddressBlocks(createExtractionContext(samePage))
    expect(discovered.unassigned).toHaveLength(2)
    const result = await runInvoiceExtraction(samePage)
    expect(result.draft.seller.name.status).toBe('missing')
    expect(result.draft.buyer.name).toMatchObject({
      value: 'Example GmbH',
      status: 'uncertain',
      confidence: 'low',
    })
    const differentPages: DocumentModel = {
      pages: [
        { number: 1, textItems: block('one', 100, 500) },
        { number: 2, textItems: block('two', 200, 500, 'Other AG') },
      ],
    }
    expect(
      extractAddressBlocks(createExtractionContext(differentPages)).unassigned,
    ).toHaveLength(2)
    const explicitSameRole = document([
      item('heading1', 'Buyer', 100, 514),
      ...block('one', 100, 500),
      item('heading2', 'Buyer', 300, 514),
      ...block('two', 300, 500, 'Other AG', '90210 Beverly Hills'),
    ])
    const explicit = await runInvoiceExtraction(explicitSameRole)
    expect(explicit.candidates.buyerBlocks).toHaveLength(2)
    expect(explicit.draft.buyer.name).toMatchObject({
      value: 'Example GmbH',
      status: 'uncertain',
      confidence: 'low',
      alternatives: [
        {
          value: 'Other AG',
          source: { sourceItemIds: ['two-name', 'two-street', 'two-city'] },
        },
      ],
    })
    const conflicting: DocumentModel = {
      pages: [
        {
          number: 1,
          textItems: [
            item('seller-heading', 'Seller', 100, 514),
            ...block('seller', 100, 500),
          ],
        },
        {
          number: 2,
          textItems: [
            item('buyer-heading', 'Buyer', 100, 514),
            ...block('buyer', 100, 500),
          ],
        },
      ],
    }
    const conflictResult = await runInvoiceExtraction(conflicting)
    expect(
      conflictResult.candidates.sellerBlocks[0]?.addressOccurrences,
    ).toHaveLength(1)
    expect(
      conflictResult.candidates.buyerBlocks[0]?.addressOccurrences,
    ).toHaveLength(1)
    expect(
      conflictResult.candidates.sellerBlocks[0]?.addressOccurrences?.[0],
    ).toMatchObject({ role: 'seller', label: 'Seller' })
    expect(
      conflictResult.candidates.buyerBlocks[0]?.addressOccurrences?.[0],
    ).toMatchObject({ role: 'buyer', label: 'Buyer' })
    expect(conflictResult.draft.seller.name.value).toBe('Example GmbH')
    expect(conflictResult.draft.buyer.name.value).toBe('Example GmbH')
    const multiple = document([
      ...block('first', 10, 500),
      ...block('second', 220, 500, 'Other AG'),
      ...block('third', 430, 500, 'Third GmbH'),
    ])
    expect(
      extractAddressBlocks(createExtractionContext(multiple)).unassigned,
    ).toHaveLength(3)
    const multiResult = await runInvoiceExtraction(multiple)
    expect(multiResult.draft.seller.name).toMatchObject({
      value: 'Example GmbH',
      status: 'uncertain',
      confidence: 'low',
    })
    expect(multiResult.draft.buyer.name).toMatchObject({
      value: 'Other AG',
      status: 'uncertain',
      confidence: 'low',
    })
  })

  it('uses explicit country evidence only and preserves reviewer decisions', async () => {
    const input = document([
      ...block('seller', 100, 500, 'Example GmbH', '75001 Paris'),
      item('country', 'France', 100, 458),
      ...block('buyer', 300, 500, 'Other AG', '90210 Beverly Hills'),
    ])
    const result = await runInvoiceExtraction(input)
    expect(result.draft.seller.countryCode).toMatchObject({
      value: 'FR',
      status: 'uncertain',
    })
    expect(result.draft.seller.countryCode.source?.sourceItemIds).toContain(
      'country',
    )
    expect(result.draft.buyer.countryCode.status).toBe('missing')
    const previous = structuredClone(result.draft)
    previous.seller.countryCode = {
      ...previous.seller.countryCode,
      value: 'US',
      status: 'user-confirmed',
    }
    previous.buyer.name = {
      ...previous.buyer.name,
      value: 'Edited',
      status: 'user-edited',
    }
    const rerun = await runInvoiceExtraction(input, { existingDraft: previous })
    expect(rerun.draft.seller.countryCode).toEqual(previous.seller.countryCode)
    expect(rerun.draft.buyer.name).toEqual(previous.buyer.name)
  })

  it('does not absorb a preceding country into the next party name', async () => {
    const result = await runInvoiceExtraction(
      document([
        ...block('seller', 100, 500, 'Example GmbH', '75001 Paris'),
        item('country', 'France', 100, 458),
        ...block('buyer', 100, 444, 'Other AG', '90210 Beverly Hills'),
      ]),
    )
    expect(result.draft.seller.countryCode.value).toBe('FR')
    expect(result.draft.buyer.name.value).toBe('Other AG')
  })

  it.each(['Suite 12345', 'Suite 12345 West'])(
    'preserves every name and numbered continuation line: %s',
    async (suite) => {
      const result = await runInvoiceExtraction(
        document([
          item('heading', 'Buyer', 100, 528),
          item('name1', 'Example Services', 100, 514),
          item('name2', 'Northern Division', 100, 500),
          item('name3', 'Research GmbH', 100, 486),
          item('street', 'Birch Lane 7', 100, 472),
          item('suite', suite, 100, 458),
          item('postal', '75001 Paris', 100, 444),
        ]),
      )
      expect(result.candidates.buyerBlocks[0]?.value).toEqual([
        'Example Services Northern Division Research GmbH',
        'Birch Lane 7',
        suite,
        '75001 Paris',
      ])
      expect(result.draft.buyer.street.value).toBe(`Birch Lane 7, ${suite}`)
      expect(result.draft.buyer.postalCode.value).toBe('75001')
      expect(result.draft.buyer.city.value).toBe('Paris')
      expect(result.draft.buyer.name.source?.sourceItemIds).toEqual([
        'name1',
        'name2',
        'name3',
        'street',
        'suite',
        'postal',
      ])
    },
  )

  it('keeps identical unlabelled addresses unassigned while offering an uncertain buyer prefill', async () => {
    const input = document([
      ...block('one', 100, 500),
      item('country', 'Germany', 100, 458),
      ...block('two', 300, 500),
    ])
    const discovered = extractAddressBlocks(createExtractionContext(input))
    expect(discovered.unassigned).toHaveLength(2)
    const result = await runInvoiceExtraction(input)
    expect(result.draft.seller.name.status).toBe('missing')
    expect(result.draft.buyer.name).toMatchObject({
      value: 'Example GmbH',
      status: 'uncertain',
      confidence: 'low',
    })
  })

  it('does not arbitrarily attach an unlabelled occurrence to conflicting explicit roles', () => {
    const input: DocumentModel = {
      pages: [
        { number: 1, textItems: block('unknown', 100, 500) },
        {
          number: 2,
          textItems: [
            item('seller-heading', 'Seller', 100, 514),
            ...block('seller', 100, 500),
          ],
        },
        {
          number: 3,
          textItems: [
            item('buyer-heading', 'Buyer', 100, 514),
            ...block('buyer', 100, 500),
          ],
        },
      ],
    }
    const result = extractAddressBlocks(createExtractionContext(input))
    expect(result.seller[0]?.addressOccurrences).toHaveLength(1)
    expect(result.buyer[0]?.addressOccurrences).toHaveLength(1)
    expect(result.unassigned[0]?.addressOccurrences).toMatchObject([
      { page: 1 },
    ])
  })

  it.each(['Sender', 'Absender:'])(
    'honors an explicit %s heading regardless of positional order',
    async (heading) => {
      const result = await runInvoiceExtraction(
        document([
          item('buyer-heading', 'Bill to:', 100, 514),
          ...block('buyer', 100, 500, 'Constructor', '75001 Paris'),
          item('seller-heading', heading, 300, 514),
          ...block('seller', 300, 500, 'Other AG', '90210 Beverly Hills'),
        ]),
      )
      expect(result.draft.buyer.name.value).toBe('Constructor')
      expect(result.draft.seller.name.value).toBe('Other AG')
      expect(result.candidates.sellerBlocks[0]?.label).toBe(heading)
      expect(result.candidates.buyerBlocks[0]?.sourceItemIds).toEqual([
        'buyer-name',
        'buyer-street',
        'buyer-city',
      ])
    },
  )

  it('accepts a party name that happens to be a country name', async () => {
    const result = await runInvoiceExtraction(
      document([
        item('heading', 'Buyer', 100, 514),
        ...block('buyer', 100, 500, 'France', '75001 Paris'),
      ]),
    )
    expect(result.draft.buyer.name.value).toBe('France')
    expect(result.draft.buyer.countryCode.status).toBe('missing')
  })

  it.each(['Customer ID', 'Kunden-Nr.'])(
    'does not absorb a nearby %s metadata label into a party name',
    async (label) => {
      const result = await runInvoiceExtraction(
        document([
          item('metadata', label, 100, 514),
          ...block('buyer', 100, 500),
        ]),
      )
      expect(result.draft.buyer.name.value).toBe('Example GmbH')
      expect(result.candidates.buyerBlocks[0]?.label).toBeUndefined()
      expect(result.candidates.buyerBlocks[0]?.sourceItemIds).not.toContain(
        'metadata',
      )
    },
  )
})
