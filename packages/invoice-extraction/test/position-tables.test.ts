import { describe, expect, it } from 'vitest'
import {
  applySellerProfile,
  confirmDraftField,
  editDraftField,
  effectiveInvoiceLines,
  profileAssociationIsCurrent,
  setDuplicatePageDecision,
  verifyInvoiceDraft,
} from '@app/invoice-core'
import { runInvoiceExtraction } from '../src/runner'
import { mergeEquivalentCandidates } from '../src/candidate-tools'
import type { DocumentTextItem } from '@app/pdf-core'

const item = (
  id: string,
  text: string,
  x: number,
  y: number,
  width = 20,
): DocumentTextItem => ({ id, text, boundingBox: { x, y, width, height: 9 } })
const headers = (suffix = '') => [
  item(`pos${suffix}`, 'Pos', 20, 700),
  item(`qty${suffix}`, 'Menge', 90, 700, 30),
  item(`article${suffix}`, 'Artikel', 160, 700, 30),
  item(`basis${suffix}`, 'PE', 330, 700),
  item(`price${suffix}`, 'E-Preis', 390, 700, 30),
  item(`total${suffix}`, 'G-Preis', 470, 700, 30),
]
const row = (suffix: string, y: number, basis = '100') => [
  item(`p${suffix}`, '01', 22, y),
  item(`q${suffix}`, '3 Stk', 90, y, 30),
  item(`a${suffix}`, '000123', 160, y, 30),
  item(`b${suffix}`, basis, 330, y),
  item(`e${suffix}`, '1,00', 390, y, 30),
  item(`g${suffix}`, '0,03', 470, y, 30),
  item(`d${suffix}`, 'Invented component', 160, y - 14, 100),
  item(`w${suffix}`, 'wrapped detail', 160, y - 28, 80),
]

describe('six-column positions', () => {
  it('keeps table provenance and source evidence separate across a section boundary', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...headers(),
            ...row('a', 670),
            item('end', 'Nettosumme', 160, 600, 60),
            item('sum', '0,03', 470, 600),
            ...headers('-second').map((entry) => ({
              ...entry,
              boundingBox: { ...entry.boundingBox!, y: 550 },
            })),
            ...row('b', 520),
          ],
        },
      ],
    })
    expect(result.candidates.lines).toHaveLength(2)
    expect(result.candidates.lines.map((line) => line.provenance)).toEqual([
      { source: 'pdf-text', pluginId: 'line-items' },
      { source: 'pdf-text', pluginId: 'line-items' },
    ])
    expect(
      result.candidates.lines.map(
        (line) => line.fieldSources?.description?.sourceItemIds,
      ),
    ).toEqual([
      ['aa', 'da', 'wa'],
      ['ab', 'db', 'wb'],
    ])
    expect(result.candidates.lines[0]?.tableContext).not.toEqual(
      result.candidates.lines[1]?.tableContext,
    )
    expect(
      result.candidates.lines.every(
        (line) => !line.sourceItemIds.includes('sum'),
      ),
    ).toBe(true)
  })

  it('keeps printed fields, continuation evidence and separate equal occurrences, not totals', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...headers(),
            ...row('a', 670),
            ...row('b', 610, '1'),
            item('netlabel', 'Nettosumme', 160, 550, 60),
            item('net', '1,03', 470, 550),
            item('taxlabel', '19% MwSt', 160, 530, 60),
            item('tax', '0,20', 470, 530),
            item('pay', 'Zahlbar innerhalb von 14 Tagen', 160, 510, 160),
          ],
        },
      ],
    })
    expect(result.candidates.lines).toHaveLength(2)
    expect(result.candidates.lines[0]?.value).toEqual({
      description: 'Invented component wrapped detail',
      position: '01',
      articleId: '000123',
      hasPriceBasis: true,
      quantity: 3,
      unitCode: 'C62',
      priceBasisQuantity: 100,
      unitPriceMinor: 100,
      netAmountMinor: 3,
    })
    expect(result.candidates.lines[1]?.value.priceBasisQuantity).toBe(1)
    const line = result.draft!.lines[0]!
    expect(line.description.source?.sourceItemIds).toEqual(['aa', 'da', 'wa'])
    expect(line.quantity.source?.sourceItemIds).toEqual(['qa'])
    expect(line.priceBasisQuantity?.source?.sourceItemIds).toEqual(['ba'])
    expect(line.unitPriceMinor.source?.sourceItemIds).toEqual(['ea'])
    expect(line.netAmountMinor.source?.sourceItemIds).toEqual(['ga'])
  })

  it('leaves invalid basis and absent unit unresolved', async () => {
    const items = row('a', 670, '0').map((entry) =>
      entry.id === 'qa' ? { ...entry, text: '3' } : entry,
    )
    const result = await runInvoiceExtraction({
      pages: [{ number: 1, textItems: [...headers(), ...items] }],
    })
    expect(result.draft!.lines[0]!.unitCode).toEqual({ status: 'missing' })
    expect(result.draft!.lines[0]!.priceBasisQuantity).toMatchObject({
      status: 'missing',
      source: { sourceItemIds: ['ba'] },
    })
  })

  it('flags a numeric item straddling basis and price columns', async () => {
    const items = row('a', 670).filter(
      (entry) => entry.id !== 'ba' && entry.id !== 'ea',
    )
    items.push(item('ambiguous', '100 1,00', 347, 670, 45))
    const result = await runInvoiceExtraction({
      pages: [{ number: 1, textItems: [...headers(), ...items] }],
    })
    expect(result.draft!.lines[0]!.reconciliationRequired).toBe(true)
    expect(result.draft!.lines[0]!.priceBasisQuantity?.value).toBeUndefined()
    expect(
      result.draft!.lines[0]!.occurrence?.alternateLocations?.[0],
    ).toMatchObject({ page: 1, sourceItemIds: ['ambiguous'] })
    expect(
      result.diagnostics.some((entry) => entry.code === 'line-cells-ambiguous'),
    ).toBe(true)
  })

  it('does not silently round or reinterpret an ambiguous three-decimal price', async () => {
    const items = row('a', 670).map((entry) =>
      entry.id === 'ea' ? { ...entry, text: '1,005' } : entry,
    )
    const result = await runInvoiceExtraction({
      pages: [{ number: 1, textItems: [...headers(), ...items] }],
    })
    expect(result.draft!.lines[0]!.unitPriceMinor.value).toBeUndefined()
    expect(
      result.diagnostics.some(
        (entry) => entry.code === 'line-price-unresolved',
      ),
    ).toBe(true)
  })

  it('reads an unambiguous PE layout without a position column', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            item('desc-h', 'Description', 20, 700, 40),
            item('qty-h', 'Quantity', 120, 700, 40),
            item('pe-h', 'PE', 210, 700),
            item('price-h', 'Unit price', 300, 700, 40),
            item('total-h', 'Line total', 400, 700, 40),
            item('description', 'Invented', 20, 680, 40),
            item('qty', '3', 120, 680),
            item('basis', '100', 210, 680),
            item('price', '1.00', 300, 680),
            item('total', '0.03', 400, 680),
          ],
        },
      ],
    })
    expect(result.draft!.lines).toHaveLength(1)
    expect(result.draft!.lines[0]!.priceBasisQuantity?.value).toBe(100)
    expect(result.draft!.lines[0]!.unitPriceMinor.value).toBe(100)
    expect(
      result.draft!.lines[0]!.priceBasisQuantity?.source?.sourceItemIds,
    ).toEqual(['basis'])
    expect(
      result.draft!.lines[0]!.unitPriceMinor.source?.sourceItemIds,
    ).toEqual(['price'])
  })

  it('proposes only complete identical pages and preserves both copies for reversal', async () => {
    const page = (number: number, title = 'Invoice X') => ({
      number,
      pageSize: { width: 600, height: 800 },
      textItems: [
        item(`title${number}`, title, 20, 750, 50),
        ...headers(`-${number}`),
        ...row(`-${number}`, 670),
        item(`footer${number}`, 'Nettosumme', 160, 550, 60),
        item(`sum${number}`, '0,03', 470, 550),
      ],
    })
    const identical = await runInvoiceExtraction({ pages: [page(1), page(2)] })
    let draft = identical.draft!
    expect(draft.lines).toHaveLength(2)
    expect(draft.duplicatePageProposals).toHaveLength(1)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Seitenkopien/)
    draft = setDuplicatePageDecision(draft, 1, 2, 'collapsed')
    expect(effectiveInvoiceLines(draft)).toHaveLength(1)
    expect(draft.lines[1]!.description.source?.page).toBe(2)
    draft = setDuplicatePageDecision(draft, 1, 2, 'kept')
    expect(effectiveInvoiceLines(draft)).toHaveLength(2)
    const different = await runInvoiceExtraction({
      pages: [page(1), page(2, 'Invoice Y')],
    })
    expect(different.draft!.duplicatePageProposals).toBeUndefined()
    expect(different.draft!.lines).toHaveLength(2)
    const differentSize = { ...page(2), pageSize: { width: 610, height: 800 } }
    const dimensions = await runInvoiceExtraction({
      pages: [page(1), differentSize],
    })
    expect(dimensions.draft!.duplicatePageProposals).toBeUndefined()
    const shifted = page(2)
    shifted.textItems = shifted.textItems.map((entry) =>
      entry.id === 'title2' && entry.boundingBox
        ? {
            ...entry,
            boundingBox: { ...entry.boundingBox, x: entry.boundingBox.x + 1 },
          }
        : entry,
    )
    const geometry = await runInvoiceExtraction({ pages: [page(1), shifted] })
    expect(geometry.draft!.duplicatePageProposals).toBeUndefined()
    expect(geometry.draft!.lines).toHaveLength(2)
  })

  it('handles split headings, long tables, a mismatch and cross-page continuation', async () => {
    const splitHeaders = headers().flatMap((entry) =>
      entry.id === 'price'
        ? [item('e-', 'E-', 390, 700, 9), item('preis', 'Preis', 399, 700, 21)]
        : entry.id === 'total'
          ? [
              item('g-', 'G-', 470, 700, 9),
              item('gpreis', 'Preis', 479, 700, 21),
            ]
          : [entry],
    )
    const first = row('a', 350).map((entry) =>
      entry.id === 'ga'
        ? { ...entry, text: '0,04' }
        : entry.id === 'wa'
          ? { ...entry, text: 'wrapped detail,' }
          : entry,
    )
    const second = row('b', 680)
    const result = await runInvoiceExtraction({
      pages: [
        { number: 1, textItems: [...splitHeaders, ...first] },
        {
          number: 2,
          textItems: [
            item(
              'next-page-continuation',
              'additional continuation',
              160,
              710,
              100,
            ),
            ...second,
          ],
        },
      ],
    })
    expect(result.candidates.lines).toHaveLength(2)
    expect(result.candidates.lines[0]!.value.netAmountMinor).toBe(4)
    expect(result.candidates.lines[0]!.value.description).toContain(
      'additional continuation',
    )
    expect(
      result.draft!.lines[0]!.description.source?.fragments?.[0],
    ).toMatchObject({ page: 2, sourceItemIds: ['next-page-continuation'] })
    expect(result.candidates.lines[1]!.value.description).not.toContain(
      'additional continuation',
    )
  })

  it('retains ambiguous page-leading position text as review evidence', async () => {
    const prior = row('a', 670).map((entry) =>
      entry.id === 'wa' ? { ...entry, text: 'finished detail.' } : entry,
    )
    const result = await runInvoiceExtraction({
      pages: [
        { number: 1, textItems: [...headers(), ...prior] },
        {
          number: 2,
          textItems: [
            item('2:prefix', 'New project', 160, 710, 70),
            ...row('b', 680),
          ],
        },
      ],
    })
    expect(result.draft!.lines[0]!.description.value).not.toContain(
      'New project',
    )
    expect(
      result.draft!.lines.every((line) => line.reconciliationRequired),
    ).toBe(true)
    expect(
      result.draft!.lines[1]!.occurrence?.alternateLocations?.[0],
    ).toMatchObject({ page: 2, sourceItemIds: ['2:prefix'] })
  })

  it('merges only detections of the same physical occurrence', () => {
    const candidate = {
      value: { description: 'Same', position: '01' },
      certainty: 'medium' as const,
      page: 1,
      sourceText: 'Same',
      sourceItemIds: ['1:a', '1:b'],
    }
    const other = { ...candidate, page: 2, sourceItemIds: ['2:a', '2:b'] }
    const merged = mergeEquivalentCandidates(
      'lines',
      [candidate, { ...candidate }, other],
      'synthetic',
    )
    expect(merged).toHaveLength(2)
    expect(merged[0]?.alternateLocations?.[0]).toMatchObject({
      page: 1,
      sourceItemIds: ['1:a', '1:b'],
    })
    expect(merged[1]?.page).toBe(2)
  })

  it('does not parse totals and payment-only pages or swallow a continuation with the word Total', async () => {
    const first = row('a', 670)
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...headers(),
            ...first,
            item('legitimate', 'Total quality service', 160, 625, 100),
            item('netlabel', 'Nettosumme', 160, 600, 60),
            item('net', '0,03', 470, 600),
          ],
        },
        {
          number: 2,
          textItems: [
            item('taxlabel', '19% MwSt', 160, 700, 60),
            item('taxamount', '0,01', 470, 700),
            item('grosslabel', 'Gesamtbetrag', 160, 680, 60),
            item('grossamount', '0,04', 470, 680),
            item('payment', 'Zahlbar innerhalb von 14 Tagen', 160, 660, 160),
          ],
        },
      ],
    })
    expect(result.candidates.lines).toHaveLength(1)
    expect(result.candidates.lines[0]!.value.description).toContain(
      'Total quality service',
    )
  })

  it('also retains a standard table on a different page', async () => {
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            ...headers(),
            ...row('a', 670),
            item('end', 'Nettosumme', 160, 600, 60),
          ],
        },
        {
          number: 2,
          textItems: [
            item('hdesc', 'Description', 20, 700, 40),
            item('hqty', 'Quantity', 120, 700, 40),
            item('hprice', 'Unit price', 230, 700, 40),
            item('htotal', 'Line total', 340, 700, 40),
            item('d', 'Second page service', 20, 680, 80),
            item('q', '2', 120, 680),
            item('p', '5.00', 230, 680),
            item('t', '10.00', 340, 680),
          ],
        },
      ],
    })
    expect(
      result.candidates.lines.map((line) => line.value.description),
    ).toEqual(['Invented component wrapped detail', 'Second page service'])
  })

  it('reconciles an edited occurrence by anchors rather than array index', async () => {
    const make = (firstY: number, secondY: number) => ({
      sourcePdf: new Uint8Array([37, 80, 68, 70, 45, 1, 2, 3]),
      pages: [
        {
          number: 1,
          textItems: [...headers(), ...row('a', firstY), ...row('b', secondY)],
        },
      ],
    })
    const first = await runInvoiceExtraction(make(670, 610))
    const old = first.draft!
    old.lines[0]!.description = editDraftField(
      old.lines[0]!.description,
      'Reviewer choice',
    )
    const rerun = await runInvoiceExtraction(make(610, 670), {
      existingDraft: old,
    })
    expect(rerun.draft!.lines.map((line) => line.description.value)).toEqual([
      'Invented component wrapped detail',
      'Reviewer choice',
    ])
    const another = make(670, 610)
    another.sourcePdf = new Uint8Array([9, 8, 7])
    const fresh = await runInvoiceExtraction(another, { existingDraft: old })
    expect(fresh.draft!.lines[0]!.description.value).toBe(
      'Invented component wrapped detail',
    )
    const unscoped = structuredClone(old)
    delete unscoped.documentIdentity
    const uncertain = await runInvoiceExtraction(make(670, 610), {
      existingDraft: unscoped,
    })
    expect(uncertain.draft!.lines).toHaveLength(2)
    expect(uncertain.draft!.lines[0]!.description.value).toBe(
      'Invented component wrapped detail',
    )
    expect(
      uncertain.draft!.lines.some(
        (line) => line.description.value === 'Reviewer choice',
      ),
    ).toBe(false)
  })

  it.each([false, true])(
    'uses unambiguous position/table context after anchors change and retains seller profile state (confirmed: %s)',
    async (confirmed) => {
      const make = (suffix: string, reordered: boolean) => {
        const positions = (id: string, pos: string, y: number) =>
          row(`${suffix}${id}`, y).map((entry) =>
            entry.id === `p${suffix}${id}` ? { ...entry, text: pos } : entry,
          )
        return {
          sourcePdf: new Uint8Array([37, 80, 68, 70, 45, 5, 6, 7]),
          pages: [
            {
              number: 1,
              textItems: [
                ...headers(),
                ...positions('a', '01', reordered ? 610 : 670),
                ...positions('b', '02', reordered ? 670 : 610),
              ],
            },
          ],
        }
      }
      const first = await runInvoiceExtraction(make('old', false))
      const profile = {
        name: 'Fictional Seller',
        iban: 'DE89370400440532013000',
      }
      const previous = applySellerProfile(first.draft!, profile)
      expect(profileAssociationIsCurrent(previous)).toBe(true)
      if (confirmed) {
        previous.seller.name = confirmDraftField(previous.seller.name)
        previous.payment.iban = confirmDraftField(previous.payment.iban)
      }
      previous.lines[0]!.quantity = editDraftField(
        previous.lines[0]!.quantity,
        7,
      )
      const rerun = await runInvoiceExtraction(make('new', true), {
        existingDraft: previous,
      })
      expect(rerun.draft!.lines.map((line) => line.quantity.value)).toEqual([
        3, 7,
      ])
      expect(rerun.draft!.lines[1]!.quantity.source?.sourceItemIds).toEqual([
        'qnewa',
      ])
      expect(rerun.draft!.seller.name).toMatchObject({
        value: profile.name,
        status: confirmed ? 'user-confirmed' : 'profile-suggested',
      })
      expect(rerun.draft!.payment.iban).toMatchObject({
        value: profile.iban,
        status: confirmed ? 'user-confirmed' : 'profile-suggested',
      })
      expect(profileAssociationIsCurrent(rerun.draft!)).toBe(true)
    },
  )
})
