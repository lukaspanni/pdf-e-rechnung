import { describe, expect, it } from 'vitest'
import { editDraftField } from '@app/invoice-core'
import {
  createAiExtractionPlugin,
  createExtractionContext,
  mapExtractionResultToDraft,
  runInvoiceExtraction,
} from '../src'
import type { DocumentTextItem } from '@app/pdf-core'

const item = (
  id: string,
  text: string,
  x: number,
  y: number,
  width = text.length * 5,
): DocumentTextItem => ({
  id,
  text,
  boundingBox: { x, y, width, height: 9 },
})

describe('identifier evidence', () => {
  it('joins only adjacent same-page fragments and retains page-qualified evidence', async () => {
    const items = [
      item('label', 'IBAN', 10, 500, 25),
      item('part1', 'DE89', 40, 500, 20),
      item('part2', '3704', 62, 500, 20),
      item('part3', '0044', 84, 500, 20),
      item('part4', '0532', 106, 500, 20),
      item('part5', '0130', 128, 500, 20),
      item('part6', '00', 150, 500, 10),
      item('vat-label', 'USt-IdNr.', 10, 450, 45),
      item('vat-a', 'DE', 60, 450, 10),
      item('vat-b', '123', 72, 450, 15),
      item('vat-c', '456789', 89, 450, 30),
    ]
    const result = await runInvoiceExtraction({
      pages: [{ number: 2, textItems: [...items].reverse() }],
    })
    expect(result.candidates.ibans[0]).toMatchObject({
      value: 'DE89370400440532013000',
      certainty: 'high',
      page: 2,
      sourceItemIds: ['part1', 'part2', 'part3', 'part4', 'part5', 'part6'],
      boundingBox: { x: 40, y: 500, width: 120, height: 9 },
    })
    expect(result.draft!.payment.iban).toMatchObject({
      value: 'DE89370400440532013000',
      status: 'uncertain',
      source: {
        page: 2,
        sourceItemIds: ['part1', 'part2', 'part3', 'part4', 'part5', 'part6'],
      },
    })
    expect(result.draft!.seller.vatId).toMatchObject({
      value: 'DE123456789',
      status: 'uncertain',
      source: { page: 2, sourceItemIds: ['vat-a', 'vat-b', 'vat-c'] },
    })
  })

  it('does not join distant, unboxed, overlapping or cross-page fragments', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            item('a', 'DE89', 10, 500, 20),
            item('b', '370400440532013000', 100, 500, 90),
            item('c', 'DE', 10, 450, 10),
            item('d', '123456789', 22, 440, 45),
            { id: 'unboxed-a', text: 'DE89' },
            { id: 'unboxed-b', text: '370400440532013000' },
            item('e', 'DE', 10, 400, 10),
            item('f', '123456789', 19, 400, 45),
            item('g', 'DE89', 10, 350, 20),
          ],
        },
        {
          number: 2,
          textItems: [item('h', '370400440532013000', 32, 350, 90)],
        },
      ],
    })
    expect(result.candidates.ibans).toEqual([])
    expect(result.candidates.vatIds).toEqual([])
  })

  it('joins fragments that already contain grouped characters', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            item('iban-label', 'IBAN', 10, 500, 25),
            item('iban-a', 'DE89 3704', 40, 500, 45),
            item('iban-b', '0044 0532', 87, 500, 45),
            item('iban-c', '0130 00', 134, 500, 35),
            item('vat-label', 'VAT ID', 10, 450, 30),
            item('vat-a', 'ATU', 45, 450, 15),
            item('vat-b', '1234 5678', 62, 450, 45),
          ],
        },
      ],
    })
    expect(result.candidates.ibans[0]).toMatchObject({
      value: 'DE89370400440532013000',
      sourceItemIds: ['iban-a', 'iban-b', 'iban-c'],
    })
    expect(result.candidates.vatIds[0]).toMatchObject({
      value: 'ATU12345678',
      sourceItemIds: ['vat-a', 'vat-b'],
    })
  })

  it('recognizes a grouped VAT identifier in one item', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [item('vat', 'USt-IdNr.: DE 123 456 789', 10, 500, 140)],
        },
      ],
    })
    expect(result.candidates.vatIds[0]).toMatchObject({
      value: 'DE123456789',
      sourceItemIds: ['vat'],
    })
  })

  it('accepts BICs from the existing provider adapter contract', async () => {
    const context = createExtractionContext({ pages: [] })
    const plugin = createAiExtractionPlugin({
      id: 'custom-bic',
      fieldGroups: ['bics'],
      priority: 1,
      createPromptInput: () => ({}),
      invoke: () => Promise.resolve('COBADEFFXXX'),
      outputSchema: { parse: () => 'COBADEFFXXX' },
      mapEvidence: (value) => ({
        bics: [
          {
            value,
            certainty: 'medium',
            page: 1,
            sourceText: value,
            sourceItemIds: ['bic'],
          },
        ],
      }),
    })
    const result = await plugin.run({ ...context, phase: 'deterministic' }, {})
    expect(result.candidates?.bics?.[0]).toMatchObject({
      value: 'COBADEFFXXX',
      provenance: { source: 'generated', pluginId: 'custom-bic' },
    })
  })

  it('requires an unambiguous VAT label for supported foreign identifiers', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            item('fr-label', 'VAT ID', 10, 500, 30),
            item('fr-a', 'FR', 45, 500, 10),
            item('fr-b', '40303265045', 57, 500, 55),
            item('unlabelled', 'ATU12345678', 10, 450, 55),
            item('nl-label', 'VAT number', 10, 400, 50),
            item('nl', 'NL123456789B01', 65, 400, 70),
            item('ambiguous-label', 'VAT ID', 10, 350, 30),
            item('it', 'IT12345678901', 45, 350, 65),
            item('pl', 'PL1234567890', 125, 350, 60),
          ],
        },
      ],
    })
    expect(result.candidates.vatIds.map((value) => value.value).sort()).toEqual(
      ['FR40303265045', 'NL123456789B01'],
    )
    expect(
      result.candidates.vatIds.find((entry) => entry.value.startsWith('FR')),
    ).toMatchObject({ page: 1, sourceItemIds: ['fr-a', 'fr-b'] })
  })

  it('prefills labelled BICs and multiple account candidates without asserting ownership', async () => {
    const input = {
      sourcePdf: new Uint8Array([37, 80, 68, 70, 45, 5, 6]),
      pages: [
        {
          number: 1,
          textItems: [
            item('first', 'IBAN: DE89370400440532013000', 10, 500, 160),
            item('bic-label', 'BIC', 10, 480, 15),
            item('bic', 'COBADEFFXXX', 30, 480, 55),
            item('second', 'IBAN: GB82WEST12345698765432', 10, 450, 160),
            item('random', 'DEUTDEFF', 10, 400, 40),
          ],
        },
      ],
    }
    const result = await runInvoiceExtraction(input)
    expect(result.candidates.ibans).toHaveLength(2)
    expect(result.candidates.bics).toHaveLength(1)
    expect(result.draft!.payment.bic).toMatchObject({
      value: 'COBADEFFXXX',
      status: 'uncertain',
      source: { page: 1, sourceItemIds: ['bic'] },
    })
    expect(result.draft!.payment.iban.status).toBe('uncertain')
    const previous = result.draft!
    previous.payment.bic = editDraftField(previous.payment.bic!, 'DEUTDEFF')
    const rerun = await runInvoiceExtraction(input, { existingDraft: previous })
    expect(rerun.draft!.payment.bic).toMatchObject({
      value: 'DEUTDEFF',
      status: 'user-edited',
    })
    const legacy = { ...result.candidates }
    delete legacy.bics
    expect(mapExtractionResultToDraft(legacy).payment.bic).toEqual({
      status: 'missing',
    })
  })

  it('keeps alternate page locations for repeated identifiers', async () => {
    const result = await runInvoiceExtraction({
      pages: [1, 2].map((number) => ({
        number,
        textItems: [
          item(`iban-${number}`, 'IBAN: DE89370400440532013000', 10, 500, 160),
        ],
      })),
    })
    expect(result.candidates.ibans).toHaveLength(1)
    expect(result.candidates.ibans[0]?.alternateLocations).toContainEqual(
      expect.objectContaining({ page: 2, sourceItemIds: ['iban-2'] }),
    )
  })

  it('keeps distinct locations on the same page', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            item('first', 'IBAN: DE89370400440532013000', 10, 500, 160),
            item('second', 'IBAN: DE89370400440532013000', 10, 450, 160),
          ],
        },
      ],
    })
    expect(result.candidates.ibans).toHaveLength(1)
    expect(result.candidates.ibans[0]?.alternateLocations).toContainEqual(
      expect.objectContaining({ page: 1, sourceItemIds: ['second'] }),
    )
  })
})

describe('position VAT columns', () => {
  const headers = [
    item('pos', 'Pos', 20, 700),
    item('qty', 'Menge', 90, 700, 30),
    item('desc', 'Artikel', 160, 700, 30),
    item('basis', 'PE', 330, 700, 10),
    item('price', 'E-Preis', 390, 700, 30),
    item('vat', 'MwSt', 445, 700, 20),
    item('total', 'G-Preis', 500, 700, 30),
  ]
  const row = (suffix: string, y: number, rate?: string) => [
    item(`p${suffix}`, suffix, 20, y, 10),
    item(`q${suffix}`, '1 Stk', 90, y, 25),
    item(`d${suffix}`, 'Service', 160, y, 35),
    item(`b${suffix}`, '1', 330, y, 10),
    item(`e${suffix}`, '100,00', 390, y, 30),
    ...(rate === undefined ? [] : [item(`v${suffix}`, rate, 445, y, 20)]),
    item(`g${suffix}`, '100,00', 500, y, 30),
  ]

  it('assigns each printed rate, including plain numbers, without leaking into price or total', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 2,
          textItems: [
            ...headers,
            ...row('1', 670, '19%'),
            ...row('2', 640, '7'),
            ...row('3', 610),
            ...row('4', 580, 'invalid'),
          ],
        },
      ],
    })
    expect(
      result.draft!.lines.map((line) => line.vatRateBasisPoints.value),
    ).toEqual([1900, 700, undefined, undefined])
    for (const line of result.draft!.lines) {
      expect(line.unitPriceMinor.value).toBe(10000)
      expect(line.netAmountMinor.value).toBe(10000)
    }
    expect(result.draft!.lines[0]!.vatRateBasisPoints.source).toMatchObject({
      page: 2,
      sourceItemIds: ['v1'],
      boundingBox: { x: 445, y: 670, width: 20, height: 9 },
    })
    expect(result.draft!.lines[3]!.vatRateBasisPoints).toMatchObject({
      status: 'missing',
      source: { page: 2, sourceItemIds: ['v4'] },
    })
  })

  it('honors custom VAT aliases in specialized positions and leaves no-column rates missing', async () => {
    const custom = headers.map((header) =>
      header.id === 'vat' ? { ...header, text: 'TaxClass' } : header,
    )
    const options = {
      lineItems: {
        headerProfiles: [
          {
            id: 'custom-vat',
            kind: 'quantity-price' as const,
            headers: { vatRate: ['TaxClass'] },
          },
        ],
      },
    }
    const withVat = await runInvoiceExtraction(
      {
        pages: [{ number: 1, textItems: [...custom, ...row('1', 670, '19%')] }],
      },
      options,
    )
    expect(withVat.draft!.lines[0]!.vatRateBasisPoints.value).toBe(1900)
    const without = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...headers.filter((header) => header.id !== 'vat'),
            ...row('1', 670),
          ],
        },
      ],
    })
    expect(without.draft!.lines[0]!.vatRateBasisPoints.value).toBeUndefined()
  })
})
